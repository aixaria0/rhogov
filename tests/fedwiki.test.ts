import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalJson, parseWikiPage, importWikiDocument, exportWikiDocument, verifyWikiDocument, diffWikiPages, wikiContentHash, wikiProvenanceDigest, wikiSourceUrl, WIKI_MAX_BYTES } from "../src/fedwiki";

const raw = JSON.stringify({ title: "Council charter", story: [
  { type: "paragraph", id: "0123456789abcdef", text: "Proposal" },
  { id: "fedcba9876543210", type: "data", data: { "10": 1, "2": 2 }, unknown: [true, null] },
], journal: [{ type: "create", date: 1700000000000, item: { title: "Council charter" } },
  { type: "fork", site: "example.org", date: 1700000000001 }], pluginMetadata: { keep: true } });
const original = parseWikiPage(raw);

test("lossless JSON value round trip including journal, IDs and plugin fields", () => {
  const result = importWikiDocument(raw, "https://example.org/council-charter.json");
  assert.deepEqual(JSON.parse(exportWikiDocument(result.page)), JSON.parse(raw));
  assert.equal(result.document.fedwikiUrl, "https://example.org/council-charter.json");
  assert.deepEqual(result.document.forks, []);
  assert.equal(importWikiDocument(raw).document.fedwikiUrl, undefined);
  assert.ok(verifyWikiDocument(parseWikiPage(exportWikiDocument(result.page)), result.document));
});
test("canonical encoding sorts numeric keys lexically and preserves array order", () => {
  assert.equal(canonicalJson({ "2": 2, "10": 1, z: [true, null, -0] }), '{"10":1,"2":2,"z":[true,null,0]}');
  const expected = createHash("sha256").update(canonicalJson({ title: original.title, story: original.story, journal: original.journal })).digest("hex");
  assert.equal(wikiContentHash(original), expected);
  assert.equal(wikiContentHash(parseWikiPage(exportWikiDocument(original))), expected);
  assert.notEqual(wikiContentHash({ ...original, story: [...original.story].reverse() }), expected);
});
test("tampering fails closed; provenance is not authorship", () => {
  const { document } = importWikiDocument(raw);
  const edited = { ...original, story: [{ ...original.story[0], text: "Changed" }, original.story[1]] };
  assert.equal(verifyWikiDocument(edited, document), false);
  assert.equal(wikiProvenanceDigest(edited), document.provenanceDigest);
  const forged = { ...original, journal: [...original.journal, { type: "edit", date: 3 }] };
  assert.notEqual(wikiProvenanceDigest(forged), document.provenanceDigest);
  assert.equal(verifyWikiDocument(forged, document), false);
  assert.equal(verifyWikiDocument(original, { ...document, provenanceDigest: "wrong" }), false);
});
test("diffs preserve order, journal, additions, removals and modified payloads", () => {
  const changed = { ...original, title: "New", story: [original.story[1], { ...original.story[0], text: "Changed" }, { id: "new", type: "paragraph" }], journal: [] };
  assert.deepEqual(diffWikiPages(original, changed), {
    titleChanged: true, added: ["new"], removed: [], changed: ["0123456789abcdef"], orderChanged: true, journalChanged: true,
  });
  assert.deepEqual(diffWikiPages(original, { ...original, story: [original.story[0]] }).removed, ["fedcba9876543210"]);
  assert.deepEqual(diffWikiPages(original, original), { titleChanged: false, added: [], removed: [], changed: [], orderChanged: false, journalChanged: false });
});
test("malformed or excessive documents rejected, unknown plugins preserved", () => {
  for (const bad of ["{", "null", "[]", '{"title":"","story":[],"journal":[]}', '{"title":"x","story":[null],"journal":[]}',
    '{"title":"x","story":[{"type":"p"}],"journal":[]}', '{"title":"x","story":[{"id":"a","type":"p"},{"id":"a","type":"p"}],"journal":[]}',
    '{"title":"x","story":[],"journal":[{}]}', '{"title":"x","story":[],"journal":[],"x":1e400}',
    '{"title":"x","story":[],"journal":[],"x":9007199254740993}']) assert.throws(() => parseWikiPage(bad));
  assert.throws(() => parseWikiPage(" ".repeat(WIKI_MAX_BYTES + 1)), /2 MiB/);
  assert.throws(() => canonicalJson("\ud800"), /Unicode/);
  assert.throws(() => canonicalJson("\udc00"), /Unicode/);
  assert.equal(canonicalJson("😀"), '"😀"');
  assert.throws(() => parseWikiPage('{"title":"x","story":[],"journal":[],"x":' + "[".repeat(70) + "0" + "]".repeat(70) + "}"), /nesting/);
  assert.equal(parseWikiPage('{"title":"x","story":[{"type":"future-plugin","hexid":"x","data":{"__proto__":1}}],"journal":[]}').story[0].type, "future-plugin");
});
test("source URLs cannot contain credentials or executable schemes", () => {
  for (const url of ["javascript:alert(1)", "http://example.org/page.json", "https://user:secret@example.org/page.json", "https://example.org/page.json#foo", "/page.json"]) assert.throws(() => wikiSourceUrl(url));
  assert.equal(wikiSourceUrl("https://example.org/page.json"), "https://example.org/page.json");
});
