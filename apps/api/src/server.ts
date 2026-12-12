import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { logError } from "./middleware/logger.js";
import { app, httpServer, io } from "./app.js";

const redisClients: Array<{ quit: () => Promise<unknown> }> = [];

async function startServer() {
  if (env.redisUrl) {
    const publisher = createClient({ url: env.redisUrl });
    const subscriber = publisher.duplicate();
    publisher.on("error", (error) => logError("redis_publisher_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    }));
    subscriber.on("error", (error) => logError("redis_subscriber_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    }));
    await Promise.all([publisher.connect(), subscriber.connect()]);
    io.adapter(createAdapter(publisher, subscriber));
    redisClients.push(publisher, subscriber);
  }

  httpServer.listen(env.apiPort, () => {
    console.info(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      event: "api_listening",
      port: env.apiPort,
    }));
  });
}

async function shutdown() {
  await new Promise<void>((resolve) => io.close(() => resolve()));
  await Promise.all(redisClients.map((client) => client.quit()));
  await prisma.$disconnect();
}

void startServer().catch(async (error: unknown) => {
  logError("api_start_failed", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  await Promise.all(redisClients.map((client) => client.quit()));
  await prisma.$disconnect();
  process.exitCode = 1;
});

process.on("SIGTERM", () => {
  void shutdown().catch((error: unknown) => {
    logError("api_shutdown_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
});
process.on("SIGINT", () => {
  void shutdown().catch((error: unknown) => {
    logError("api_shutdown_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
});

export { app };
