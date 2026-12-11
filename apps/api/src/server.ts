import "dotenv/config";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import cors from "cors";
import { createServer } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import { Prisma, PrismaClient, type MemberRole } from "@prisma/client";
import multer from "multer";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import { Server as SocketServer } from "socket.io";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { canRead, canWrite, createRefreshToken, hashRefreshToken } from "./security.js";

const prisma = new PrismaClient();
const app = express();
const httpServer = createServer(app);
const apiPort = Number(process.env.API_PORT ?? 4000);
const accessSecret = process.env.JWT_ACCESS_SECRET;
const appOrigin = process.env.APP_ORIGIN ?? "http://localhost:3000";
const refreshCookie = "collab_refresh";
const accessTtlSeconds = 15 * 60;
const refreshTtlMs = 30 * 24 * 60 * 60 * 1000;
const uploadDirectory = new URL("../uploads/", import.meta.url);
const uploadPath = fileURLToPath(uploadDirectory);
const attachmentTypes = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const io = new SocketServer(httpServer, {
  cors: { origin: appOrigin, credentials: true },
});
let redisClients: Array<{ quit: () => Promise<unknown> }> = [];

if (!accessSecret || accessSecret.length < 32) {
  throw new Error("JWT_ACCESS_SECRET must be set to a random value of at least 32 characters.");
}

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; email: string };
      organizationId?: string;
      memberRole?: MemberRole;
    }
  }
}

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: appOrigin, credentials: true }));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
}));

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const asyncRoute = (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (typeof token !== "string") {
    next(new Error("Authentication required."));
    return;
  }
  try {
    const payload = jwt.verify(token, accessSecret!) as jwt.JwtPayload;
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
      console.error("Could not join workspace socket room", error);
      socket.emit("workspace:error", { error: "Could not join this workspace." });
    });
  });
});

function notifyWorkspace(organizationId: string, type: string, projectId?: string): void {
  io.to(`organization:${organizationId}`).emit("workspace:changed", { type, projectId });
}

async function removeUserFromWorkspaceSockets(organizationId: string, userId: string): Promise<void> {
  const room = `organization:${organizationId}`;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  for (const socket of sockets) {
    if (socket.rooms.has(room)) await socket.leave(room);
  }
}

function issueAccessToken(user: { id: string; email: string }): string {
  return jwt.sign({ sub: user.id, email: user.email }, accessSecret!, { expiresIn: accessTtlSeconds });
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(refreshCookie, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth",
    maxAge: refreshTtlMs,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(refreshCookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth",
  });
}

const requireAuth: express.RequestHandler = (req, _res, next) => {
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    next(new HttpError(401, "Sign in to continue."));
    return;
  }
  try {
    const payload = jwt.verify(authorization.slice(7), accessSecret!) as jwt.JwtPayload;
    if (typeof payload.sub !== "string" || typeof payload.email !== "string") throw new Error("Invalid token");
    req.auth = { userId: payload.sub, email: payload.email };
    next();
  } catch {
    next(new HttpError(401, "Your session has expired. Sign in again."));
  }
};

const requireOrganization: express.RequestHandler = (req, _res, next) => {
  void (async () => {
    const organizationId = req.header("x-organization-id");
    if (!organizationId) throw new HttpError(400, "Select a workspace first.");
    const member = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: req.auth!.userId } },
      select: { role: true },
    });
    if (!member || !canRead(member.role)) throw new HttpError(404, "Workspace not found.");
    req.organizationId = organizationId;
    req.memberRole = member.role;
  })().then(() => next()).catch(next);
};

function requireWrite(req: Request): void {
  if (!req.memberRole || !canWrite(req.memberRole)) throw new HttpError(403, "You do not have permission to change this workspace.");
}

function requireMemberManagement(req: Request): void {
  if (req.memberRole !== "OWNER" && req.memberRole !== "ADMIN") {
    throw new HttpError(403, "Only workspace owners and admins can manage members.");
  }
}

const requireWriteAccess: express.RequestHandler = (req, _res, next) => {
  try {
    requireWrite(req);
    next();
  } catch (error) {
    next(error);
  }
};

function recordActivity(input: {
  organizationId: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  projectId?: string;
  details?: Prisma.InputJsonValue;
}, client: Prisma.TransactionClient | PrismaClient = prisma) {
  return client.activity.create({ data: input });
}

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  organizationName: z.string().trim().min(2).max(80).optional(),
  invitationToken: z.string().min(20).max(200).optional(),
});
const loginSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1).max(128) });
const projectSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6366f1"),
});
const taskSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(5000).default(""),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  dueAt: z.string().datetime().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  columnId: z.string().optional(),
  labelIds: z.array(z.string().min(1)).max(10).refine((ids) => new Set(ids).size === ids.length, "Labels must be unique.").default([]),
});
const moveSchema = z.object({ columnId: z.string(), position: z.number().int().min(0) });
const memberSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).default("MEMBER"),
});
const invitationSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).default("MEMBER"),
});
const acceptInvitationSchema = z.object({ token: z.string().min(20).max(200) });
const teamSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#8b7ce8"),
});
const teamMemberSchema = z.object({ userId: z.string().min(1) });
const labelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#8b7ce8"),
});
const boardSchema = z.object({ name: z.string().trim().min(2).max(100) });
const columnSchema = z.object({ name: z.string().trim().min(1).max(60) });
const columnOrderSchema = z.object({
  columnIds: z.array(z.string().min(1)).min(1).max(20),
}).refine((value) => new Set(value.columnIds).size === value.columnIds.length, "Column IDs must be unique.");
const commentWriteSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  mentionIds: z.array(z.string().min(1)).max(50).default([]),
}).refine((value) => new Set(value.mentionIds).size === value.mentionIds.length, "Mentions must be unique.");
const taskQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assigneeId: z.string().optional(),
  labelId: z.string().optional(),
  due: z.enum(["overdue", "upcoming", "none"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!attachmentTypes.has(file.mimetype)) {
      callback(new HttpError(400, "Choose a JPG, PNG, WebP, or PDF file."));
      return;
    }
    callback(null, true);
  },
});

function validAttachmentSignature(type: string, buffer: Buffer): boolean {
  if (type === "image/jpeg") return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (type === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "image/webp") return buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  if (type === "application/pdf") return buffer.toString("ascii", 0, 5) === "%PDF-";
  return false;
}

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.post("/api/auth/register", asyncRoute(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const email = input.email.toLowerCase();
  const invitation = input.invitationToken
    ? await prisma.invitation.findUnique({ where: { tokenHash: hashRefreshToken(input.invitationToken) } })
    : null;
  if (input.invitationToken && (
    !invitation ||
    invitation.acceptedAt ||
    invitation.expiresAt <= new Date() ||
    invitation.email !== email
  )) {
    throw new HttpError(400, "That invitation is invalid, expired, or for another email address.");
  }
  if (!invitation && !input.organizationName) {
    throw new HttpError(400, "Enter a workspace name or use a valid invitation link.");
  }
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new HttpError(409, "An account with that email already exists.");
  const passwordHash = await bcrypt.hash(input.password, 12);
  const workspaceName = input.organizationName;
  const slugBase = workspaceName?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "workspace";
  const user = await prisma.$transaction(async (tx) => {
    const createdUser = await tx.user.create({ data: { name: input.name, email, passwordHash } });
    if (invitation) {
      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw new HttpError(400, "That invitation has already been used or expired.");
      const organization = await tx.organization.findUniqueOrThrow({ where: { id: invitation.organizationId } });
      await tx.membership.create({
        data: { organizationId: invitation.organizationId, userId: createdUser.id, role: invitation.role },
      });
      return { ...createdUser, organizations: [{ ...organization, role: invitation.role }] };
    }
    const organization = await tx.organization.create({
      data: { name: workspaceName!, slug: `${slugBase}-${createdUser.id.slice(-6)}` },
    });
    await tx.membership.create({
      data: { organizationId: organization.id, userId: createdUser.id, role: "OWNER" },
    });
    return { ...createdUser, organizations: [{ ...organization, role: "OWNER" as const }] };
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "That account or workspace conflicts with an existing record.");
    }
    throw error;
  });
  const token = createRefreshToken();
  await prisma.refreshSession.create({
    data: { userId: user.id, tokenHash: hashRefreshToken(token), expiresAt: new Date(Date.now() + refreshTtlMs) },
  });
  setRefreshCookie(res, token);
  res.status(201).json({
    accessToken: issueAccessToken(user),
    user: { id: user.id, name: user.name, email: user.email },
    organizations: user.organizations,
    invitationAccepted: Boolean(invitation),
  });
}));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({
    where: { email: input.email.toLowerCase() },
    include: { memberships: { include: { organization: true } } },
  });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new HttpError(401, "Email or password is incorrect.");
  }
  const token = createRefreshToken();
  await prisma.refreshSession.create({
    data: { userId: user.id, tokenHash: hashRefreshToken(token), expiresAt: new Date(Date.now() + refreshTtlMs) },
  });
  setRefreshCookie(res, token);
  res.json({
    accessToken: issueAccessToken(user),
    user: { id: user.id, name: user.name, email: user.email },
    organizations: user.memberships.map(({ organization, role }) => ({ ...organization, role })),
  });
}));

app.post("/api/auth/refresh", asyncRoute(async (req, res) => {
  const currentToken = req.cookies[refreshCookie];
  if (!currentToken) throw new HttpError(401, "Sign in to continue.");
  const tokenHash = hashRefreshToken(currentToken);
  const session = await prisma.refreshSession.findUnique({ where: { tokenHash }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    if (session && !session.revokedAt) {
      await prisma.refreshSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    }
    clearRefreshCookie(res);
    throw new HttpError(401, "Your session has expired. Sign in again.");
  }
  const nextToken = createRefreshToken();
  await prisma.$transaction([
    prisma.refreshSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } }),
    prisma.refreshSession.create({
      data: { userId: session.userId, tokenHash: hashRefreshToken(nextToken), expiresAt: new Date(Date.now() + refreshTtlMs) },
    }),
  ]);
  setRefreshCookie(res, nextToken);
  res.json({ accessToken: issueAccessToken(session.user) });
}));

app.post("/api/auth/logout", asyncRoute(async (req, res) => {
  const token = req.cookies[refreshCookie];
  if (token) {
    await prisma.refreshSession.updateMany({
      where: { tokenHash: hashRefreshToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  clearRefreshCookie(res);
  res.status(204).end();
}));

app.get("/api/auth/me", requireAuth, asyncRoute(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    select: {
      id: true, name: true, email: true,
      memberships: { include: { organization: true } },
    },
  });
  if (!user) throw new HttpError(401, "Account not found.");
  res.json({
    user: { id: user.id, name: user.name, email: user.email },
    organizations: user.memberships.map(({ organization, role }) => ({ ...organization, role })),
  });
}));

app.post("/api/auth/invitations/accept", requireAuth, asyncRoute(async (req, res) => {
  const { token } = acceptInvitationSchema.parse(req.body);
  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: hashRefreshToken(token) },
  });
  if (
    !invitation ||
    invitation.acceptedAt ||
    invitation.expiresAt <= new Date() ||
    invitation.email !== req.auth!.email
  ) {
    throw new HttpError(400, "That invitation is invalid, expired, or for another email address.");
  }
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.membership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: invitation.organizationId,
          userId: req.auth!.userId,
        },
      },
    });
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count !== 1) throw new HttpError(400, "That invitation has already been used or expired.");
    const membership = existing ?? await tx.membership.create({
      data: {
        organizationId: invitation.organizationId,
        userId: req.auth!.userId,
        role: invitation.role,
      },
    });
    const organization = await tx.organization.findUniqueOrThrow({
      where: { id: invitation.organizationId },
    });
    if (!existing) {
      await recordActivity({
        organizationId: invitation.organizationId,
        actorId: invitation.invitedById,
        action: "accepted an invitation",
        entityType: "membership",
        entityId: membership.id,
        details: { email: invitation.email },
      }, tx);
    }
    return { ...organization, role: membership.role };
  });
  notifyWorkspace(invitation.organizationId, "member.added");
  res.json({ organization: result });
}));

app.use("/api", requireAuth, requireOrganization);

app.get("/api/projects", asyncRoute(async (req, res) => {
  const projects = await prisma.project.findMany({
    where: { organizationId: req.organizationId },
    include: {
      boards: { orderBy: { createdAt: "asc" }, take: 1 },
      _count: { select: { tasks: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  res.json({ projects });
}));

app.patch("/api/projects/:projectId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = projectSchema.partial().parse(req.body);
  const project = await prisma.project.findFirst({
    where: { id: req.params.projectId, organizationId: req.organizationId },
    select: { id: true },
  });
  if (!project) throw new HttpError(404, "Project not found.");
  const updated = await prisma.project.update({ where: { id: project.id }, data: input });
  await recordActivity({
    organizationId: req.organizationId!,
    actorId: req.auth!.userId,
    action: "updated a project",
    entityType: "project",
    entityId: project.id,
    projectId: project.id,
    details: { name: updated.name },
  });
  notifyWorkspace(req.organizationId!, "project.updated", project.id);
  res.json({ project: updated });
}));

app.delete("/api/projects/:projectId", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const project = await prisma.project.findFirst({
    where: { id: req.params.projectId, organizationId: req.organizationId },
  });
  if (!project) throw new HttpError(404, "Project not found.");
  const files = await prisma.attachment.findMany({
    where: { organizationId: req.organizationId, task: { projectId: project.id } },
    select: { storageKey: true },
  });
  await prisma.$transaction(async (tx) => {
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "deleted a project",
      entityType: "project",
      entityId: project.id,
      projectId: project.id,
      details: { name: project.name },
    }, tx);
    await tx.project.delete({ where: { id: project.id } });
  });
  for (const file of files) {
    await unlink(join(uploadPath, file.storageKey)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") console.error("Could not remove deleted project attachment", error);
    });
  }
  notifyWorkspace(req.organizationId!, "project.deleted", project.id);
  res.status(204).end();
}));

app.patch("/api/projects/:projectId/board", asyncRoute(async (req, res) => {
  requireWrite(req);
  const { name } = boardSchema.parse(req.body);
  const board = await prisma.board.findFirst({
    where: { projectId: req.params.projectId, project: { organizationId: req.organizationId } },
    orderBy: { createdAt: "asc" },
  });
  if (!board) throw new HttpError(404, "Board not found.");
  const updated = await prisma.board.update({ where: { id: board.id }, data: { name } });
  notifyWorkspace(req.organizationId!, "board.updated", req.params.projectId);
  res.json({ board: updated });
}));

app.post("/api/projects/:projectId/columns", asyncRoute(async (req, res) => {
  requireWrite(req);
  const { name } = columnSchema.parse(req.body);
  const board = await prisma.board.findFirst({
    where: { projectId: req.params.projectId, project: { organizationId: req.organizationId } },
    orderBy: { createdAt: "asc" },
  });
  if (!board) throw new HttpError(404, "Board not found.");
  const position = await prisma.boardColumn.count({ where: { boardId: board.id } });
  if (position >= 20) throw new HttpError(400, "A board can have at most 20 columns.");
  const column = await prisma.boardColumn.create({ data: { boardId: board.id, name, position } });
  await recordActivity({
    organizationId: req.organizationId!,
    actorId: req.auth!.userId,
    action: "added a board column",
    entityType: "column",
    entityId: column.id,
    projectId: req.params.projectId,
    details: { name },
  });
  notifyWorkspace(req.organizationId!, "column.created", req.params.projectId);
  res.status(201).json({ column });
}));

app.patch("/api/columns/:columnId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const { name } = columnSchema.parse(req.body);
  const column = await prisma.boardColumn.findFirst({
    where: { id: req.params.columnId, board: { project: { organizationId: req.organizationId } } },
    include: { board: { select: { projectId: true } } },
  });
  if (!column) throw new HttpError(404, "Column not found.");
  const updated = await prisma.boardColumn.update({ where: { id: column.id }, data: { name } });
  notifyWorkspace(req.organizationId!, "column.updated", column.board.projectId);
  res.json({ column: updated });
}));

app.post("/api/projects/:projectId/columns/reorder", asyncRoute(async (req, res) => {
  requireWrite(req);
  const { columnIds } = columnOrderSchema.parse(req.body);
  const board = await prisma.board.findFirst({
    where: { projectId: req.params.projectId, project: { organizationId: req.organizationId } },
    include: { columns: { select: { id: true } } },
  });
  if (!board) throw new HttpError(404, "Board not found.");
  const actualIds = new Set(board.columns.map((column) => column.id));
  if (actualIds.size !== columnIds.length || columnIds.some((id) => !actualIds.has(id))) {
    throw new HttpError(400, "Reorder must include every column on this board exactly once.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.boardColumn.updateMany({ where: { boardId: board.id }, data: { position: { increment: 100 } } });
    for (const [position, id] of columnIds.entries()) {
      await tx.boardColumn.update({ where: { id }, data: { position } });
    }
  });
  notifyWorkspace(req.organizationId!, "column.reordered", req.params.projectId);
  res.status(204).end();
}));

app.delete("/api/columns/:columnId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const column = await prisma.boardColumn.findFirst({
    where: { id: req.params.columnId, board: { project: { organizationId: req.organizationId } } },
    include: { board: { select: { id: true, projectId: true, _count: { select: { columns: true } } } } },
  });
  if (!column) throw new HttpError(404, "Column not found.");
  if (column.board._count.columns <= 1) throw new HttpError(409, "A board must keep at least one column.");
  const taskCount = await prisma.task.count({ where: { columnId: column.id } });
  if (taskCount) throw new HttpError(409, "Move or delete this column's tasks before removing it.");
  await prisma.$transaction(async (tx) => {
    await tx.boardColumn.delete({ where: { id: column.id } });
    await tx.boardColumn.updateMany({ where: { boardId: column.boardId }, data: { position: { increment: 100 } } });
    const remaining = await tx.boardColumn.findMany({
      where: { boardId: column.boardId },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    for (const [position, remainingColumn] of remaining.entries()) {
      await tx.boardColumn.update({ where: { id: remainingColumn.id }, data: { position } });
    }
  });
  notifyWorkspace(req.organizationId!, "column.deleted", column.board.projectId);
  res.status(204).end();
}));

app.get("/api/members", asyncRoute(async (req, res) => {
  const members = await prisma.membership.findMany({
    where: { organizationId: req.organizationId },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { joinedAt: "asc" },
  });
  res.json({ members: members.map(({ id, role, joinedAt, user }) => ({ id, role, joinedAt, user })) });
}));

app.post("/api/members", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const input = memberSchema.parse(req.body);
  if (input.role === "ADMIN" && req.memberRole !== "OWNER") {
    throw new HttpError(403, "Only the workspace owner can grant admin access.");
  }
  const user = await prisma.user.findUnique({
    where: { email: input.email.toLowerCase() },
    select: { id: true, name: true, email: true },
  });
  if (!user) throw new HttpError(404, "That person needs to create an account before you can add them.");
  try {
    const member = await prisma.$transaction(async (tx) => {
      const created = await tx.membership.create({
        data: { organizationId: req.organizationId!, userId: user.id, role: input.role },
        select: { id: true, role: true, joinedAt: true },
      });
      await recordActivity({
        organizationId: req.organizationId!,
        actorId: req.auth!.userId,
        action: "added a member",
        entityType: "membership",
        entityId: created.id,
        details: { name: user.name, role: input.role },
      }, tx);
      return created;
    });
    res.status(201).json({ member: { ...member, user } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "That person is already a member of this workspace.");
    }
    throw error;
  }
  notifyWorkspace(req.organizationId!, "member.added");
}));

app.patch("/api/members/:membershipId/role", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const { role } = z.object({ role: z.enum(["ADMIN", "MEMBER", "VIEWER"]) }).parse(req.body);
  const target = await prisma.membership.findFirst({
    where: { id: req.params.membershipId, organizationId: req.organizationId },
  });
  if (!target || target.role === "OWNER") throw new HttpError(404, "Member not found.");
  if (role === "ADMIN" && req.memberRole !== "OWNER") {
    throw new HttpError(403, "Only the workspace owner can grant admin access.");
  }
  if (target.role === "ADMIN" && req.memberRole !== "OWNER") {
    throw new HttpError(403, "Only the workspace owner can change an admin's role.");
  }
  const member = await prisma.membership.update({
    where: { id: target.id },
    data: { role },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  await recordActivity({
    organizationId: req.organizationId!,
    actorId: req.auth!.userId,
    action: "changed a member's role",
    entityType: "membership",
    entityId: member.id,
    details: { name: member.user.name, role },
  });
  notifyWorkspace(req.organizationId!, "member.updated");
  res.json({ member });
}));

app.delete("/api/members/:membershipId", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const target = await prisma.membership.findFirst({
    where: { id: req.params.membershipId, organizationId: req.organizationId },
    include: { user: { select: { id: true, name: true } } },
  });
  if (!target || target.role === "OWNER") throw new HttpError(404, "Member not found.");
  if (target.role === "ADMIN" && req.memberRole !== "OWNER") {
    throw new HttpError(403, "Only the workspace owner can remove an admin.");
  }
  await prisma.$transaction(async (tx) => {
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "removed a member",
      entityType: "membership",
      entityId: target.id,
      details: { name: target.user.name },
    }, tx);
    await tx.teamMember.deleteMany({
      where: { organizationId: req.organizationId, userId: target.userId },
    });
    await tx.commentMention.deleteMany({
      where: { userId: target.userId, comment: { task: { organizationId: req.organizationId } } },
    });
    await tx.task.updateMany({
      where: { organizationId: req.organizationId, assigneeId: target.userId },
      data: { assigneeId: null },
    });
    await tx.membership.delete({ where: { id: target.id } });
  });
  await removeUserFromWorkspaceSockets(req.organizationId!, target.userId);
  notifyWorkspace(req.organizationId!, "member.removed");
  res.status(204).end();
}));

app.get("/api/invitations", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const invitations = await prisma.invitation.findMany({
    where: { organizationId: req.organizationId, acceptedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ invitations });
}));

app.post("/api/invitations", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const input = invitationSchema.parse(req.body);
  if (input.role === "ADMIN" && req.memberRole !== "OWNER") {
    throw new HttpError(403, "Only the workspace owner can invite an admin.");
  }
  const email = input.email.toLowerCase();
  const member = await prisma.membership.findFirst({
    where: { organizationId: req.organizationId, user: { email } },
    select: { id: true },
  });
  if (member) throw new HttpError(409, "That person is already a workspace member.");
  const token = createRefreshToken();
  const invitation = await prisma.$transaction(async (tx) => {
    await tx.invitation.deleteMany({
      where: { organizationId: req.organizationId, email, acceptedAt: null },
    });
    const created = await tx.invitation.create({
      data: {
        organizationId: req.organizationId!,
        email,
        role: input.role,
        tokenHash: hashRefreshToken(token),
        invitedById: req.auth!.userId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "invited",
      entityType: "invitation",
      entityId: created.id,
      details: { email, role: input.role },
    }, tx);
    return created;
  });
  notifyWorkspace(req.organizationId!, "invitation.created");
  res.status(201).json({
    invitation: { id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt },
    inviteUrl: new URL(`/?invite=${encodeURIComponent(token)}`, appOrigin).toString(),
  });
}));

app.delete("/api/invitations/:invitationId", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const invitation = await prisma.invitation.findFirst({
    where: { id: req.params.invitationId, organizationId: req.organizationId, acceptedAt: null },
    select: { id: true, email: true },
  });
  if (!invitation) throw new HttpError(404, "Invitation not found.");
  await prisma.invitation.delete({ where: { id: invitation.id } });
  await recordActivity({
    organizationId: req.organizationId!,
    actorId: req.auth!.userId,
    action: "revoked an invitation for",
    entityType: "invitation",
    entityId: invitation.id,
    details: { email: invitation.email },
  });
  notifyWorkspace(req.organizationId!, "invitation.revoked");
  res.status(204).end();
}));

app.get("/api/teams", asyncRoute(async (req, res) => {
  const teams = await prisma.team.findMany({
    where: { organizationId: req.organizationId },
    include: {
      members: { include: { user: { select: { id: true, name: true, email: true } } } },
      _count: { select: { members: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  res.json({ teams });
}));

app.post("/api/teams", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = teamSchema.parse(req.body);
  const team = await prisma.team.create({ data: { ...input, organizationId: req.organizationId! } });
  await recordActivity({
    organizationId: req.organizationId!,
    actorId: req.auth!.userId,
    action: "created a team",
    entityType: "team",
    entityId: team.id,
    details: { name: team.name },
  });
  notifyWorkspace(req.organizationId!, "team.created");
  res.status(201).json({ team });
}));

app.patch("/api/teams/:teamId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = teamSchema.partial().parse(req.body);
  const team = await prisma.team.findFirst({ where: { id: req.params.teamId, organizationId: req.organizationId } });
  if (!team) throw new HttpError(404, "Team not found.");
  const updated = await prisma.team.update({ where: { id: team.id }, data: input });
  await recordActivity({
    organizationId: req.organizationId!,
    actorId: req.auth!.userId,
    action: "updated a team",
    entityType: "team",
    entityId: team.id,
    details: { name: updated.name },
  });
  notifyWorkspace(req.organizationId!, "team.updated");
  res.json({ team: updated });
}));

app.delete("/api/teams/:teamId", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const team = await prisma.team.findFirst({ where: { id: req.params.teamId, organizationId: req.organizationId } });
  if (!team) throw new HttpError(404, "Team not found.");
  await prisma.$transaction(async (tx) => {
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "deleted a team",
      entityType: "team",
      entityId: team.id,
      details: { name: team.name },
    }, tx);
    await tx.team.delete({ where: { id: team.id } });
  });
  notifyWorkspace(req.organizationId!, "team.deleted");
  res.status(204).end();
}));

app.post("/api/teams/:teamId/members", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const { userId } = teamMemberSchema.parse(req.body);
  const team = await prisma.team.findFirst({ where: { id: req.params.teamId, organizationId: req.organizationId } });
  if (!team) throw new HttpError(404, "Team not found.");
  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId: req.organizationId!, userId } },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  if (!membership) throw new HttpError(400, "Team members must first belong to this workspace.");
  try {
    const teamMember = await prisma.teamMember.create({
      data: { organizationId: req.organizationId!, teamId: team.id, userId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    notifyWorkspace(req.organizationId!, "team.member.added");
    res.status(201).json({ teamMember });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "That person is already on this team.");
    }
    throw error;
  }
}));

app.delete("/api/teams/:teamId/members/:userId", asyncRoute(async (req, res) => {
  requireMemberManagement(req);
  const team = await prisma.team.findFirst({ where: { id: req.params.teamId, organizationId: req.organizationId } });
  if (!team) throw new HttpError(404, "Team not found.");
  const removed = await prisma.teamMember.deleteMany({
    where: { organizationId: req.organizationId, teamId: team.id, userId: req.params.userId },
  });
  if (!removed.count) throw new HttpError(404, "Team member not found.");
  notifyWorkspace(req.organizationId!, "team.member.removed");
  res.status(204).end();
}));

app.get("/api/labels", asyncRoute(async (req, res) => {
  const labels = await prisma.label.findMany({
    where: { organizationId: req.organizationId },
    orderBy: { name: "asc" },
  });
  res.json({ labels });
}));

app.post("/api/labels", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = labelSchema.parse(req.body);
  const label = await prisma.label.create({ data: { ...input, organizationId: req.organizationId! } });
  notifyWorkspace(req.organizationId!, "label.created");
  res.status(201).json({ label });
}));

app.patch("/api/labels/:labelId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = labelSchema.partial().parse(req.body);
  const label = await prisma.label.findFirst({ where: { id: req.params.labelId, organizationId: req.organizationId } });
  if (!label) throw new HttpError(404, "Label not found.");
  const updated = await prisma.label.update({ where: { id: label.id }, data: input });
  notifyWorkspace(req.organizationId!, "label.updated");
  res.json({ label: updated });
}));

app.delete("/api/labels/:labelId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const label = await prisma.label.findFirst({ where: { id: req.params.labelId, organizationId: req.organizationId } });
  if (!label) throw new HttpError(404, "Label not found.");
  await prisma.label.delete({ where: { id: label.id } });
  notifyWorkspace(req.organizationId!, "label.deleted");
  res.status(204).end();
}));

app.post("/api/projects", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = projectSchema.parse(req.body);
  const project = await prisma.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: { ...input, organizationId: req.organizationId! },
    });
    await tx.board.create({
      data: {
        projectId: created.id,
        columns: { create: ["Backlog", "In progress", "In review", "Done"].map((name, position) => ({ name, position })) },
      },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "created",
      entityType: "project",
      entityId: created.id,
      projectId: created.id,
      details: { name: created.name },
    }, tx);
    return created;
  });
  notifyWorkspace(req.organizationId!, "project.created", project.id);
  res.status(201).json({ project });
}));

app.get("/api/projects/:projectId/board", asyncRoute(async (req, res) => {
  const project = await prisma.project.findFirst({
    where: { id: req.params.projectId, organizationId: req.organizationId },
    include: {
      boards: {
        orderBy: { createdAt: "asc" }, take: 1,
        include: {
          columns: {
            orderBy: { position: "asc" },
            include: {
              tasks: {
                where: { organizationId: req.organizationId, projectId: req.params.projectId },
                orderBy: [{ position: "asc" }, { createdAt: "asc" }],
                include: {
                  assignee: { select: { id: true, name: true, email: true } },
                  _count: { select: { comments: true } },
                  labels: { include: { label: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!project) throw new HttpError(404, "Project not found.");
  res.json({ project, board: project.boards[0] ?? null });
}));

function taskWhereFromQuery(
  input: z.infer<typeof taskQuerySchema>,
  organizationId: string,
  projectId: string,
): Prisma.TaskWhereInput {
  const now = new Date();
  const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    organizationId,
    projectId,
    ...(input.priority ? { priority: input.priority } : {}),
    ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
    ...(input.labelId ? { labels: { some: { labelId: input.labelId } } } : {}),
    ...(input.q ? {
      OR: [
        { title: { contains: input.q, mode: "insensitive" } },
        { description: { contains: input.q, mode: "insensitive" } },
      ],
    } : {}),
    ...(input.due === "none" ? { dueAt: null } : {}),
    ...(input.due === "overdue" ? { dueAt: { lt: now } } : {}),
    ...(input.due === "upcoming" ? { dueAt: { gte: now, lte: weekFromNow } } : {}),
  };
}

app.get("/api/projects/:projectId/tasks", asyncRoute(async (req, res) => {
  const input = taskQuerySchema.parse(req.query);
  const project = await prisma.project.findFirst({
    where: { id: req.params.projectId, organizationId: req.organizationId },
    select: { id: true },
  });
  if (!project) throw new HttpError(404, "Project not found.");
  if (input.cursor) {
    const cursorTask = await prisma.task.findFirst({
      where: { id: input.cursor, projectId: project.id, organizationId: req.organizationId },
      select: { id: true },
    });
    if (!cursorTask) throw new HttpError(400, "The task list cursor is invalid.");
  }
  const where = taskWhereFromQuery(input, req.organizationId!, project.id);
  const results = await prisma.task.findMany({
    where,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    take: input.limit + 1,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      column: { select: { id: true, name: true } },
      assignee: { select: { id: true, name: true, email: true } },
      labels: { include: { label: true } },
      _count: { select: { comments: true } },
    },
  });
  const hasMore = results.length > input.limit;
  const tasks = hasMore ? results.slice(0, input.limit) : results;
  res.json({
    tasks,
    nextCursor: hasMore ? tasks[tasks.length - 1]?.id ?? null : null,
    pageSize: input.limit,
  });
}));

app.post("/api/projects/:projectId/tasks", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = taskSchema.parse(req.body);
  const { labelIds, columnId, ...taskInput } = input;
  if (labelIds.length) {
    const labelCount = await prisma.label.count({
      where: { organizationId: req.organizationId, id: { in: labelIds } },
    });
    if (labelCount !== labelIds.length) throw new HttpError(400, "Every task label must belong to this workspace.");
  }
  const project = await prisma.project.findFirst({
    where: { id: req.params.projectId, organizationId: req.organizationId },
    include: { boards: { take: 1, include: { columns: { orderBy: { position: "asc" } } } } },
  });
  const columns = project?.boards[0]?.columns ?? [];
  const column = columnId ? columns.find((item) => item.id === columnId) : columns[0];
  if (!project || !column) throw new HttpError(404, "Project board not found.");
  if (input.assigneeId) {
    const assignee = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId: req.organizationId!, userId: input.assigneeId } },
      select: { userId: true },
    });
    if (!assignee) throw new HttpError(400, "Assignee must belong to this workspace.");
  }
  const task = await prisma.$transaction(async (tx) => {
    const created = await tx.task.create({
      data: {
        ...taskInput,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        organizationId: req.organizationId!,
        projectId: project.id,
        columnId: column.id,
        createdById: req.auth!.userId,
        position: await tx.task.count({ where: { columnId: column.id } }),
        labels: {
          create: labelIds.map((labelId) => ({ label: { connect: { id: labelId } } })),
        },
      },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "created",
      entityType: "task",
      entityId: created.id,
      projectId: project.id,
      details: { title: created.title },
    }, tx);
    return created;
  });
  notifyWorkspace(req.organizationId!, "task.created", project.id);
  res.status(201).json({ task });
}));

app.patch("/api/tasks/:taskId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = taskSchema.omit({ columnId: true }).partial().parse(req.body);
  const { labelIds, ...taskInput } = input;
  const task = await prisma.task.findFirst({
    where: { id: req.params.taskId, organizationId: req.organizationId },
  });
  if (!task) throw new HttpError(404, "Task not found.");
  if (input.assigneeId) {
    const assignee = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId: req.organizationId!, userId: input.assigneeId } },
      select: { userId: true },
    });
    if (!assignee) throw new HttpError(400, "Assignee must belong to this workspace.");
  }
  if (labelIds) {
    const labelCount = await prisma.label.count({
      where: { organizationId: req.organizationId, id: { in: labelIds } },
    });
    if (labelCount !== labelIds.length) throw new HttpError(400, "Every task label must belong to this workspace.");
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (labelIds !== undefined) {
      await tx.taskLabel.deleteMany({ where: { taskId: task.id } });
      if (labelIds.length) {
        await tx.taskLabel.createMany({ data: labelIds.map((labelId) => ({ taskId: task.id, labelId })) });
      }
    }
    const result = await tx.task.update({
      where: { id: task.id },
      data: {
        ...taskInput,
        dueAt: input.dueAt === undefined ? undefined : input.dueAt ? new Date(input.dueAt) : null,
      },
      include: {
        assignee: { select: { id: true, name: true, email: true } },
        labels: { include: { label: true } },
        _count: { select: { comments: true } },
      },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "updated",
      entityType: "task",
      entityId: task.id,
      projectId: task.projectId,
      details: { title: result.title },
    }, tx);
    return result;
  });
  notifyWorkspace(req.organizationId!, "task.updated", task.projectId);
  res.json({ task: updated });
}));

app.post("/api/tasks/:taskId/move", asyncRoute(async (req, res) => {
  requireWrite(req);
  const input = moveSchema.parse(req.body);
  const task = await prisma.task.findFirst({ where: { id: req.params.taskId, organizationId: req.organizationId } });
  if (!task) throw new HttpError(404, "Task not found.");
  const targetColumn = await prisma.boardColumn.findFirst({
    where: { id: input.columnId, board: { projectId: task.projectId, project: { organizationId: req.organizationId } } },
    select: { id: true, boardId: true },
  });
  if (!targetColumn) throw new HttpError(400, "Choose a column on this task's board.");
  const destinationCount = await prisma.task.count({ where: { columnId: targetColumn.id } });
  const lastPosition = destinationCount - (targetColumn.id === task.columnId ? 1 : 0);
  if (input.position > lastPosition) {
    throw new HttpError(400, "Choose a position within the destination column.");
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (targetColumn.id === task.columnId) {
      if (input.position < task.position) {
        await tx.task.updateMany({
          where: { columnId: task.columnId, position: { gte: input.position, lt: task.position } },
          data: { position: { increment: 1 } },
        });
      } else if (input.position > task.position) {
        await tx.task.updateMany({
          where: { columnId: task.columnId, position: { gt: task.position, lte: input.position } },
          data: { position: { decrement: 1 } },
        });
      }
    } else {
      await tx.task.updateMany({
        where: { columnId: task.columnId, position: { gt: task.position } },
        data: { position: { decrement: 1 } },
      });
      await tx.task.updateMany({
        where: { columnId: input.columnId, position: { gte: input.position } },
        data: { position: { increment: 1 } },
      });
    }
    const moved = await tx.task.update({
      where: { id: task.id },
      data: { columnId: input.columnId, position: input.position },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "moved",
      entityType: "task",
      entityId: task.id,
      projectId: task.projectId,
      details: { fromColumnId: task.columnId, toColumnId: input.columnId },
    }, tx);
    return moved;
  });
  notifyWorkspace(req.organizationId!, "task.moved", task.projectId);
  res.json({ task: updated });
}));

app.delete("/api/tasks/:taskId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const task = await prisma.task.findFirst({
    where: { id: req.params.taskId, organizationId: req.organizationId },
    include: { attachments: { select: { storageKey: true } } },
  });
  if (!task) throw new HttpError(404, "Task not found.");
  await prisma.$transaction(async (tx) => {
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "deleted",
      entityType: "task",
      entityId: task.id,
      projectId: task.projectId,
      details: { title: task.title },
    }, tx);
    await tx.task.delete({ where: { id: task.id } });
  });
  for (const attachment of task.attachments) {
    await unlink(join(uploadPath, attachment.storageKey)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") console.error("Could not remove deleted task attachment", error);
    });
  }
  notifyWorkspace(req.organizationId!, "task.deleted", task.projectId);
  res.status(204).end();
}));

app.get("/api/tasks/:taskId/comments", asyncRoute(async (req, res) => {
  const task = await prisma.task.findFirst({
    where: { id: req.params.taskId, organizationId: req.organizationId },
    select: { id: true },
  });
  if (!task) throw new HttpError(404, "Task not found.");
  const comments = await prisma.comment.findMany({
    where: { taskId: task.id },
    include: {
      author: { select: { id: true, name: true } },
      mentions: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  res.json({ comments });
}));

app.get("/api/tasks/:taskId/attachments", asyncRoute(async (req, res) => {
  const task = await prisma.task.findFirst({
    where: { id: req.params.taskId, organizationId: req.organizationId },
    select: { id: true },
  });
  if (!task) throw new HttpError(404, "Task not found.");
  const attachments = await prisma.attachment.findMany({
    where: { organizationId: req.organizationId, taskId: task.id },
    select: { id: true, name: true, contentType: true, size: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ attachments });
}));

app.post("/api/tasks/:taskId/attachments", requireWriteAccess, upload.single("file"), asyncRoute(async (req, res) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a file to attach.");
  if (!validAttachmentSignature(file.mimetype, file.buffer)) {
    throw new HttpError(400, "The file contents do not match a supported file type.");
  }
  const task = await prisma.task.findFirst({
    where: { id: req.params.taskId, organizationId: req.organizationId },
    select: { id: true, projectId: true },
  });
  if (!task) throw new HttpError(404, "Task not found.");
  const storageKey = randomUUID();
  const safeName = basename(file.originalname).replace(/[^\w .()-]/g, "_").slice(0, 180) || `attachment${extname(file.originalname)}`;
  await mkdir(uploadPath, { recursive: true });
  await writeFile(join(uploadPath, storageKey), file.buffer, { flag: "wx" });
  try {
    const attachment = await prisma.$transaction(async (tx) => {
      const created = await tx.attachment.create({
        data: {
          organizationId: req.organizationId!,
          taskId: task.id,
          uploadedById: req.auth!.userId,
          name: safeName,
          storageKey,
          contentType: file.mimetype,
          size: file.size,
        },
        select: { id: true, name: true, contentType: true, size: true, createdAt: true },
      });
      await recordActivity({
        organizationId: req.organizationId!,
        actorId: req.auth!.userId,
        action: "attached a file to",
        entityType: "task",
        entityId: task.id,
        projectId: task.projectId,
        details: { name: safeName },
      }, tx);
      return created;
    });
    notifyWorkspace(req.organizationId!, "attachment.created", task.projectId);
    res.status(201).json({ attachment });
  } catch (error) {
    await unlink(join(uploadPath, storageKey)).catch(() => undefined);
    throw error;
  }
}));

app.get("/api/tasks/:taskId/attachments/:attachmentId", asyncRoute(async (req, res) => {
  const attachment = await prisma.attachment.findFirst({
    where: {
      id: req.params.attachmentId,
      taskId: req.params.taskId,
      organizationId: req.organizationId,
    },
  });
  if (!attachment) throw new HttpError(404, "Attachment not found.");
  const data = await readFile(join(uploadPath, attachment.storageKey));
  res.setHeader("Content-Type", attachment.contentType);
  res.setHeader("Content-Length", attachment.size);
  res.setHeader("Content-Disposition", `attachment; filename="${attachment.name.replace(/["\\]/g, "_")}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(data);
}));

app.post("/api/tasks/:taskId/comments", asyncRoute(async (req, res) => {
  requireWrite(req);
  const { body, mentionIds } = commentWriteSchema.parse(req.body);
  const task = await prisma.task.findFirst({
    where: { id: req.params.taskId, organizationId: req.organizationId },
    select: { id: true, projectId: true },
  });
  if (!task) throw new HttpError(404, "Task not found.");
  if (mentionIds.length) {
    const memberCount = await prisma.membership.count({
      where: { organizationId: req.organizationId, userId: { in: mentionIds } },
    });
    if (memberCount !== mentionIds.length) throw new HttpError(400, "Every mention must be a workspace member.");
  }
  const comment = await prisma.$transaction(async (tx) => {
    const created = await tx.comment.create({
      data: {
        taskId: task.id,
        authorId: req.auth!.userId,
        body,
        mentions: { create: mentionIds.map((userId) => ({ userId })) },
      },
      include: {
        author: { select: { id: true, name: true } },
        mentions: { include: { user: { select: { id: true, name: true } } } },
      },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "commented on",
      entityType: "task",
      entityId: task.id,
      projectId: task.projectId,
      details: { taskId: task.id },
    }, tx);
    return created;
  });
  notifyWorkspace(req.organizationId!, "comment.created", task.projectId);
  res.status(201).json({ comment });
}));

app.patch("/api/comments/:commentId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const { body, mentionIds } = commentWriteSchema.parse(req.body);
  const comment = await prisma.comment.findFirst({
    where: { id: req.params.commentId, task: { organizationId: req.organizationId } },
    include: { task: { select: { projectId: true } } },
  });
  if (!comment) throw new HttpError(404, "Comment not found.");
  if (comment.authorId !== req.auth!.userId && req.memberRole !== "OWNER" && req.memberRole !== "ADMIN") {
    throw new HttpError(403, "Only the comment author or a workspace admin can edit this comment.");
  }
  if (mentionIds.length) {
    const memberCount = await prisma.membership.count({
      where: { organizationId: req.organizationId, userId: { in: mentionIds } },
    });
    if (memberCount !== mentionIds.length) throw new HttpError(400, "Every mention must be a workspace member.");
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.commentMention.deleteMany({ where: { commentId: comment.id } });
    if (mentionIds.length) {
      await tx.commentMention.createMany({
        data: mentionIds.map((userId) => ({ commentId: comment.id, userId })),
      });
    }
    const result = await tx.comment.update({
      where: { id: comment.id },
      data: { body },
      include: {
        author: { select: { id: true, name: true } },
        mentions: { include: { user: { select: { id: true, name: true } } } },
      },
    });
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "updated a comment",
      entityType: "comment",
      entityId: comment.id,
      projectId: comment.task.projectId,
      details: { taskId: comment.taskId },
    }, tx);
    return result;
  });
  notifyWorkspace(req.organizationId!, "comment.updated", comment.task.projectId);
  res.json({ comment: updated });
}));

app.delete("/api/comments/:commentId", asyncRoute(async (req, res) => {
  requireWrite(req);
  const comment = await prisma.comment.findFirst({
    where: { id: req.params.commentId, task: { organizationId: req.organizationId } },
    include: { task: { select: { projectId: true } } },
  });
  if (!comment) throw new HttpError(404, "Comment not found.");
  if (comment.authorId !== req.auth!.userId && req.memberRole !== "OWNER" && req.memberRole !== "ADMIN") {
    throw new HttpError(403, "Only the comment author or a workspace admin can delete this comment.");
  }
  await prisma.$transaction(async (tx) => {
    await recordActivity({
      organizationId: req.organizationId!,
      actorId: req.auth!.userId,
      action: "deleted a comment",
      entityType: "comment",
      entityId: comment.id,
      projectId: comment.task.projectId,
      details: { taskId: comment.taskId },
    }, tx);
    await tx.comment.delete({ where: { id: comment.id } });
  });
  notifyWorkspace(req.organizationId!, "comment.deleted", comment.task.projectId);
  res.status(204).end();
}));

app.get("/api/activity", asyncRoute(async (req, res) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  const activities = await prisma.activity.findMany({
    where: {
      organizationId: req.organizationId,
      ...(projectId ? { projectId } : {}),
    },
    include: { organization: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  res.json({ activities });
}));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Files must be 5 MB or smaller." : "Choose one supported file." });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: "Please check the information you entered.", issues: err.flatten().fieldErrors });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({ error: "That value is already in use." });
    return;
  }
  console.error("Unhandled API error", err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function startServer() {
  if (process.env.REDIS_URL) {
    const publisher = createClient({ url: process.env.REDIS_URL });
    const subscriber = publisher.duplicate();
    publisher.on("error", (error) => console.error("Redis publisher error", error));
    subscriber.on("error", (error) => console.error("Redis subscriber error", error));
    await Promise.all([publisher.connect(), subscriber.connect()]);
    io.adapter(createAdapter(publisher, subscriber));
    redisClients = [publisher, subscriber];
  }
  httpServer.listen(apiPort, () => {
    console.log(`Project API listening on http://localhost:${apiPort}`);
  });
}

void startServer().catch(async (error: unknown) => {
  console.error("Could not start the project API", error);
  await Promise.all(redisClients.map((client) => client.quit()));
  await prisma.$disconnect();
  process.exitCode = 1;
});

async function shutdown() {
  io.close();
  await Promise.all(redisClients.map((client) => client.quit()));
  await prisma.$disconnect();
}

process.on("SIGTERM", () => { void shutdown(); });
process.on("SIGINT", () => { void shutdown(); });
