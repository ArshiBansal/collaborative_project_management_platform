import assert from "node:assert/strict";
import test from "node:test";
import { isMalformedJsonError } from "../../src/middleware/request-errors.js";

test("malformed JSON parser errors are recognized", () => {
  const error = Object.assign(new SyntaxError("Unexpected token"), {
    status: 400,
    type: "entity.parse.failed",
  });

  assert.equal(isMalformedJsonError(error), true);
});

test("unrelated syntax errors are not treated as malformed request bodies", () => {
  assert.equal(isMalformedJsonError(new SyntaxError("Application syntax error")), false);
  assert.equal(isMalformedJsonError(new Error("Request failed")), false);
});
