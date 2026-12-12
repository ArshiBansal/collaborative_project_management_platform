import type { Server as HttpServer } from "node:http";
import jwt from "jsonwebtoken";
import type { PrismaClient } from "@prisma/client";
import { Server as SocketServer } from "socket.io";
import { logError } from "../middleware/logger.js";

export function createRealtimeServer(
  httpServer: HttpServer,
  prisma: PrismaClient,
  accessSecret: string,
  appOrigin: string,
) {
  const io = new SocketServer(httpServer, {
    cors: { origin: appOrigin, credentials: true },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string") {
      next(new Error("Authentication required."));
      return;
    }
    try {
      const payload = jwt.verify(token, accessSecret) as jwt.JwtPayload;
      if (typeof payload.sub !== "string" || typeof payload.exp !== "number") throw new Error("Invalid token");
      socket.data.userId = payload.sub;
      socket.data.expiresAt = payload.exp * 1000;
      next();
    } catch {
      next(new Error("Your session has expired."));
    }
  });

  io.on("connection", (socket) => {
    socket.join(`user:${socket.data.userId}`);
    const expiryTimer = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, socket.data.expiresAt - Date.now()),
    );
    socket.on("disconnect", () => clearTimeout(expiryTimer));
    socket.on("workspace:join", (organizationId: unknown) => {
      void (async () => {
        if (typeof organizationId !== "string" || organizationId.length > 100) {
          socket.emit("workspace:error", { error: "Choose a valid workspace." });
          return;
        }
        const membership = await prisma.membership.findUnique({
          where: { organizationId_userId: { organizationId, userId: socket.data.userId } },
          select: { id: true },
        });
        if (!membership) {
          socket.emit("workspace:error", { error: "Workspace not found." });
          return;
        }
        for (const room of socket.rooms) {
          if (room.startsWith("organization:")) socket.leave(room);
        }
        socket.join(`organization:${organizationId}`);
      })().catch((error: unknown) => {
        logError("workspace_socket_join_failed", {
          socketId: socket.id,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        socket.emit("workspace:error", { error: "Could not join this workspace." });
      });
    });
  });

  return io;
}

export function notifyWorkspace(
  io: SocketServer,
  organizationId: string,
  type: string,
  projectId?: string,
): void {
  io.to(`organization:${organizationId}`).emit("workspace:changed", { type, projectId });
}

export async function removeUserFromWorkspaceSockets(
  io: SocketServer,
  organizationId: string,
  userId: string,
): Promise<void> {
  const room = `organization:${organizationId}`;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  for (const socket of sockets) {
    if (socket.rooms.has(room)) await socket.leave(room);
  }
}
