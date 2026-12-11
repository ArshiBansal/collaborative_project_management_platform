import assert from "node:assert/strict";
import test from "node:test";
import {
  canManageMembers,
  canRead,
  canWrite,
  createRefreshToken,
  hashRefreshToken,
  rotateRefreshSession,
} from "../../src/middleware/security.js";

test("viewer can read but cannot change a workspace", () => {
  assert.equal(canRead("VIEWER"), true);
  assert.equal(canWrite("VIEWER"), false);
  assert.equal(canManageMembers("VIEWER"), false);
});

test("member can work on projects but cannot manage membership", () => {
  assert.equal(canWrite("MEMBER"), true);
  assert.equal(canManageMembers("MEMBER"), false);
});

test("workspace admins and owners can manage members", () => {
  assert.equal(canManageMembers("ADMIN"), true);
  assert.equal(canManageMembers("OWNER"), true);
});

test("refresh tokens are random and only stored as deterministic hashes", () => {
  const first = createRefreshToken();
  const second = createRefreshToken();
  assert.notEqual(first, second);
  assert.notEqual(hashRefreshToken(first), first);
  assert.equal(hashRefreshToken(first), hashRefreshToken(first));
});

test("concurrent refreshes only create one replacement session", async () => {
  let claimed = false;
  let createdSessions = 0;
  const claimCurrentSession = async () => {
    if (claimed) return false;
    claimed = true;
    return true;
  };
  const createReplacementSession = async () => {
    createdSessions += 1;
  };

  const results = await Promise.all([
    rotateRefreshSession(claimCurrentSession, createReplacementSession),
    rotateRefreshSession(claimCurrentSession, createReplacementSession),
  ]);

  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(createdSessions, 1);
});
