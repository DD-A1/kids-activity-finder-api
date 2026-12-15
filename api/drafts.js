import { randomUUID } from "node:crypto";
import express from "express";
import { db } from "../db/client.js";
import { authenticateToken } from "../middleware/authenticateToken.js";
import { requireRank } from "./providers.js";
import { draftCatalogLimit, selectNewDrafts } from "./draftCatalog.js";
import { searchPublicDrafts } from "./draftSearch.js";
import { searchGeminiDrafts } from "./geminiDrafts.js";

// Staff drafts reuse the activity and event insert columns.
// Activities stay publication_status PENDING_REVIEW.
// Events stay status PENDING_REVIEW.
// Nothing here publishes a listing or writes user_roles.
// When process.env.GEMINI_API_KEY is set, the same request asks Gemini.
// The public-page search always runs as well. Listings it finds are saved
// even when Gemini is slow, empty, or errors. The key is not logged.

export const draftsRouter = express.Router();
draftsRouter.use(authenticateToken);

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

const readRequest = (body) => {
  const request = String(body?.request || "").trim();
  if (!request) return { error: "Type a request." };
  if (request.length > 1000) {
    return { error: "Request must be 1000 characters or less." };
  }
  return { value: request };
};

const clock = (value) => {
  const [hourText, minute] = String(value || "").split(":");
  const hour = Number(hourText);
  if (!Number.isInteger(hour) || !minute) return "";
  const suffix = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${minute} ${suffix}`;
};

const timeLabel = (item) =>
  item.endTime
    ? `${clock(item.startTime)} to ${clock(item.endTime)}`
    : clock(item.startTime);

const priceNote = (item) => {
  if (item.priceKnown === true && Number(item.priceAmount) > 0)
    return `Price $${item.priceAmount}.`;
  if (item.priceKnown === true) return "Free.";
  if (item.priceKnown === false) return "Price was not listed.";
  if (item.ticketed) return "Ticketed. Confirm the price before publishing.";
  return "Free.";
};

const listingText = (item) => {
  const image = item.imageUrl ? ` Public image: ${item.imageUrl}` : "";
  const link = item.registrationUrl ? ` Page: ${item.registrationUrl}` : "";
  const when = [item.date, timeLabel(item)].filter(Boolean).join(", ");
  return (
    [
      item.summary,
      item.age,
      when ? `${when}.` : "",
      placeLine(item),
      priceNote(item),
    ]
      .filter(Boolean)
      .join(" ") +
    image +
    link
  );
};

const ensureCategories = async (client) => {
  for (const [code, name] of establishedCategories) {
    await client.query(
      `INSERT INTO activity_categories (category_code, category_name, display_order)
       VALUES ($1, $2, $3)
       ON CONFLICT (category_code) DO NOTHING`,
      [code, name, establishedCategories.findIndex((item) => item[0] === code)],
    );
  }
};

const categoryIdFor = async (client, code) => {
  const result = await client.query(
    `SELECT id
     FROM activity_categories
     WHERE category_code = $1
       AND is_active = TRUE`,
    [code],
  );
  return result.rowCount ? result.rows[0].id : null;
};

const findCityId = async (client, city, cache) => {
  if (!city) return null;
  if (cache.has(city)) return cache.get(city);
  const result = await client.query(
    `SELECT id
     FROM geography.cities
     WHERE city_name ILIKE $1
     ORDER BY id
     LIMIT 1`,
    [city],
  );
  const cityId = result.rowCount ? result.rows[0].id : null;
  cache.set(city, cityId);
  return cityId;
};

const findPostalCodeId = async (client, postalCode, cache) => {
  if (!postalCode) return null;
  if (cache.has(postalCode)) return cache.get(postalCode);
  const result = await client.query(
    `SELECT id
     FROM geography.postal_codes
     WHERE postal_code = $1
     LIMIT 1`,
    [postalCode],
  );
  const postalCodeId = result.rowCount ? result.rows[0].id : null;
  cache.set(postalCode, postalCodeId);
  return postalCodeId;
};

// The activities table requires a provider. This row is not approved and
// has no membership, so the provider review route cannot grant a role.
const ensureDraftProvider = async (client) => {
  const existing = await client.query(
    `SELECT id
     FROM providers
     WHERE display_name = 'ZenGoPlay drafts'
     ORDER BY id
     LIMIT 1`,
  );
  if (existing.rowCount > 0) return existing.rows[0].id;

  const created = await client.query(
    `INSERT INTO providers (
       provider_type,
       display_name,
       description,
       website_url,
       approval_status,
       contact_email
     )
     VALUES (
       'ORGANIZATION',
       'ZenGoPlay drafts',
       'Holds staff drafts. Not an application. No membership, so review cannot grant a role.',
       NULL,
       'PENDING',
       'drafts@zengoplay.local'
     )
     RETURNING id`,
  );
  return created.rows[0].id;
};

const ensureDraftSource = async (client) => {
  const existing = await client.query(
    `SELECT id
     FROM event_sources
     WHERE source_type = 'STAFF_DRAFT'
       AND source_name = 'ZenGoPlay drafts'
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
       'ZenGoPlay drafts',
       'https://kids-activity-finder.local/staff-drafts',
       'STAFF_DRAFT',
       'LOCAL_CATALOG',
       'PUBLIC_RECORD',
       INTERVAL '1 day'
     )
     RETURNING id`,
  );
  return created.rows[0].id;
};

const linkSql = (column) => `
  ${column} IS NOT NULL
  AND $2::text IS NOT NULL
  AND lower(regexp_replace(regexp_replace(${column}, '^https?://(www\\.)?', '', 'i'), '/+$', ''))
    = lower(regexp_replace(regexp_replace($2, '^https?://(www\\.)?', '', 'i'), '/+$', ''))
`;

const savedListings = async () => {
  const result = await db.query(
    `SELECT btrim(title) AS title, registration_url AS link
     FROM activities
     WHERE publication_status IN ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED')
     UNION
     SELECT btrim(title), registration_url
     FROM external_events
     WHERE status IN ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED')`,
  );
  return result.rows;
};

const existingActivity = async (client, item) => {
  const result = await client.query(
    `SELECT publication_status
     FROM activities
     WHERE publication_status IN ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED')
       AND (
         lower(btrim(title)) = lower(btrim($1))
         OR (${linkSql("registration_url")})
       )
     ORDER BY CASE publication_status
       WHEN 'REJECTED' THEN 0
       WHEN 'PENDING_REVIEW' THEN 1
       ELSE 2
     END
     LIMIT 1`,
    [item.title, item.registrationUrl || null],
  );
  return result.rowCount ? result.rows[0].publication_status : null;
};

const existingEvent = async (client, item) => {
  const result = await client.query(
    `SELECT status
     FROM external_events
     WHERE status IN ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED')
       AND (
         lower(btrim(title)) = lower(btrim($1))
         OR (${linkSql("registration_url")})
       )
     ORDER BY CASE status
       WHEN 'REJECTED' THEN 0
       WHEN 'PENDING_REVIEW' THEN 1
       ELSE 2
     END
     LIMIT 1`,
    [item.title, item.registrationUrl || null],
  );
  return result.rowCount ? result.rows[0].status : null;
};

const skipReason = (status) => {
  if (status === "REJECTED") return "Already rejected.";
  if (status === "PUBLISHED") return "Already published.";
  return "Already waiting for review.";
};

const publishReady = (item) => {
  const categories = new Set([
    "SPORTS",
    "EDUCATION",
    "ARTS_AND_CRAFTS",
    "MUSIC",
    "RECREATION",
    "READING_AND_LITERACY",
    "STEM_AND_TECHNOLOGY",
  ]);
  const address = String(item?.address || "");
  return Boolean(
    categories.has(item?.categoryCode) &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(item?.date || "")) &&
    item.date >= new Date().toISOString().slice(0, 10) &&
    /^\d{2}:\d{2}$/.test(String(item?.startTime || "")) &&
    String(item?.age || "").trim() &&
    !/not on the page/i.test(item.age) &&
    item.minimumAgeMonths !== null &&
    item.minimumAgeMonths !== undefined &&
    (/\d/.test(address) ||
      /\b(park|center|centre|school|elementary|church|academy|library|museum|ymca|field|gym|pool|playground|club|studio|house|gallery)\b/i.test(
        address,
      )) &&
    item.priceKnown === true &&
    /^https?:\/\//i.test(item.registrationUrl || "") &&
    /^https?:\/\//i.test(item.imageUrl || ""),
  );
};

const placeLine = (item) => {
  const parts = [];
  const push = (value) => {
    const text = String(value || "").trim();
    if (!text) return;
    const haystack = parts.join(", ").toLowerCase();
    if (haystack.includes(text.toLowerCase())) return;
    parts.push(text);
  };
  push(item.venue);
  String(item.address || "")
    .split(",")
    .forEach(push);
  return parts.join(", ");
};

const presentDraft = (item, id) => ({
  id,
  title: item.title,
  category_code: item.categoryCode,
  date: item.date || null,
  time: timeLabel(item) || null,
  age: item.age || null,
  place: placeLine(item) || null,
  price: item.priceKnown
    ? Number(item.priceAmount) > 0
      ? `$${item.priceAmount}`
      : "Free"
    : null,
  image_url: item.imageUrl,
  page_url: item.registrationUrl || null,
  publication_status: "PENDING_REVIEW",
});

const insertActivity = async (
  client,
  item,
  userId,
  providerId,
  categoryId,
  cityId,
  postalCodeId,
) => {
  const text = listingText(item);
  const listedPrice = item.priceKnown === true && Number(item.priceAmount) > 0;
  const created = await client.query(
    `INSERT INTO activities (
       provider_id,
       created_by_user_id,
       title,
       short_description,
       description,
       activity_format,
       minimum_age_months,
       maximum_age_months,
       is_free,
       price_amount,
       registration_url,
       publication_status
     )
     VALUES ($1, $2, $3, $4, $5, 'IN_PERSON', $6, $7, $8, $9, $10, 'PENDING_REVIEW')
     RETURNING id`,
    [
      providerId,
      userId,
      item.title,
      text.slice(0, 500),
      text,
      item.minimumAgeMonths,
      item.maximumAgeMonths,
      !listedPrice,
      listedPrice ? Number(item.priceAmount) : null,
      item.registrationUrl,
    ],
  );
  const activityId = created.rows[0].id;

  await client.query(
    `INSERT INTO activity_category_links (activity_id, category_id, is_primary)
     VALUES ($1, $2, TRUE)`,
    [activityId, categoryId],
  );

  const location = await client.query(
    `INSERT INTO activity_locations (
       activity_id,
       address_line_1,
       city_id,
       postal_code_id,
       online_url,
       location_notes
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      activityId,
      item.address || null,
      cityId,
      postalCodeId,
      item.registrationUrl,
      item.venue || null,
    ],
  );

  if (item.date) {
    const allDay = !item.startTime;
    await client.query(
      `INSERT INTO activity_sessions (
         activity_id,
         activity_location_id,
         session_date,
         start_time,
         end_time,
         timezone,
         is_all_day,
         status
       )
       VALUES ($1, $2, $3::date, $4::time, $5::time, $6, $7, 'SCHEDULED')`,
      [
        activityId,
        location.rows[0].id,
        item.date,
        allDay ? null : item.startTime,
        allDay ? null : item.endTime,
        item.timezone || defaultTimezone,
        allDay,
      ],
    );
  }

  if (item.imageUrl) {
    await client.query(
      `INSERT INTO activity_images (
         activity_id,
         storage_key,
         media_url,
         alt_text,
         sort_order,
         is_primary,
         moderation_status,
         rights_confirmed_at
       )
       VALUES ($1, $2, $3, $4, 0, TRUE, 'PENDING', CURRENT_TIMESTAMP)`,
      [
        activityId,
        `external/${activityId}/${randomUUID()}`,
        item.imageUrl,
        item.imageAlt,
      ],
    );
  }

  return activityId;
};

const insertEvent = async (
  client,
  item,
  userId,
  sourceId,
  categoryId,
  cityId,
  postalCodeId,
) => {
  const text = listingText(item);
  const created = await client.query(
    `INSERT INTO external_events (
       title,
       description,
       event_date,
       start_at,
       end_at,
       timezone,
       venue_name,
       address_line_1,
       city_id,
       postal_code_id,
       price_amount,
       currency_code,
       registration_url,
       status
     )
     VALUES (
       $1,
       $2,
       $3::date,
       CASE
         WHEN $4::text IS NULL THEN NULL
         ELSE ($3::text || ' ' || $4::text)::timestamp AT TIME ZONE $5
       END,
       CASE
         WHEN $6::text IS NULL OR $4::text IS NULL THEN NULL
         ELSE ($3::text || ' ' || $6::text)::timestamp AT TIME ZONE $5
       END,
       $5,
       $7,
       $8,
       $9,
       $10,
       $11,
       $12,
       $13,
       'PENDING_REVIEW'
     )
     RETURNING id`,
    [
      item.title,
      text,
      item.date,
      item.startTime,
      item.timezone || defaultTimezone,
      item.endTime,
      item.venue || null,
      item.address || null,
      cityId,
      postalCodeId,
      item.priceKnown === true ? Number(item.priceAmount) : null,
      item.priceKnown === true ? "USD" : null,
      item.registrationUrl,
    ],
  );
  const eventId = created.rows[0].id;

  await client.query(
    `INSERT INTO event_source_links (
       external_event_id,
       event_source_id,
       source_record_id,
       normalized_source_url,
       image_rights_confirmed_at,
       image_attribution
     )
     VALUES (
       $1,
       $2,
       $3,
       $4,
       CASE WHEN $5::text IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END,
       $5
     )`,
    [
      eventId,
      sourceId,
      `category:${categoryId}:${eventId}`,
      item.registrationUrl,
      item.imageUrl,
    ],
  );

  await client.query(
    `INSERT INTO event_change_history (
       external_event_id,
       actor_user_id,
       change_source,
       change_summary
     )
     VALUES ($1, $2, 'STAFF', $3)`,
    [
      eventId,
      userId,
      `Staff draft in category ${item.categoryCode}. Status PENDING_REVIEW.`,
    ],
  );

  return eventId;
};

draftsRouter.post("/", requireRank("moderator"), async (req, res) => {
  const parsed = readRequest(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  let picked = [];
  let source = "none";
  let saved = [];
  try {
    saved = await savedListings();
  } catch (error) {
    console.error("Saved listing lookup error:", error);
  }
  const publicSearch = searchPublicDrafts(parsed.value, saved).catch(
    (error) => {
      console.error("Staff draft search error:", error);
      return [];
    },
  );
  const geminiSearch = searchGeminiDrafts(parsed.value, saved).catch(
    (error) => {
      console.error("Gemini draft search error:", error);
      return [];
    },
  );
  const [found, gemini] = await Promise.all([publicSearch, geminiSearch]);
  const geminiRows = Array.isArray(gemini) ? gemini : [];
  const seen = new Set();
  const addListing = (item) => {
    const title = String(item?.title || "")
      .trim()
      .toLowerCase();
    const link = String(item?.registrationUrl || "")
      .trim()
      .toLowerCase();
    if (!title) return;
    const key = `${title}|${link}`;
    if (seen.has(key)) return;
    seen.add(key);
    picked.push(item);
  };
  const titles = saved.map((row) => row.title);
  for (const item of selectNewDrafts(geminiRows, titles).create.filter(
    publishReady,
  )) {
    if (picked.length >= 30) break;
    addListing(item);
  }
  if (picked.length > 0) source = "gemini";
  for (const item of Array.isArray(found) ? found : []) {
    if (picked.length >= 30) break;
    addListing(item);
  }
  if (source === "none" && picked.length > 0) source = "web_search";
  if (picked.length === 0) {
    return res.json({
      source,
      limit: draftCatalogLimit,
      message:
        "No new child-friendly listings with category, date, time, age, address, price, link, and picture were found. Nothing was saved.",
      activities: [],
      events: [],
      skipped: [],
    });
  }

  const client = await db.connect();
  const activities = [];
  const events = [];
  const skipped = [];

  try {
    await client.query("BEGIN");
    await ensureCategories(client);

    let providerId = null;
    let sourceId = null;
    const cities = new Map();
    const postalCodes = new Map();

    for (const item of picked) {
      const categoryId = await categoryIdFor(client, item.categoryCode);
      if (!categoryId) {
        await client.query("ROLLBACK");
        return res.status(500).json({ error: "Choose a category." });
      }

      const cityId = await findCityId(client, item.city, cities);
      const postalCodeId = await findPostalCodeId(
        client,
        item.postalCode,
        postalCodes,
      );

      if (item.kind !== "event" || !item.date) {
        const status = await existingActivity(client, item);
        if (status) {
          skipped.push({
            kind: "activity",
            title: item.title,
            reason: skipReason(status),
          });
          continue;
        }
        if (!providerId) providerId = await ensureDraftProvider(client);
        const activityId = await insertActivity(
          client,
          item,
          req.user.id,
          providerId,
          categoryId,
          cityId,
          postalCodeId,
        );
        activities.push(presentDraft(item, activityId));
        continue;
      }

      const status = await existingEvent(client, item);
      if (status) {
        skipped.push({
          kind: "event",
          title: item.title,
          reason: skipReason(status),
        });
        continue;
      }
      if (!sourceId) sourceId = await ensureDraftSource(client);
      const eventId = await insertEvent(
        client,
        item,
        req.user.id,
        sourceId,
        categoryId,
        cityId,
        postalCodeId,
      );
      events.push(presentDraft(item, eventId));
    }

    await client.query("COMMIT");

    const created = activities.length + events.length;
    return res.status(created > 0 ? 201 : 200).json({
      source,
      limit: draftCatalogLimit,
      message:
        created > 0
          ? `Drafts saved for review: ${[...activities, ...events].map((item) => item.title).join(", ")}. They are not published.`
          : "Nothing new was saved. Matching listings are already waiting, already published, or already rejected.",
      activities,
      events,
      skipped,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Staff draft error:", error);
    return res.status(500).json({ error: "Unable to save drafts for review." });
  } finally {
    client.release();
  }
});
