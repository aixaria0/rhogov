import { test } from "node:test";
import assert from "node:assert/strict";
import { importWikiDocument, exportWikiDocument, parseWikiPage, WIKI_MAX_BYTES } from "../src/fedwiki";
import { encodeWikiAttachment, readWikiAttachment, wikiIssueId, wikiOpenCall, publicWikiUrl, loadWikiFile, loadWikiUrl, readWikiSnapshot, saveWikiSnapshot, issueWikiSummary, wikiProposalDefaults } from "../src/fedwiki-io";
import { isAuxIssue } from "../src/chain/council";

const raw = JSON.stringify({ title: "War and Peace", story: [{ type: "paragraph", id: "08eaf0295b21d267", text: "Proposal" }], journal: [{ type: "create", item: { title: "War and Peace", story: [] }, date: 1383279726841 }, { type: "add", id: "08eaf0295b21d267", item: { type: "factory", id: "08eaf0295b21d267" }, date: 1383279861391 }, { type: "edit", id: "08eaf0295b21d267", item: { type: "paragraph", id: "08eaf0295b21d267", text: "Proposal" }, date: 1383279872956 }] });
const imp = importWikiDocument(raw, "https://wiki.example/war-and-peace.json");
const issue = { id: "vote-a", gid: "g", by: "alice" };
const side = { ...issue, id: wikiIssueId(issue.id), title: encodeWikiAttachment(imp.document) };
test("compact reference binds issue, group and opener; legacy list excludes it", () => {
  assert.ok(isAuxIssue(side.id));
  assert.deepEqual(readWikiAttachment(issue, side), imp.document);
  for (const wrong of [{ ...side, by: "mallory" }, { ...side, gid: "other" }, { ...side, id: "other" }, { ...side, title: "not a wiki" }, { ...side, title: "rhogov-fedwiki-v1:{bad" }, { ...side, title: 'rhogov-fedwiki-v1:{"contentHash":1}' }, { ...side, title: side.title.replace("https%3A", "http%3A") }, { ...side, title: side.title + " " }]) assert.equal(readWikiAttachment(issue, wrong), null);
  assert.equal(readWikiAttachment(issue, null), null);
  assert.throws(() => encodeWikiAttachment({ ...imp.document, contentHash: "bad" }));
  assert.equal(wikiOpenCall(issue.id, issue.gid, imp.document)[1][2], JSON.stringify(side.title));
  assert.ok(!side.title.includes("Proposal"));
  assert.match(side.title, /^rhogov-fedwiki-v1:[A-Za-z0-9%_.!~*()\x27-]+$/);
  assert.ok(!wikiOpenCall(issue.id, issue.gid, imp.document)[1][2].includes("\\"));
  const unicode = { ...imp.document, fedwikiUrl: "https://wiki.example/قانون-%22.json" };
  const encoded = encodeWikiAttachment(unicode);
  assert.deepEqual(readWikiAttachment(issue, { ...side, title: encoded }), { ...unicode, fedwikiUrl: publicWikiUrl(unicode.fedwikiUrl) });
  assert.equal(readWikiAttachment(issue, { ...side, title: "rhogov-fedwiki-v1:%ZZ" }), null);
  assert.ok(!encodeWikiAttachment(importWikiDocument(raw).document).includes("fedwikiUrl"));
});
test("public URL excludes credentials, queries and fragments", () => {
  assert.equal(publicWikiUrl("https://wiki.example/page.json"), "https://wiki.example/page.json");
  for (const url of ["http://wiki.example/page", "https://u:p@wiki.example/page", "https://wiki.example/page?token=x", "https://wiki.example/page#x", "https://wiki.example/" + "x".repeat(2100)]) assert.throws(() => publicWikiUrl(url));
});
test("file input is bounded and UTF-8 strict", async () => {
  const file = new File([raw], "page.json");
  assert.deepEqual((await loadWikiFile(file)).page, imp.page);
  await assert.rejects(() => loadWikiFile(new File([new Uint8Array(WIKI_MAX_BYTES + 1)], "big.json")), /2 MiB/);
  await assert.rejects(() => loadWikiFile(new File([new Uint8Array([255])], "bad.json")));
  await assert.rejects(() => loadWikiFile({ size: 1, arrayBuffer: async () => new ArrayBuffer(WIKI_MAX_BYTES + 1) }), /2 MiB/);
});
test("URL fetch is explicit, credential-free, no referrer, no redirect; streamed bounds", async t => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url: string, opts: RequestInit) => {
    assert.equal(opts.credentials, "omit"); assert.equal(opts.referrerPolicy, "no-referrer"); assert.equal(opts.redirect, "error"); assert.equal(opts.cache, "no-store");
    return new Response(raw);
  });
  assert.deepEqual((await loadWikiUrl(imp.document.fedwikiUrl!)).page, imp.page);
  assert.equal(fetchMock.mock.callCount(), 1);
  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(() => loadWikiUrl(imp.document.fedwikiUrl!), /could not be read/);
  fetchMock.mock.mockImplementation(async () => new Response(new Uint8Array(WIKI_MAX_BYTES + 1)));
  await assert.rejects(() => loadWikiUrl(imp.document.fedwikiUrl!), /2 MiB/);
  fetchMock.mock.mockImplementation(async () => new Response(new Uint8Array([255])));
  await assert.rejects(() => loadWikiUrl(imp.document.fedwikiUrl!));
  fetchMock.mock.mockImplementation(async () => { throw new TypeError("CORS"); });
  await assert.rejects(() => loadWikiUrl(imp.document.fedwikiUrl!), /CORS/);
});
test("snapshot cache is best effort and reverified, including tampering and quota failures", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  const storage = { setItem: (k: string, v: string) => data.set(k, v), getItem: (k: string) => data.get(k) ?? null };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  try {
    assert.equal(readWikiSnapshot(imp.document), null);
    assert.equal(saveWikiSnapshot(imp), true);
    assert.deepEqual(readWikiSnapshot(imp.document), imp.page);
    data.set("rhogov.wiki.v1:" + imp.document.contentHash, raw.replace("Proposal", "Tampered"));
    assert.equal(readWikiSnapshot(imp.document), null);
    data.set("rhogov.wiki.v1:" + imp.document.contentHash, "not json");
    assert.equal(readWikiSnapshot(imp.document), null);
    storage.setItem = () => { throw new Error("quota"); };
    assert.equal(saveWikiSnapshot(imp), false);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
test("issue export is a new valid wiki page, not invented decision history", () => {
  const source = { ...issue, title: "Decision", status: "closed" as const, options: ["A", "B"], results: { alice: "A" } };
  const page = issueWikiSummary(source, "Background", 1234);
  assert.deepEqual(parseWikiPage(exportWikiDocument(page)), page);
  assert.equal(page.journal.length, 1);
  assert.deepEqual(page.journal[0].item, { title: page.title, story: page.story });
  assert.equal(page.journal[0].type, "create");
  assert.ok(page.story.some(i => String(i.text).includes("Recorded results (as read)")));
  assert.deepEqual(issueWikiSummary(source, "Background", 1234), page);
});

test("proposal shortcut fills empty fields only; unsafe titles stay manual", () => {
  const defaults = wikiProposalDefaults("", ["", " "], imp.page);
  assert.deepEqual(defaults, { title: imp.page.title, options: ["Accept proposal", "Request revision"] });
  const options = ["Custom", ""];
  assert.deepEqual(wikiProposalDefaults("My question", options, imp.page), { title: "My question", options });
  assert.equal(wikiProposalDefaults(" ", [], { ...imp.page, title: 'Quoted "title"' }).title, " ");
  assert.equal(wikiProposalDefaults("", [], { ...imp.page, title: "x".repeat(201) }).title, "");
  assert.equal(wikiProposalDefaults("", [], { ...imp.page, title: "a\\b" }).title, "");
  assert.equal(wikiProposalDefaults("", [], { ...imp.page, title: "a\nb" }).title, "");
  assert.equal(wikiProposalDefaults("", [], { ...imp.page, title: "  قانون  " }).title, "قانون");
});
