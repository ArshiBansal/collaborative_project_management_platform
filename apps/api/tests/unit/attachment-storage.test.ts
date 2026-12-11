import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readAttachmentFile } from "../../src/modules/tasks/attachment-storage.js";

test("missing attachment files are reported as not found", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attachment-storage-"));
  try {
    assert.equal(await readAttachmentFile(join(directory, "missing.pdf")), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("existing attachment files are read normally", async () => {
  const directory = await mkdtemp(join(tmpdir(), "attachment-storage-"));
  try {
    const path = join(directory, "attachment.pdf");
    await writeFile(path, "attachment data");
    assert.equal((await readAttachmentFile(path))?.toString(), "attachment data");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
