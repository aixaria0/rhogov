// Hosted CI fixture only. No node, real browser storage, or remote archive.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { MAX_CHARTER_ARCHIVE_BYTES, readSelectedCharterArchive } from "../src/ui/charter-archive-input";

const text = '{"schema":"success-charter/2","test":true,"version":2}';
const locator = "urn:sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
const forbidden = () => assert.fail("must not use browser storage for the supplied archive");

test("a fresh origin can check the exact canonical archive by paste or file", async () => {
  assert.deepEqual(await readSelectedCharterArchive(locator, { kind: "paste", text }, forbidden), JSON.parse(text));
  const bytes = new TextEncoder().encode(text);
  const file = { size: bytes.byteLength, arrayBuffer: async () => bytes.buffer };
  assert.deepEqual(await readSelectedCharterArchive(locator, { kind: "file", file }, forbidden), JSON.parse(text));
});

test("locator mismatches and noncanonical pasted JSON cannot fall back", async () => {
  for (const altered of [text + "\n", '{"schema":"success-charter/2","test":false}', '{"schema":"success-charter/2","test":true,"test":true}', "{"]) {
    await assert.rejects(readSelectedCharterArchive(locator, { kind: "paste", text: altered }, forbidden), /not the canonical signed archive/);
  }
  const nullLocator = "urn:sha256:" + createHash("sha256").update("null", "utf8").digest("hex");
  await assert.rejects(readSelectedCharterArchive(nullLocator, { kind: "paste", text: "null" }, forbidden), /not the canonical signed archive/);
  await assert.rejects(readSelectedCharterArchive("https://fixture.invalid/archive", { kind: "paste", text }, forbidden), /fingerprint/);
});

test("the explicit file input rejects invalid UTF-8, a BOM and oversized files", async () => {
  const bad = Uint8Array.of(255);
  await assert.rejects(readSelectedCharterArchive(locator, { kind: "file", file: {
    size: 1, arrayBuffer: async () => bad.buffer,
  } }, forbidden), /UTF-8/);
  const bom = new TextEncoder().encode("\ufeff" + text);
  await assert.rejects(readSelectedCharterArchive(locator, { kind: "file", file: {
    size: bom.byteLength, arrayBuffer: async () => bom.buffer,
  } }, forbidden), /not the canonical signed archive/);
  await assert.rejects(readSelectedCharterArchive(locator, { kind: "file", file: {
    size: MAX_CHARTER_ARCHIVE_BYTES + 1, arrayBuffer: async () => assert.fail("must reject before reading"),
  } }, forbidden), /at most 5 MiB/);
});

test("browser archive is only read when explicitly selected", async () => {
  let reads = 0;
  const result = await readSelectedCharterArchive(locator, { kind: "browser" }, selected => {
    reads++;
    assert.equal(selected, locator);
    return JSON.parse(text);
  });
  assert.equal(reads, 1);
  assert.deepEqual(result, JSON.parse(text));
});
