import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { app, httpServer, io } from "./app.js";

const redisClients: Array<{ quit: () => Promise<unknown> }> = [];

async function startServer() {
  if (env.redisUrl) {
    const publisher = createClient({ url: env.redisUrl });
    const subscriber = publisher.duplicate();
    publisher.on("error", (error) => console.error("Redis publisher error", error));
    subscriber.on("error", (error) => console.error("Redis subscriber error", error));
    await Promise.all([publisher.connect(), subscriber.connect()]);
    io.adapter(createAdapter(publisher, subscriber));
    redisClients.push(publisher, subscriber);
  }

  httpServer.listen(env.apiPort, () => {
    console.log(`Project API listening on http://localhost:${env.apiPort}`);
  });
}

async function shutdown() {
  await new Promise<void>((resolve) => io.close(() => resolve()));
  await Promise.all(redisClients.map((client) => client.quit()));
  await prisma.$disconnect();
}

void startServer().catch(async (error: unknown) => {
  console.error("Could not start the project API", error);
  await Promise.all(redisClients.map((client) => client.quit()));
  await prisma.$disconnect();
  process.exitCode = 1;
});

process.on("SIGTERM", () => {
  void shutdown().catch((error: unknown) => {
    console.error("Could not shut down the project API cleanly", error);
    process.exitCode = 1;
  });
});
process.on("SIGINT", () => {
  void shutdown().catch((error: unknown) => {
    console.error("Could not shut down the project API cleanly", error);
    process.exitCode = 1;
  });
});

export { app };
