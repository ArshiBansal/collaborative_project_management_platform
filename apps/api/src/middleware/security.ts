import { createHash, randomBytes } from "node:crypto";
import type { MemberRole } from "@prisma/client";

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createRefreshToken(): string {
  return randomBytes(48).toString("base64url");
}

export async function rotateRefreshSession(
  claimCurrentSession: () => Promise<boolean>,
  createReplacementSession: () => Promise<unknown>,
): Promise<boolean> {
  if (!(await claimCurrentSession())) return false;
  await createReplacementSession();
  return true;
}

export function canRead(role: MemberRole): boolean {
  return role === "OWNER" || role === "ADMIN" || role === "MEMBER" || role === "VIEWER";
}

export function canWrite(role: MemberRole): boolean {
  return role === "OWNER" || role === "ADMIN" || role === "MEMBER";
}

export function canManageMembers(role: MemberRole): boolean {
  return role === "OWNER" || role === "ADMIN";
}
