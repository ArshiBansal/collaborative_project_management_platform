import assert from "node:assert/strict";
import test from "node:test";
import { taskWriteSchema } from "@project/contracts";
import { registerSchema } from "../../src/modules/auth/schemas.js";
import { projectSchema } from "../../src/modules/projects/schemas.js";
import { taskQuerySchema } from "../../src/modules/tasks/schemas.js";

test("developer registration requires a first project unless joining by invitation", () => {
  const credentials = { name: "Jordan Lee", email: "jordan@example.com", password: "a-secure-password" };

  assert.deepEqual(registerSchema.parse({ ...credentials, projectName: "Developer portfolio" }), {
    ...credentials,
    projectName: "Developer portfolio",
    projectDescription: "",
  });
  assert.equal(registerSchema.safeParse(credentials).success, false);
  assert.equal(registerSchema.safeParse({ ...credentials, invitationToken: "a".repeat(20) }).success, true);
});

test("task contract applies its shared defaults", () => {
  assert.deepEqual(taskWriteSchema.parse({ title: "Plan kickoff" }), {
    title: "Plan kickoff",
    description: "",
    type: "FEATURE",
    priority: "MEDIUM",
    acceptanceCriteria: "",
    labelIds: [],
  });
});

test("software tasks support PR links and reject unsafe URL schemes", () => {
  assert.equal(taskWriteSchema.safeParse({
    title: "Review API change",
    type: "BUG",
    pullRequestUrl: "https://github.com/example/repo/pull/42",
  }).success, true);
  assert.equal(taskWriteSchema.safeParse({
    title: "Review API change",
    pullRequestUrl: "javascript:alert(1)",
  }).success, false);
  assert.equal(taskQuerySchema.safeParse({ type: "BUG" }).success, true);
  assert.equal(taskQuerySchema.safeParse({ type: "INCIDENT" }).success, false);
});

test("projects validate repository metadata and unique technology tags", () => {
  assert.deepEqual(projectSchema.parse({
    name: "Platform API",
    repositoryUrl: "https://github.com/example/platform-api",
    techStack: ["TypeScript", "PostgreSQL"],
  }), {
    name: "Platform API",
    description: "",
    color: "#6366f1",
    repositoryUrl: "https://github.com/example/platform-api",
    techStack: ["TypeScript", "PostgreSQL"],
  });
  assert.equal(projectSchema.safeParse({
    name: "Platform API",
    repositoryUrl: "javascript:alert(1)",
  }).success, false);
  assert.equal(projectSchema.safeParse({
    name: "Platform API",
    techStack: ["TypeScript", "typescript"],
  }).success, false);
});

test("task contract rejects duplicate labels", () => {
  assert.equal(
    taskWriteSchema.safeParse({ title: "Plan kickoff", labelIds: ["label-1", "label-1"] }).success,
    false,
  );
});
