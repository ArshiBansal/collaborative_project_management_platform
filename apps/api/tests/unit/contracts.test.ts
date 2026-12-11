import assert from "node:assert/strict";
import test from "node:test";
import { taskWriteSchema } from "@project/contracts";
import { registerSchema } from "../../src/modules/auth/schemas.js";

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
    priority: "MEDIUM",
    labelIds: [],
  });
});

test("task contract rejects duplicate labels", () => {
  assert.equal(
    taskWriteSchema.safeParse({ title: "Plan kickoff", labelIds: ["label-1", "label-1"] }).success,
    false,
  );
});
