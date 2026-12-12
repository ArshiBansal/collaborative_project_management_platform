import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { logError } from "../middleware/logger.js";

export function createHealthRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/health", (_req, res) => res.json({ status: "ok" }));
  router.get("/health/ready", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", checks: { database: "ok" } });
    } catch (error) {
      logError("database_readiness_failed", {
        requestId: String(res.getHeader("X-Request-Id") ?? ""),
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      res.status(503).json({ status: "unavailable", checks: { database: "unavailable" } });
    }
  });

  return router;
}
