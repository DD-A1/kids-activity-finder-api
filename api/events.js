import express from "express";
import { db } from "../db/client.js";
import { authenticateToken } from "../middleware/authenticateToken.js";
import { requireRank } from "./providers.js";
import { requireRole } from "../middleware/requireRole.js";

// Schema limits (no migration in this file):
// There is no event category table, and external_events has no category_id.
// activity_category_links.activity_id references activities, so an event id
// cannot be stored there. The category id is kept on the closest event link
// table, event_source_links.source_record_id, as
// "category:<category id>:<event id>", on one shared "Provider submissions" source.
// external_events also has no provider_id or created_by_user_id. The submitter
// is event_change_history.actor_user_id with change_source 'PROVIDER'.
// Publication uses external_events.status: PENDING_REVIEW, PUBLISHED, REJECTED.
// There is no publication_status or published_at column. Review time is
// event_review_records.reviewed_at.
// There is no minimum_age_months or maximum_age_months. The published route
// checks age_months the same way activities do, then does not filter on it.
// A blank age range on an activity matches every age, and every event does too.
// is_free is not a column. A null price_amount is returned as is_free true.
// Parent reviews use reviews.external_event_id. They are not event_review_records.
// PATCH /:id/review remains the moderator publication decision for drafts.
// PATCH /:id/unpublish sets a PUBLISHED event to REJECTED. The row stays.
// GET /live lists published events for moderator, admin, and super_admin.

export const eventsRouter = express.Router();

const guestCanRead = (req) => {
  if (req.method !== "GET") return false;
  return req.path === "/published" || req.path === "/places";
};

eventsRouter.use((req, res, next) => {
  if (
    guestCanRead(req) &&
    !String(req.headers.authorization || "").startsWith("Bearer ")
  ) {
    req.user = { id: null };
    return next();
  }
  return authenticateToken(req, res, next);
});

const establishedCategories = [
  ["SPORTS", "Sports"],
  ["EDUCATION", "Education"],
  ["ARTS_AND_CRAFTS", "Arts and Crafts"],
  ["MUSIC", "Music"],
  ["RECREATION", "Recreation"],
  ["READING_AND_LITERACY", "Reading and Literacy"],
  ["STEM_AND_TECHNOLOGY", "STEM and Technology"],
];

const defaultTimezone = "America/New_York";

const ensureCategories = async () => {
  for (const [code, name] of establishedCategories) {
    await db.query(
      `INSERT INTO activity_categories (category_code, category_name, display_order)
       VALUES ($1, $2, $3)
       ON CONFLICT (category_code) DO NOTHING`,
      [code, name, establishedCategories.findIndex((item) => item[0] === code)],
    );
  }
};

const eventColumns = `
  id,
  title,
  description,
  event_date,
  start_at,
  end_at,
  timezone,
  venue_name,
  address_line_1,
  address_line_2,
  price_amount,
  currency_code,
  registration_url,
  status,
  created_at
`;

const asDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
};

const publicImageUrl = (row) => {
  const stored = String(row.image_url || "").trim();
  if (/^https?:\/\//i.test(stored)) return stored;
  const match = String(row.description || "").match(
    /Public image:\s*(https?:\/\/\S+)/i,
  );
  if (!match) return null;
  const url = match[1].replace(/[),.;]+$/, "");
  return /^https?:\/\//i.test(url) ? url : null;
};

const present = (row) => {
  const priceUnlisted = String(row.description || "").includes(
    "Price was not listed.",
  );
  const imageUrl = publicImageUrl(row);
  return {
    ...row,
    event_date: asDate(row.event_date),
    is_free: row.price_amount === null && !priceUnlisted,
    image_url: imageUrl,
    image_alt: imageUrl ? `Public image for ${row.title}.` : null,
  };
};

const eventImageColumn = `
  (
    SELECT BTRIM(l.image_attribution)
    FROM event_source_links l
    WHERE l.external_event_id = external_events.id
      AND BTRIM(l.image_attribution) ~ '^https?://'
    ORDER BY l.id
    LIMIT 1
  ) AS image_url
`;

const eventCategoryColumns = `
  (
    SELECT c.category_code
    FROM event_source_links l
    JOIN activity_categories c
      ON split_part(l.source_record_id, ':', 2) = c.id::text
    WHERE l.external_event_id = external_events.id
      AND l.source_record_id LIKE 'category:%'
    ORDER BY l.id
    LIMIT 1
  ) AS category_code,
  (
    SELECT c.category_name
    FROM event_source_links l
    JOIN activity_categories c
      ON split_part(l.source_record_id, ':', 2) = c.id::text
    WHERE l.external_event_id = external_events.id
      AND l.source_record_id LIKE 'category:%'
    ORDER BY l.id
    LIMIT 1
  ) AS category_name
`;

const categoryRecordId = (categoryId, eventId) =>
  `category:${categoryId}:${eventId}`;

const clean = (value) => {
  const text = String(value || "").trim();
  return text ? text : null;
};

const ensureProviderSource = async (client) => {
  const existing = await client.query(
    `SELECT id
     FROM event_sources
     WHERE source_type = 'PROVIDER_SUBMISSION'
       AND source_name = 'Provider submissions'
     ORDER BY id
     LIMIT 1`,
  );
  if (existing.rowCount > 0) return existing.rows[0].id;

  const created = await client.query(
    `INSERT INTO event_sources (
       source_name,
       canonical_url,
       source_type,
       collection_method,
       permission_status,
       refresh_interval
     )
     VALUES (
       'Provider submissions',
       'https://kids-activity-finder.local/provider-submissions',
       'PROVIDER_SUBMISSION',
       'PROVIDER_FORM',
       'AUTHORIZED',
       INTERVAL '1 day'
     )
     RETURNING id`,
  );
  return created.rows[0].id;
};

const placeSuggestionTerms = (query) => {
  const house = query.match(/^\d+\s+(.+)$/);
  const rest = house ? house[1].trim() : "";
  const body = rest.length >= 2 ? rest : query;
  const nameMatch = body.match(/[A-Za-z]{2,}/);
  const zipMatch =
    rest.length >= 2
      ? rest.match(/\d{2,}/)
      : house
        ? null
        : query.match(/\d{2,}/);
  return {
    name: nameMatch ? nameMatch[0] : body,
    zip: zipMatch ? zipMatch[0] : body,
    body,
  };
};

eventsRouter.get("/places", async (req, res) => {
  const query = String(req.query.q || "").trim();
  if (query.length < 2) return res.json({ places: [] });
  const terms = placeSuggestionTerms(query);

  try {
    const result = await db.query(
      `SELECT label FROM (
         SELECT city_name AS label
         FROM geography.cities
         WHERE city_name ILIKE $1 || '%'
            OR city_name ILIKE $2 || '%'
            OR city_name ILIKE $4 || '%'
         UNION
         SELECT postal_code AS label
         FROM geography.postal_codes
         WHERE postal_code ILIKE $1 || '%'
            OR postal_code ILIKE $3 || '%'
            OR postal_code ILIKE $4 || '%'
         UNION
         SELECT address_line_1 AS label
         FROM activity_locations
         WHERE address_line_1 ILIKE '%' || $1 || '%'
            OR address_line_1 ILIKE '%' || $2 || '%'
            OR address_line_1 ILIKE '%' || $4 || '%'
         UNION
         SELECT address_line_1 AS label
         FROM external_events
         WHERE status = 'PUBLISHED'
           AND (
             address_line_1 ILIKE '%' || $1 || '%'
             OR address_line_1 ILIKE '%' || $2 || '%'
             OR address_line_1 ILIKE '%' || $4 || '%'
           )
       ) matches
       WHERE label IS NOT NULL AND BTRIM(label) <> ''
       ORDER BY label
       LIMIT 8`,
      [query, terms.name, terms.zip, terms.body],
    );
    return res.json({ places: result.rows.map((row) => row.label) });
  } catch (error) {
    console.error("Event place suggestion error:", error);
    return res.status(500).json({ error: "Unable to look up places." });
  }
});

eventsRouter.get("/favorites", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT e.id, e.title, e.event_date, e.price_amount
       FROM event_favorites f
       JOIN external_events e ON e.id = f.external_event_id
       WHERE f.user_id = $1
       ORDER BY f.created_at DESC`,
      [req.user.id],
    );
    return res.json({ favorites: result.rows });
  } catch (error) {
    console.error("Event favorite list error:", error);
    return res.status(500).json({ error: "Unable to load saved events." });
  }
});

eventsRouter.post("/:id/favorite", async (req, res) => {
  try {
    await db.query(
      `INSERT INTO event_favorites (user_id, external_event_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, external_event_id) DO NOTHING`,
      [req.user.id, req.params.id],
    );
    return res.status(201).json({ saved: true });
  } catch (error) {
    console.error("Save event favorite error:", error);
    return res.status(500).json({ error: "Unable to save this event." });
  }
});

eventsRouter.get("/published", async (req, res) => {
  const categoryId = Number(req.query.category_id);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    return res.status(400).json({ error: "Choose a category." });
  }

  const ageMonths =
    req.query.age_months === undefined || req.query.age_months === ""
      ? null
      : Number(req.query.age_months);
  if (ageMonths !== null && (!Number.isInteger(ageMonths) || ageMonths < 0)) {
    return res
      .status(400)
      .json({ error: "Age must be a whole number of months." });
  }

  const location = String(req.query.location || "").trim();

  try {
    const result = await db.query(
      `SELECT ${eventColumns},
              ${eventImageColumn},
              COALESCE((
                SELECT json_agg(
                  json_build_object(
                    'id', r.id,
                    'rating', r.rating,
                    'review_text', r.review_text,
                    'created_at', r.created_at,
                    'mine', r.user_id = $3
                  )
                  ORDER BY r.created_at DESC
                )
                FROM reviews r
                WHERE r.external_event_id = external_events.id
                  AND r.status = 'published'
              ), '[]'::json) AS reviews
       FROM external_events
       WHERE status = 'PUBLISHED'
         AND id IN (
           SELECT external_event_id
           FROM event_source_links
           WHERE external_event_id IS NOT NULL
             AND source_record_id LIKE 'category:' || $1::text || ':%'
         )
         AND (
           $2 = ''
           OR address_line_1 ILIKE '%' || $2 || '%'
           OR address_line_2 ILIKE '%' || $2 || '%'
           OR venue_name ILIKE '%' || $2 || '%'
           OR city_id IN (
             SELECT id
             FROM geography.cities
             WHERE city_name ILIKE '%' || $2 || '%'
           )
           OR postal_code_id IN (
             SELECT id
             FROM geography.postal_codes
             WHERE postal_code ILIKE $2 || '%'
           )
         )
       ORDER BY event_date, created_at DESC`,
      [categoryId, location, req.user && req.user.id ? req.user.id : null],
    );
    return res.json({ events: result.rows.map(present) });
  } catch (error) {
    console.error("Published event list error:", error);
    return res.status(500).json({ error: "Unable to load published events." });
  }
});

const readEvent = (body) => {
  const title = clean(body.title);
  const providerId = Number(body.provider_id);
  const categoryId = Number(body.category_id);
  const eventDate = String(body.event_date || "").trim();
  const isFree = body.is_free !== false && body.is_free !== "false";

  if (!Number.isInteger(providerId) || providerId <= 0) {
    return { error: "Choose an approved provider." };
  }
  if (!title) return { error: "Title is required." };
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    return { error: "Choose a category." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
    return { error: "Event date is required." };
  }

  let priceAmount = null;
  if (!isFree) {
    priceAmount = Number(body.price_amount);
    if (!Number.isFinite(priceAmount) || priceAmount < 0) {
      return {
        error: "Enter a price of 0 or more, or mark the event as free.",
      };
    }
  }

  return {
    value: {
      providerId,
      title,
      description: clean(body.short_description) || clean(body.description),
      categoryId,
      eventDate,
      addressLine: clean(body.address_line_1),
      registrationUrl: clean(body.registration_url),
      isFree,
      priceAmount,
    },
  };
};

const readEventId = (raw) => {
  const eventId = Number(raw);
  if (!Number.isInteger(eventId) || eventId <= 0) return null;
  return eventId;
};

eventsRouter.get("/mine", async (req, res) => {
  try {
    const result = await db.query(
      `SELECT ${eventColumns}
       FROM external_events
       WHERE id IN (
         SELECT external_event_id
         FROM event_change_history
         WHERE actor_user_id = $1
           AND change_source = 'PROVIDER'
       )
       ORDER BY created_at DESC`,
      [req.user.id],
    );
    return res.json({ events: result.rows.map(present) });
  } catch (error) {
    console.error("Event list error:", error);
    return res.status(500).json({ error: "Unable to load events." });
  }
});

eventsRouter.post("/", async (req, res) => {
  const parsed = readEvent(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  const { value } = parsed;
  const client = await db.connect();

  try {
    await ensureCategories();
    await client.query("BEGIN");

    const owner = await client.query(
      `SELECT 1
       FROM providers p
       JOIN provider_memberships m ON m.provider_id = p.id
       WHERE p.id = $1
         AND p.approval_status = 'APPROVED'
         AND m.user_id = $2
         AND m.membership_role = 'OWNER'
         AND m.membership_status = 'ACTIVE'`,
      [value.providerId, req.user.id],
    );

    if (owner.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(403).json({
        error: "Only an approved provider can submit an event.",
      });
    }

    const category = await client.query(
      `SELECT id
       FROM activity_categories
       WHERE id = $1
         AND is_active = TRUE`,
      [value.categoryId],
    );
    if (category.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Choose a category." });
    }

    let cityId = null;
    let postalCodeId = null;
    if (value.addressLine) {
      const postal = await client.query(
        `SELECT id
         FROM geography.postal_codes
         WHERE postal_code = $1
         LIMIT 1`,
        [value.addressLine],
      );
      if (postal.rowCount > 0) {
        postalCodeId = postal.rows[0].id;
      } else {
        const city = await client.query(
          `SELECT id
           FROM geography.cities
           WHERE city_name ILIKE $1
           ORDER BY id
           LIMIT 1`,
          [value.addressLine],
        );
        if (city.rowCount > 0) cityId = city.rows[0].id;
      }
    }

    const result = await client.query(
      `INSERT INTO external_events (
         title,
         description,
         event_date,
         timezone,
         address_line_1,
         city_id,
         postal_code_id,
         price_amount,
         currency_code,
         registration_url,
         status
       )
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, 'PENDING_REVIEW')
       RETURNING ${eventColumns}`,
      [
        value.title,
        value.description,
        value.eventDate,
        defaultTimezone,
        value.addressLine,
        cityId,
        postalCodeId,
        value.isFree ? null : value.priceAmount,
        value.isFree ? null : "USD",
        value.registrationUrl,
      ],
    );

    const event = result.rows[0];
    const sourceId = await ensureProviderSource(client);

    await client.query(
      `INSERT INTO event_source_links (
         external_event_id,
         event_source_id,
         source_record_id
       )
       VALUES ($1, $2, $3)`,
      [event.id, sourceId, categoryRecordId(value.categoryId, event.id)],
    );

    await client.query(
      `INSERT INTO event_change_history (
         external_event_id,
         actor_user_id,
         change_source,
         change_summary
       )
       VALUES ($1, $2, 'PROVIDER', $3)`,
      [
        event.id,
        req.user.id,
        `Submitted for review in category ${value.categoryId}.`,
      ],
    );

    await client.query("COMMIT");
    return res.status(201).json({ event: present(event) });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Event submit error:", error);
    return res.status(500).json({ error: "Unable to submit the event." });
  } finally {
    client.release();
  }
});

eventsRouter.patch("/:id/category", async (req, res) => {
  const eventId = readEventId(req.params.id);
  const categoryId = Number(req.body.category_id);
  if (!eventId || !Number.isInteger(categoryId) || categoryId <= 0) {
    return res.status(400).json({ error: "Choose a category." });
  }

  const client = await db.connect();

  try {
    await ensureCategories();
    await client.query("BEGIN");

    const category = await client.query(
      `SELECT id
       FROM activity_categories
       WHERE id = $1
         AND is_active = TRUE`,
      [categoryId],
    );
    if (category.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Choose a category." });
    }

    const owned = await client.query(
      `SELECT 1
       FROM event_change_history h
       JOIN provider_memberships m ON m.user_id = h.actor_user_id
       JOIN providers p ON p.id = m.provider_id
       WHERE h.external_event_id = $1
         AND h.actor_user_id = $2
         AND h.change_source = 'PROVIDER'
         AND m.membership_role = 'OWNER'
         AND m.membership_status = 'ACTIVE'
         AND p.approval_status = 'APPROVED'`,
      [eventId, req.user.id],
    );
    if (owned.rowCount === 0) {
      await client.query("ROLLBACK");
      return res
        .status(403)
        .json({ error: "Only the provider owner can set the category." });
    }

    const sourceId = await ensureProviderSource(client);
    const updated = await client.query(
      `UPDATE event_source_links
       SET source_record_id = 'category:' || $2::text || ':' || external_event_id::text
       WHERE external_event_id = $1
         AND source_record_id LIKE 'category:%'`,
      [eventId, categoryId],
    );
    if (updated.rowCount === 0) {
      await client.query(
        `INSERT INTO event_source_links (
           external_event_id,
           event_source_id,
           source_record_id
         )
         VALUES ($1, $2, $3)`,
        [eventId, sourceId, categoryRecordId(categoryId, eventId)],
      );
    }

    await client.query(
      `INSERT INTO event_change_history (
         external_event_id,
         actor_user_id,
         change_source,
         change_summary
       )
       VALUES ($1, $2, 'CATEGORY', $3)`,
      [eventId, req.user.id, `Category set to ${categoryId}.`],
    );

    await client.query("COMMIT");
    return res.json({ category_id: categoryId });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Event category error:", error);
    return res.status(500).json({ error: "Unable to set the category." });
  } finally {
    client.release();
  }
});

eventsRouter.get("/live", requireRank("moderator"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT ${eventColumns},
              ${eventImageColumn},
              ${eventCategoryColumns}
       FROM external_events
       WHERE UPPER(BTRIM(status)) = 'PUBLISHED'
       ORDER BY title, event_date, created_at DESC`,
    );
    return res.json({ events: result.rows.map(present) });
  } catch (error) {
    console.error("Published event list for staff error:", error);
    return res.status(500).json({ error: "Unable to load published events." });
  }
});

eventsRouter.get("/pending", requireRank("moderator"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT ${eventColumns},
              ${eventImageColumn},
              ${eventCategoryColumns}
       FROM external_events
       WHERE status = 'PENDING_REVIEW'
       ORDER BY created_at`,
    );
    return res.json({ events: result.rows.map(present) });
  } catch (error) {
    console.error("Pending event list error:", error);
    return res
      .status(500)
      .json({ error: "Unable to load events waiting for review." });
  }
});

eventsRouter.patch(
  "/:id/review",
  requireRank("moderator"),
  async (req, res) => {
    const eventId = readEventId(req.params.id);
    const status = String(req.body.publication_status || "").trim();
    if (!eventId) {
      return res
        .status(404)
        .json({ error: "Event waiting for review was not found." });
    }
    if (status !== "PUBLISHED" && status !== "REJECTED") {
      return res
        .status(400)
        .json({ error: "Status must be PUBLISHED or REJECTED." });
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");
      const result = await client.query(
        `UPDATE external_events
       SET status = $1::varchar
       WHERE id = $2::bigint
         AND status = 'PENDING_REVIEW'
       RETURNING ${eventColumns}`,
        [status, eventId],
      );
      if (result.rowCount === 0) {
        await client.query("ROLLBACK");
        return res
          .status(404)
          .json({ error: "Event waiting for review was not found." });
      }

      await client.query(
        `INSERT INTO event_review_records (
         external_event_id,
         reviewer_user_id,
         decision
       )
       VALUES ($1, $2, $3)`,
        [eventId, req.user.id, status],
      );

      await client.query(
        `INSERT INTO event_change_history (
         external_event_id,
         actor_user_id,
         change_source,
         change_summary
       )
       VALUES ($1, $2, 'REVIEW', $3)`,
        [eventId, req.user.id, `Status set to ${status}.`],
      );

      await client.query("COMMIT");
      return res.json({ event: present(result.rows[0]) });
    } catch (error) {
      await client.query("ROLLBACK");
      console.error("Event review error:", error);
      return res.status(500).json({
        error: error.message || "Unable to review the event.",
      });
    } finally {
      client.release();
    }
  },
);

eventsRouter.patch(
  "/:id/unpublish",
  requireRank("moderator"),
  async (req, res) => {
    const eventId = readEventId(req.params.id);
    if (!eventId) {
      return res.status(404).json({ error: "Published event was not found." });
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");
      const result = await client.query(
        `UPDATE external_events
       SET status = 'REJECTED'
       WHERE id = $1::bigint
         AND UPPER(BTRIM(status)) = 'PUBLISHED'
       RETURNING ${eventColumns}`,
        [eventId],
      );
      if (result.rowCount === 0) {
        await client.query("ROLLBACK");
        return res
          .status(404)
          .json({ error: "Published event was not found." });
      }

      await client.query(
        `INSERT INTO event_review_records (
         external_event_id,
         reviewer_user_id,
         decision
       )
       VALUES ($1, $2, 'REJECTED')`,
        [eventId, req.user.id],
      );

      await client.query(
        `INSERT INTO event_change_history (
         external_event_id,
         actor_user_id,
         change_source,
         change_summary
       )
       VALUES ($1, $2, 'REVIEW', 'Removed from the public site. Status set to REJECTED.')`,
        [eventId, req.user.id],
      );

      await client.query("COMMIT");
      return res.json({ event: present(result.rows[0]) });
    } catch (error) {
      await client.query("ROLLBACK");
      console.error("Event unpublish error:", error);
      return res.status(500).json({
        error:
          error.message || "Unable to remove the event from the public site.",
      });
    } finally {
      client.release();
    }
  },
);

const readParentReview = (body) => {
  const rating = Number(body.rating);
  const reviewText = String(body.review_text || "").trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { error: "Choose a rating from 1 to 5." };
  }
  if (!reviewText) return { error: "Write a short comment." };
  if (reviewText.length > 1000) {
    return { error: "Comment must be 1000 characters or less." };
  }
  if (
    body.experience_attested !== true &&
    body.experience_attested !== "true"
  ) {
    return { error: "Confirm that this review is about your own experience." };
  }
  return { value: { rating, reviewText } };
};

const parentReviewColumns = `
  id,
  rating,
  review_text,
  created_at,
  updated_at
`;

const eventCanBeReviewed = async (eventId) => {
  const result = await db.query(
    `SELECT
       id,
       status = 'PUBLISHED' AS published,
       CASE
         WHEN end_at IS NOT NULL THEN end_at <= NOW()
         ELSE event_date < (NOW() AT TIME ZONE timezone)::date
       END AS ended
     FROM external_events
     WHERE id = $1`,
    [eventId],
  );
  if (result.rowCount === 0 || result.rows[0].published !== true) {
    return { status: 404, error: "Published event was not found." };
  }
  if (result.rows[0].ended !== true) {
    return { status: 400, error: "You can review this event after it ends." };
  }
  return { ok: true };
};

eventsRouter.get("/:id/parent-reviews", async (req, res) => {
  const eventId = readEventId(req.params.id);
  if (!eventId) {
    return res.status(404).json({ error: "Published event was not found." });
  }

  try {
    const published = await db.query(
      `SELECT id
       FROM external_events
       WHERE id = $1
         AND status = 'PUBLISHED'`,
      [eventId],
    );
    if (published.rowCount === 0) {
      return res.status(404).json({ error: "Published event was not found." });
    }
    const result = await db.query(
      `SELECT id, rating, review_text, created_at, (user_id = $2) AS mine
       FROM reviews
       WHERE external_event_id = $1
         AND status = 'published'
       ORDER BY created_at DESC`,
      [eventId, req.user.id],
    );
    return res.json({ reviews: result.rows });
  } catch (error) {
    console.error("Event parent review list error:", error);
    return res.status(500).json({ error: "Unable to load reviews." });
  }
});

eventsRouter.post(
  "/:id/parent-reviews",
  requireRole("parent"),
  async (req, res) => {
    const eventId = readEventId(req.params.id);
    const parsed = readParentReview(req.body);
    if (!eventId) {
      return res.status(404).json({ error: "Published event was not found." });
    }
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    try {
      const ready = await eventCanBeReviewed(eventId);
      if (ready.error)
        return res.status(ready.status).json({ error: ready.error });

      const result = await db.query(
        `INSERT INTO reviews (
         user_id,
         external_event_id,
         rating,
         review_text,
         status,
         experience_attested
       )
       VALUES ($1, $2, $3, $4, 'published', TRUE)
       RETURNING ${parentReviewColumns}`,
        [req.user.id, eventId, parsed.value.rating, parsed.value.reviewText],
      );
      return res
        .status(201)
        .json({ review: { ...result.rows[0], mine: true } });
    } catch (error) {
      if (error.code === "23505") {
        return res
          .status(409)
          .json({ error: "You already reviewed this event." });
      }
      console.error("Event parent review error:", error);
      return res.status(500).json({ error: "Unable to save the review." });
    }
  },
);

eventsRouter.patch(
  "/:id/parent-reviews",
  requireRole("parent"),
  async (req, res) => {
    const eventId = readEventId(req.params.id);
    const parsed = readParentReview(req.body);
    if (!eventId) {
      return res.status(404).json({ error: "Published event was not found." });
    }
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    try {
      const ready = await eventCanBeReviewed(eventId);
      if (ready.error)
        return res.status(ready.status).json({ error: ready.error });

      const result = await db.query(
        `UPDATE reviews
       SET rating = $1,
           review_text = $2,
           status = 'published',
           experience_attested = TRUE
       WHERE user_id = $3
         AND external_event_id = $4
       RETURNING ${parentReviewColumns}`,
        [parsed.value.rating, parsed.value.reviewText, req.user.id, eventId],
      );
      if (result.rowCount === 0) {
        return res
          .status(404)
          .json({ error: "You have not reviewed this event." });
      }
      return res.json({ review: { ...result.rows[0], mine: true } });
    } catch (error) {
      console.error("Event parent review update error:", error);
      return res.status(500).json({ error: "Unable to update the review." });
    }
  },
);
