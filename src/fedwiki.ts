// fedWiki document boundary. No network, storage, rendering or governance policy.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };
export interface WikiPage extends Obj { title: string; story: Obj[]; journal: Obj[] }
export interface WikiFork { author: string; chamber: string; fedwikiUrl?: string; contentHash: string; label: string }
export interface WikiIssueDocument {
  fedwikiUrl?: string;
  contentHash: string;
  provenanceDigest: string;
  forks: WikiFork[];
}
export const WIKI_MAX_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const isObj = (v: Json): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const fail = (reason: string): never => { throw new Error(reason); };
function validString(s: string): string {
  // JSON.stringify would escape lone surrogates; interoperable canonical JSON rejects them.
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail("Invalid Unicode");
    } else if (c >= 0xdc00 && c <= 0xdfff) fail("Invalid Unicode");
  }
  return s;
}
/** Canonical JSON for the supported JSON value domain: UTF-16 key order,
 * ECMAScript number spelling, no whitespace. Array order is significant.
 * Reject non-JSON numbers, unsafe integer values, lone surrogates and deep trees.
 * Call with JSON-decoded data, not arbitrary class instances. */
export function canonicalJson(value: Json, depth = 0): string {
  if (depth > 64) fail("Wiki document nesting exceeds 64 levels");
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(validString(value));
  if (typeof value === "number") {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
      fail("Unsupported JSON number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(v => canonicalJson(v, depth + 1)).join(",") + "]";
  if (!isObj(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null))
    fail("Expected JSON object");
  return "{" + Object.keys(value).sort().map(k => JSON.stringify(validString(k)) + ":" + canonicalJson(value[k], depth + 1)).join(",") + "}";
}
function itemId(item: Obj): string {
  // Standard fedWiki calls this id; accept explicit hexid as well.
  const id = item.id ?? item.hexid;
  if (typeof id !== "string" || !id.length) return fail("Wiki story item needs an id");
  return id;
}
export function parseWikiPage(raw: string): WikiPage {
  if (encoder.encode(raw).length > WIKI_MAX_BYTES) fail("Wiki document exceeds 2 MiB");
  const value: Json = JSON.parse(raw);
  canonicalJson(value);
  if (!isObj(value) || typeof value.title !== "string" || !value.title.trim()
      || !Array.isArray(value.story) || !Array.isArray(value.journal)) return fail("Expected wiki title, story and journal");
  const seen = new Set<string>();
  for (const item of value.story) {
    if (!isObj(item) || typeof item.type !== "string" || !item.type) return fail("Invalid wiki story item");
    const id = itemId(item);
    if (seen.has(id)) fail("Duplicate wiki story id");
    seen.add(id);
  }
  for (const action of value.journal) {
    if (!isObj(action) || typeof action.type !== "string" || !action.type) fail("Invalid wiki journal action");
  }
  return value as WikiPage;
}
const digest = (v: Json) => bytesToHex(sha256(encoder.encode(canonicalJson(v))));
/** Identity of the standard document payload, not of a mutable source URL.
 * Extra top-level metadata is round-tripped but is not part of this v1 hash. */
export function wikiContentHash(page: WikiPage): string {
  return digest({ title: page.title, story: page.story, journal: page.journal });
}
/** Integrity of the claimed journal and ordered story identifiers, NOT a
 * signature, identity attestation or proof that the claims are true. */
export function wikiProvenanceDigest(page: WikiPage): string {
  return digest({ schema: "rhogov-fedwiki-provenance-v1", ids: page.story.map(itemId), journal: page.journal });
}
export function wikiSourceUrl(input: string): string {
  const u = new URL(input);
  if (u.protocol !== "https:" || u.username || u.password || u.hash)
    fail("Use an HTTPS wiki page URL without credentials or fragment");
  return u.href;
}
export function importWikiDocument(raw: string, source?: string): { page: WikiPage; document: WikiIssueDocument } {
  const page = parseWikiPage(raw);
  return { page, document: {
    ...(source ? { fedwikiUrl: wikiSourceUrl(source) } : {}),
    contentHash: wikiContentHash(page), provenanceDigest: wikiProvenanceDigest(page), forks: [],
  } };
}
export function exportWikiDocument(page: WikiPage): string {
  return canonicalJson(page);
}
export function verifyWikiDocument(page: WikiPage, expected: Pick<WikiIssueDocument, "contentHash" | "provenanceDigest">): boolean {
  return wikiContentHash(page) === expected.contentHash && wikiProvenanceDigest(page) === expected.provenanceDigest;
}
/** Diffs identify story changes by stable id; order changes and journal changes
 * are explicit. Unknown plugin payload fields remain intact. */
export function diffWikiPages(before: WikiPage, after: WikiPage) {
  const a = new Map(before.story.map(item => [itemId(item), item]));
  const b = new Map(after.story.map(item => [itemId(item), item]));
  const left = [...a.keys()], right = [...b.keys()];
  return {
    titleChanged: before.title !== after.title,
    added: right.filter(id => !a.has(id)),
    removed: left.filter(id => !b.has(id)),
    changed: right.filter(id => a.has(id) && canonicalJson(a.get(id)!) !== canonicalJson(b.get(id)!)),
    orderChanged: canonicalJson(left.filter(id => b.has(id))) !== canonicalJson(right.filter(id => a.has(id))),
    journalChanged: canonicalJson(before.journal) !== canonicalJson(after.journal),
  };
}
