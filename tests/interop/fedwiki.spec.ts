// Tests the actual published upstream wiki server and browser client, not a mock.
import { expect } from "@playwright/test";
import { test } from "../e2e/fixtures";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { onboard, open, person, settle, startCommunity } from "../e2e/helpers";
import { importWikiDocument, parseWikiPage, wikiContentHash, wikiProvenanceDigest } from "../../src/fedwiki";

const upstream = process.env.WIKI_TEST_URL;
const dataDir = process.env.WIKI_TEST_DATA;
if (!upstream || upstream !== "http://127.0.0.1:18373" || !dataDir) throw new Error("Start the isolated upstream fedWiki fixture first");
const require = createRequire(import.meta.url);
const clientDir = resolve("tests/interop/upstream/node_modules/wiki/node_modules/wiki-client");
const revision = require(resolve(clientDir, "lib/revision.js")) as { create(n: number, page: unknown): { story: unknown; title: string } };

test("official fedWiki source -> RhoGov -> independent verifier -> unmodified fedWiki client", async ({ browser, request }) => {
  // A real page shipped with the upstream server, with authentic journal actions.
  const response = await request.get(upstream + "/smallest-federated-wiki.json");
  expect(response.ok()).toBeTruthy();
  const raw = await response.text();
  const original = parseWikiPage(raw);
  expect(original.title).toBe("Smallest Federated Wiki");
  expect(original.journal.length).toBeGreaterThan(1);
  const contentHash = wikiContentHash(original);
  const provenance = wikiProvenanceDigest(original);

  const alice = await person(browser, "Alice");
  await onboard(alice, "Alice");
  const invite = await startCommunity(alice, "Upstream Wiki Co-op");
  await settle(alice);
  await open(alice, "#/groups");
  await alice.getByRole("button", { name: "＋ New group" }).click();
  await alice.getByPlaceholder("e.g. Budget committee").fill("Wiki review");
  await alice.getByRole("button", { name: "Create group" }).click();
  await settle(alice);
  await alice.getByRole("button", { name: "＋ New vote" }).click();
  // Production URL policy remains HTTPS-only; the official loopback test uses
  // the supported file input. No route interception or relaxed CORS/security.
  await alice.getByLabel("Or import JSON file").setInputFiles({ name: "upstream.json", mimeType: "application/json", buffer: Buffer.from(raw) });
  await expect(alice.getByPlaceholder("e.g. Which venue for the spring meetup?")).toHaveValue(original.title);
  await alice.getByRole("button", { name: "Open vote" }).click();
  await settle(alice);
  const issueHash = await alice.evaluate(() => location.hash);
  await alice.getByText("fedWiki document & export", { exact: true }).click();
  await expect(alice.getByText("Document hashes match.")).toBeVisible();
  const pending = alice.waitForEvent("download");
  await alice.getByRole("button", { name: "Export source JSON" }).click();
  const exported = await pending;
  const exportPath = await exported.path();
  const rawExport = await readFile(exportPath, "utf8");
  const roundTrip = parseWikiPage(rawExport);
  expect(roundTrip).toEqual(original); // all story ids, order, journal and metadata
  expect(wikiContentHash(roundTrip)).toBe(contentHash);
  expect(wikiProvenanceDigest(roundTrip)).toBe(provenance);
  expect(revision.create(roundTrip.journal.length - 1, roundTrip)).toEqual(revision.create(original.journal.length - 1, original));

  // Independent browser context and different signing identity; no shared storage.
  const bob = await person(browser, "Bob");
  await onboard(bob, "Bob", invite);
  await settle(bob);
  await open(bob, issueHash);
  await bob.getByText("fedWiki document & export", { exact: true }).click();
  await expect(bob.getByText(contentHash, { exact: true })).toBeVisible();
  await expect(bob.getByText(provenance, { exact: true })).toBeVisible();
  await expect(bob.getByText("No verified copy in this browser.", { exact: false })).toBeVisible();
  const changed = { ...roundTrip, story: roundTrip.story.map((item, k) => k === 0 ? { ...item, text: "Tampered" } : item) };
  await bob.getByLabel("Verify a JSON copy").setInputFiles({ name: "changed.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(changed)) });
  await expect(bob.getByText("differs from the recorded hashes", { exact: false })).toBeVisible();
  await expect(bob.getByRole("button", { name: "Export source JSON" })).toHaveCount(0);
  await bob.getByLabel("Verify a JSON copy").setInputFiles(exportPath);
  await expect(bob.getByText("Document hashes match.")).toBeVisible();

  // Feed the actual browser download into the official server's page store.
  // This is test fixture provisioning, not a production PUT or sync operation.
  await writeFile(resolve(dataDir, "pages/rhogov-roundtrip"), rawExport, { flag: "wx" });
  const fromServer = await request.get(upstream + "/rhogov-roundtrip.json");
  expect(fromServer.ok()).toBeTruthy();
  expect(await fromServer.json()).toEqual(original);
  const wiki = await browser.newPage();
  await wiki.goto(upstream + "/view/rhogov-roundtrip");
  await expect(wiki.locator(".page .item.paragraph").first()).toContainText("The Smallest Federated Wiki was the founding project");

  // The separate issue summary must itself render and replay in upstream wiki.
  const summaryDownload = alice.waitForEvent("download");
  await alice.getByRole("button", { name: "Export issue summary as fedWiki" }).click();
  const summary = await summaryDownload;
  const summaryRaw = await readFile(await summary.path(), "utf8");
  const summaryPage = importWikiDocument(summaryRaw).page;
  expect(revision.create(summaryPage.journal.length - 1, summaryPage).story).toEqual(summaryPage.story);
  await writeFile(resolve(dataDir, "pages/rhogov-issue-summary"), summaryRaw, { flag: "wx" });
  await wiki.goto(upstream + "/view/rhogov-issue-summary");
  await expect(wiki.locator(".page .item.paragraph").filter({ hasText: "Accept proposal" })).toBeVisible();
  await wiki.close();
  console.log("Verified official wiki round-trip: source story + journal, upstream replay/render, independent browser hash recovery");
});
