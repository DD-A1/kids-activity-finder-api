import express from "express";
import { db } from "../db/client.js";
import { authenticateToken } from "../middleware/authenticateToken.js";
import { loadRoles, requireRank } from "./providers.js";

export const rolesRouter = express.Router();

rolesRouter.use(authenticateToken);

const roleCodes = ["parent", "provider", "moderator", "admin", "super_admin"];
const privilegedRoles = new Set(["moderator", "admin", "super_admin"]);

const readEmail = (value) =>
  String(value || "")
    .trim()
    .toLowerCase();

const findUser = async (email) => {
  const result = await db.query(
    `SELECT id, email
     FROM users
     WHERE lower(btrim(email)) = $1`,
    [email],
  );
  return result.rows[0] || null;
};

const activeRoles = async (userId) => {
  const access = await loadRoles(userId);
  return access.roles;
};

rolesRouter.get("/", requireRank("super_admin"), async (req, res) => {
  const email = readEmail(req.query.email);
  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "Enter the account email." });
  }

  try {
    const user = await findUser(email);
    if (!user) {
      return res.status(404).json({ error: "No account uses that email." });
    }
    const roles = await activeRoles(user.id);
    return res.json({
      email: user.email,
      roles,
      message: roles.length
        ? `Active roles: ${roles.join(", ")}.`
        : "That account has no active roles.",
    });
  } catch (error) {
    console.error("Role lookup error:", error);
    return res.status(500).json({ error: "Unable to load roles." });
  }
});

rolesRouter.post("/", requireRank("super_admin"), async (req, res) => {
  const email = readEmail(req.body?.email);
  const roleCode = String(req.body?.role_code || "").trim();
  const action = String(req.body?.action || "").trim();

  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "Enter the account email." });
  }
  if (!roleCodes.includes(roleCode)) {
    return res
      .status(400)
      .json({
        error: "Choose parent, provider, moderator, admin, or super_admin.",
      });
  }
  if (action !== "grant" && action !== "revoke") {
    return res.status(400).json({ error: "Choose grant or revoke." });
  }

  try {
    const user = await findUser(email);
    if (!user) {
      return res.status(404).json({ error: "No account uses that email." });
    }

    const sameUser = Number(user.id) === Number(req.user.id);
    if (action === "grant" && sameUser && privilegedRoles.has(roleCode)) {
      return res
        .status(403)
        .json({ error: "You cannot grant yourself a privileged role." });
    }

    if (action === "revoke" && roleCode === "super_admin") {
      const remaining = await db.query(
        `SELECT COUNT(*)::int AS total
         FROM user_roles
         WHERE role_code = 'super_admin'
           AND revoked_at IS NULL
           AND user_id <> $1`,
        [user.id],
      );
      if (remaining.rows[0].total === 0) {
        return res
          .status(400)
          .json({ error: "At least one super_admin must stay active." });
      }
    }

    if (action === "grant") {
      let inserted;
      try {
        inserted = await db.query(
          `INSERT INTO user_roles (user_id, role_code)
           SELECT $1, $2
           WHERE NOT EXISTS (
             SELECT 1
             FROM user_roles
             WHERE user_id = $1
               AND role_code = $2
               AND revoked_at IS NULL
           )
           RETURNING role_code`,
          [user.id, roleCode],
        );
      } catch (error) {
        if (error.code !== "23505") throw error;
        inserted = { rowCount: 0 };
      }

      const roles = await activeRoles(user.id);
      console.info(
        `Role grant ${roleCode} for user ${user.id} by user ${req.user.id}`,
      );
      return res.json({
        email: user.email,
        roles,
        action,
        role_code: roleCode,
        message: inserted.rowCount
          ? `Granted ${roleCode}. Active roles: ${roles.join(", ") || "none"}.`
          : `That account already has ${roleCode}.`,
      });
    }

    const revoked = await db.query(
      `UPDATE user_roles
       SET revoked_at = CURRENT_TIMESTAMP
       WHERE user_id = $1
         AND role_code = $2
         AND revoked_at IS NULL
       RETURNING role_code`,
      [user.id, roleCode],
    );
    const roles = await activeRoles(user.id);
    console.info(
      `Role revoke ${roleCode} for user ${user.id} by user ${req.user.id}`,
    );
    return res.json({
      email: user.email,
      roles,
      action,
      role_code: roleCode,
      message: revoked.rowCount
        ? `Revoked ${roleCode}. Active roles: ${roles.join(", ") || "none"}.`
        : `That account does not have an active ${roleCode} role.`,
    });
  } catch (error) {
    console.error("Role change error:", error);
    return res.status(500).json({ error: "Unable to change that role." });
  }
});
