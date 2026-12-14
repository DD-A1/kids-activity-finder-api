import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./db/client.js";
import { authorizationRouter } from "./api/authorization.js";
import { childrenRouter } from "./api/children.js";
import { householdRouter } from "./api/household.js";
import { providersRouter } from "./api/providers.js";
import { activitiesRouter } from "./api/activities.js";
import { eventsRouter } from "./api/events.js";
import { reportsRouter } from "./api/reports.js";
import { draftsRouter } from "./api/drafts.js";
import { rolesRouter } from "./api/roles.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const uploadsRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "uploads",
);

// Middleware
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  }),
);

app.use(express.json());
app.use("/uploads", express.static(uploadsRoot));
app.use("/api/auth", authorizationRouter);
app.use("/api/children", childrenRouter);
app.use("/api/household", householdRouter);
app.use("/api/providers", providersRouter);
app.use("/api/activities", activitiesRouter);
app.use("/api/events", eventsRouter);
app.use("/api/reports", reportsRouter);
app.use("/api/drafts", draftsRouter);
app.use("/api/roles", rolesRouter);

// Health check route
app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "success",
    message: "Kids Activity Finder API is running!",
  });
});

// Database connection test
app.get("/api/db-test", async (req, res) => {
  try {
    const result = await db.query("SELECT NOW()");

    res.status(200).json({
      status: "success",
      message: "Database connection successful!",
      time: result.rows[0].now,
    });
  } catch (error) {
    console.error("Database connection error:", error);

    res.status(500).json({
      status: "error",
      message: "Database connection failed.",
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
