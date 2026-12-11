import assert from "node:assert/strict";
import test from "node:test";
import { taskWriteSchema } from "@project/contracts";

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
