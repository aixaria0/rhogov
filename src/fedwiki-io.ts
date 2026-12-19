// Browser transport and compact issue attachment; never executes wiki plugins.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { canonicalJson, importWikiDocument, wikiSourceUrl, verifyWikiDocument, WIKI_MAX_BYTES, type WikiPage, type WikiIssueDocument } from "./fedwiki";
import { q, qSet, type Issue } from "./chain/gov";

export type ImportedWiki = ReturnType<typeof importWikiDocument>;
type Attachment = Pick<WikiIssueDocument, "contentHash" | "provenanceDigest" | "fedwikiUrl">;
const prefix = "rhogov-fedwiki-v1:";
const hex = /^[0-9a-f]{64}$/;
// The .about suffix is already excluded by older clients' isAuxIssue.
export const wikiIssueId = (iid: string) => iid + ".wiki.about";
export function publicWikiUrl(raw: string): string {
  const url = new URL(wikiSourceUrl(raw));
  if (url.search || url.href.length > 2048) throw new Error("Use a public HTTPS page URL without query parameters (or import a file).");
  return url.href;
}
export function encodeWikiAttachment(doc: Attachment): string {
  const contentHash = doc.contentHash, provenanceDigest = doc.provenanceDigest;
  if (!hex.test(contentHash) || !hex.test(provenanceDigest)) throw new Error("Invalid document digest");
  // Match the existing council-definition wire convention: Rholang string literals
  // cannot carry JSON escaped quotes. Percent-encode before passing through q().
  return prefix + encodeURIComponent(canonicalJson({ contentHash, provenanceDigest, ...(doc.fedwikiUrl ? { fedwikiUrl: publicWikiUrl(doc.fedwikiUrl) } : {}) }));
}
export function readWikiAttachment(issue: Pick<Issue, "id" | "gid" | "by">, side: Pick<Issue, "id" | "gid" | "by" | "title"> | null): WikiIssueDocument | null {
  if (!side || side.id !== wikiIssueId(issue.id) || side.gid !== issue.gid || side.by !== issue.by || !side.title.startsWith(prefix)) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(side.title.slice(prefix.length)));
    if (!parsed || typeof parsed.contentHash !== "string" || typeof parsed.provenanceDigest !== "string" || (parsed.fedwikiUrl !== undefined && typeof parsed.fedwikiUrl !== "string")) return null;
    if (encodeWikiAttachment(parsed) !== side.title) return null;
    return { ...parsed, forks: [] };
  } catch { return null; }
}
export function wikiOpenCall(iid: string, gid: string, doc: Attachment): [string, string[]] {
  return ["open", [q(wikiIssueId(iid)), q(gid), q(encodeWikiAttachment(doc)), q("about"), "[]", qSet([])]];
}
export async function loadWikiFile(file: Pick<File, "size" | "arrayBuffer">): Promise<ImportedWiki> {
  if (file.size > WIKI_MAX_BYTES) throw new Error("Wiki document exceeds 2 MiB");
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > WIKI_MAX_BYTES) throw new Error("Wiki document exceeds 2 MiB");
  return importWikiDocument(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
export async function loadWikiUrl(raw: string, signal?: AbortSignal): Promise<ImportedWiki> {
  const url = publicWikiUrl(raw);
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  const timer = setTimeout(stop, 15000);
  try {
    let response: Response;
    try {
      response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store", signal: controller.signal });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Wiki page could not be read (the site may have redirected; try the file import): ${detail}`);
    }
    if (!response.ok || !response.body) throw new Error("Wiki page could not be read");
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let count = 0, text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        count += value.byteLength;
        if (count > WIKI_MAX_BYTES) throw new Error("Wiki document exceeds 2 MiB");
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    return importWikiDocument(text, url);
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
}
// Cache is explicitly best effort. A cache hit is never trusted without rehashing.
// Keep only the newest document and skip oversized pages so the snapshot cache
// cannot exhaust localStorage and starve governance receipts.
const SNAPSHOT_PREFIX = "rhogov.wiki.v1:";
const SNAPSHOT_LATEST = SNAPSHOT_PREFIX + "latest";
const SNAPSHOT_MAX_BYTES = 300 * 1024;
export function saveWikiSnapshot(imported: ImportedWiki): boolean {
  try {
    const raw = JSON.stringify(imported.page);
    if (new TextEncoder().encode(raw).byteLength > SNAPSHOT_MAX_BYTES) return false;
    const previous = localStorage.getItem(SNAPSHOT_LATEST);
    if (previous && previous !== imported.document.contentHash && typeof localStorage.removeItem === "function") {
      localStorage.removeItem(SNAPSHOT_PREFIX + previous);
    }
    localStorage.setItem(SNAPSHOT_PREFIX + imported.document.contentHash, raw);
    localStorage.setItem(SNAPSHOT_LATEST, imported.document.contentHash);
    return true;
  } catch { return false; }
}
export function readWikiSnapshot(doc: Attachment): WikiPage | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_PREFIX + doc.contentHash);
    if (!raw) return null;
    const { page } = importWikiDocument(raw);
    return verifyWikiDocument(page, doc) ? page : null;
  } catch { return null; }
}
/** A fresh summary of public issue data, not a fabricated historical wiki journal. */
export function issueWikiSummary(i: Pick<Issue, "id" | "title" | "status" | "options" | "by" | "results">, background: string, date: number): WikiPage {
  const texts = [background, "Options:\n" + i.options.join("\n"), "Issue: " + i.id + "\nOpened by: " + i.by + "\nStatus: " + i.status,
    "Recorded results (as read):\n" + JSON.stringify(i.results)].filter(Boolean);
  const story = texts.map((text, k) => ({ type: "paragraph", id: bytesToHex(sha256(new TextEncoder().encode(i.id + ":" + k))).slice(0, 16), text }));
  const title = i.title;
  return { title, story, journal: [{ type: "create", date, item: { title, story } }] };
}

/** The import shortcut only fills empty fields. Never overwrite a user's question
 * or alternatives, or copy a title requiring unsupported Rholang string escapes.
 * These are editable ballot options, not a ratification policy. */
export function wikiProposalDefaults(title: string, options: string[], page: WikiPage): { title: string; options: string[] } {
  const candidate = page.title.trim();
  const safe = candidate.length > 0 && candidate.length <= 200 && !/["\\\x00-\x1f\x7f]/.test(candidate);
  return {
    title: title.trim() || !safe ? title : candidate,
    options: options.every(o => !o.trim()) ? ["Accept proposal", "Request revision"] : options,
  };
}
