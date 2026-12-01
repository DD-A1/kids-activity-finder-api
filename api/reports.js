import express from "express";
import { db } from "../db/client.js";
import { authenticateToken } from "../middleware/authenticateToken.js";
import { requireRole } from "../middleware/requireRole.js";
import { requireRank } from "./providers.js";

// reports has no review_id column. A review report stores the review's
// activity_id or external_event_id, and puts [[review:<id>]] in description.
// reports has no reviewer column. Marking a report reviewed sets status to
// 'reviewed' and records the moderator on moderation_actions.

export const reportsRouter = express.Router();
reportsRouter.use(authenticateToken);

const reasonCodes = ["inaccurate", "inappropriate", "safety", "other"];

const readId = (raw) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
};

const readReport = (body) => {
  const reasonCode = String(body.reason_code || "").trim();
  const description = String(body.description || "").trim();
  if (!reasonCodes.includes(reasonCode)) {
    return { error: "Choose a reason." };
  }
  if (description.length > 2000) {
    return { error: "Details must be 2000 characters or less." };
  }
  return { value: { reasonCode, description: description || null } };
};

const reviewMarker = (reviewId, details) => {
  const marker = `[[review:${reviewId}]]`;
  return details ? `${marker}\n${details}` : marker;
};

const parentDescription = (description) => {
  if (!description) return null;
  const match = description.match(/^\[\[review:\d+\]\]\n?/);
  if (!match) return description;
  const rest = description.slice(match[0].length).trim();
  return rest || null;
};

const presentReport = (row) => ({
  id: row.id,
  reason_code: row.reason_code,
  description: parentDescription(row.description),
  status: row.status,
  created_at: row.created_at,
  activity_id: row.activity_id,
  activity_title: row.activity_title,
  external_event_id: row.external_event_id,
  event_title: row.event_title,
  review: row.review_id
    ? {
        id: row.review_id,
        rating: row.review_rating,
        review_text: row.review_text,
      }
    : null,
});

reportsRouter.post(
  "/activities/:activityId",
  requireRole("parent"),
  async (req, res) => {
    const activityId = readId(req.params.activityId);
    const parsed = readReport(req.body);
    if (!activityId) {
      return res
        .status(404)
        .json({ error: "Published activity was not found." });
    }
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    try {
      const published = await db.query(
        `SELECT id
       FROM activities
       WHERE id = $1
         AND publication_status = 'PUBLISHED'`,
        [activityId],
      );
      if (published.rowCount === 0) {
        return res
          .status(404)
          .json({ error: "Published activity was not found." });
      }

      const result = await db.query(
        `INSERT INTO reports (
         reporter_user_id,
         activity_id,
         reason_code,
         description,
         status
       )
       VALUES ($1, $2, $3, $4, 'open')
       RETURNING id, status, created_at`,
        [
          req.user.id,
          activityId,
          parsed.value.reasonCode,
          parsed.value.description,
        ],
      );
      return res.status(201).json({ report: result.rows[0] });
    } catch (error) {
      console.error("Activity report error:", error);
      return res.status(500).json({ error: "Unable to submit the report." });
    }
  },
);

reportsRouter.post(
  "/reviews/:reviewId",
  requireRole("parent"),
  async (req, res) => {
    const reviewId = readId(req.params.reviewId);
    const parsed = readReport(req.body);
    if (!reviewId) {
      return res.status(404).json({ error: "Review was not found." });
    }
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    try {
      const review = await db.query(
        `SELECT id, activity_id, external_event_id
       FROM reviews
       WHERE id = $1`,
        [reviewId],
      );
      if (review.rowCount === 0) {
        return res.status(404).json({ error: "Review was not found." });
      }

      const target = review.rows[0];
      const result = await db.query(
        `INSERT INTO reports (
         reporter_user_id,
         activity_id,
         external_event_id,
         reason_code,
         description,
         status
       )
       VALUES ($1, $2, $3, $4, $5, 'open')
       RETURNING id, status, created_at`,
        [
          req.user.id,
          target.activity_id,
          target.external_event_id,
          parsed.value.reasonCode,
          reviewMarker(target.id, parsed.value.description),
        ],
      );
      return res.status(201).json({ report: result.rows[0] });
    } catch (error) {
      console.error("Review report error:", error);
      return res.status(500).json({ error: "Unable to submit the report." });
    }
  },
);

reportsRouter.get("/", requireRank("moderator"), async (req, res) => {
  try {
    const result = await db.query(
      `SELECT
         rp.id,
         rp.reason_code,
         rp.description,
         rp.status,
         rp.created_at,
         rp.activity_id,
         rp.external_event_id,
         a.title AS activity_title,
         e.title AS event_title,
         rv.id AS review_id,
         rv.rating AS review_rating,
         rv.review_text
       FROM reports rp
       LEFT JOIN activities a ON a.id = rp.activity_id
       LEFT JOIN external_events e ON e.id = rp.external_event_id
       LEFT JOIN reviews rv
         ON rp.description ~ '^\\[\\[review:[0-9]+\\]\\]'
        AND rv.id = substring(rp.description from '^\\[\\[review:([0-9]+)\\]\\]')::bigint
        AND (
          (rp.activity_id IS NOT NULL AND rv.activity_id = rp.activity_id)
          OR (rp.external_event_id IS NOT NULL AND rv.external_event_id = rp.external_event_id)
        )
       WHERE rp.status = 'open'
       ORDER BY rp.created_at DESC`,
    );
    return res.json({ reports: result.rows.map(presentReport) });
  } catch (error) {
    console.error("Open report list error:", error);
    return res.status(500).json({ error: "Unable to load open reports." });
  }
});

const moderationTarget = (report) => {
  if (report.activity_id)
    return { column: "activity_id", id: report.activity_id };
  if (report.external_event_id) {
    return { column: "external_event_id", id: report.external_event_id };
  }
  if (report.provider_id)
    return { column: "provider_id", id: report.provider_id };
  return null;
};

reportsRouter.patch("/:id", requireRank("moderator"), async (req, res) => {
  const reportId = readId(req.params.id);
  if (!reportId) {
    return res.status(404).json({ error: "Open report was not found." });
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `UPDATE reports
       SET status = 'reviewed'
       WHERE id = $1
         AND status = 'open'
       RETURNING id, status, activity_id, external_event_id, provider_id`,
      [reportId],
    );
    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Open report was not found." });
    }

    const target = moderationTarget(result.rows[0]);
    if (target) {
      await client.query(
        `INSERT INTO moderation_actions (
           moderator_user_id,
           ${target.column},
           action_code,
           reason
         )
         VALUES ($1, $2, 'REPORT_REVIEWED', $3)`,
        [req.user.id, target.id, `report:${result.rows[0].id}`],
      );
    }

    await client.query("COMMIT");
    return res.json({
      report: { id: result.rows[0].id, status: result.rows[0].status },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Report review error:", error);
    return res
      .status(500)
      .json({ error: "Unable to mark the report reviewed." });
  } finally {
    client.release();
  }
});
