import { useEffect, useRef, useState } from "preact/hooks";
import { exportWikiDocument, verifyWikiDocument, type WikiPage, type WikiIssueDocument } from "../fedwiki";
import { loadWikiFile, loadWikiUrl, readWikiSnapshot, saveWikiSnapshot, issueWikiSummary, type ImportedWiki } from "../fedwiki-io";
import type { Issue } from "../chain/gov";

function download(page: WikiPage) {
  const href = URL.createObjectURL(new Blob([exportWikiDocument(page)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = (page.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "wiki-page") + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
function WikiPreview({ page }: { page: WikiPage }) {
  return <div class="stack"><b>{page.title}</b><div class="small muted">{page.story.length} story items · {page.journal.length} journal entries</div>
    {page.story.slice(0, 100).map((item, k) => <div key={k} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {typeof item.text === "string" && ["paragraph", "markdown", "reference"].includes(String(item.type))
        ? (item.text.length > 4000 ? item.text.slice(0, 4000) + "… (full text in JSON)" : item.text) : <span class="muted small">[{String(item.type)} item — preserved in JSON]</span>}
    </div>)}
    {page.story.length > 100 && <p class="small muted">Preview limited to 100 items; the exported JSON contains all items.</p>}
  </div>;
}
export function WikiImport({ onChange, onBusy }: { onChange: (doc: ImportedWiki | null) => void; onBusy: (busy: boolean) => void }) {
  const [url, setUrl] = useState("");
  const [doc, setDoc] = useState<ImportedWiki | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  const run = async (load: (signal: AbortSignal) => Promise<ImportedWiki>) => {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller;
    setBusy(true); onBusy(true); setError(""); setDoc(null); onChange(null);
    try {
      const next = await load(controller.signal);
      if (!controller.signal.aborted) { setDoc(next); onChange(next); }
    } catch (e) {
      if (!controller.signal.aborted) setError((e instanceof Error ? e.message : String(e)) + ". If URL import fails, download the page JSON and import the file.");
    } finally {
      active.current = null;
      if (!controller.signal.aborted) { setBusy(false); onBusy(false); }
    }
  };
  return <div class="card soft"><b>Import a fedWiki document (optional)</b><div class="stack" style={{ marginTop: ".6rem" }}>
    <p class="small muted">Only a public source URL and hashes are written to the chain, not the document. Importing a URL contacts that site only when you press Import. A selected document may be cached in this browser. Keep a copy of the JSON; use only non-secret URLs. In an empty form, importing fills an eligible question and the editable options “Accept proposal” and “Request revision”. Existing text is kept. These options do not ratify a document.</p>
    <label class="field">Public fedWiki JSON URL<input type="url" value={url} disabled={busy} placeholder="https://wiki.example/page.json" onInput={e => setUrl(e.currentTarget.value)} /></label>
    <button type="button" disabled={busy || !url.trim()} onClick={() => void run(signal => loadWikiUrl(url.trim(), signal))}>Import URL</button>
    <label class="field">Or import JSON file<input type="file" accept=".json,application/json" disabled={busy} onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (file) void run(() => loadWikiFile(file)); }} /></label>
    {busy && <p role="status">Reading document…</p>}{error && <p role="alert" class="callout warn">{error}</p>}
    {doc && <><WikiPreview page={doc.page}/><div class="row"><button type="button" onClick={() => download(doc.page)}>Download source JSON</button><button type="button" onClick={() => { setDoc(null); onChange(null); }}>Remove document</button></div></>}
  </div></div>;
}
export function WikiIssuePanel({ issue, background, document: doc }: { issue: Issue; background: string; document: WikiIssueDocument | null }) {
  const [page, setPage] = useState<WikiPage | null>(() => doc ? readWikiSnapshot(doc) : null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  const current = doc && page && verifyWikiDocument(page, doc) ? page : null;
  const run = async (load: (signal: AbortSignal) => Promise<ImportedWiki>) => {
    if (!doc || active.current) return;
    const controller = new AbortController(); active.current = controller; setBusy(true); setError("");
    try {
      const next = await load(controller.signal);
      if (controller.signal.aborted) return;
      if (!verifyWikiDocument(next.page, doc)) throw new Error("Document differs from the recorded hashes. It has not been accepted.");
      saveWikiSnapshot(next); setPage(next.page);
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    finally { active.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  return <details class="card soft section"><summary>fedWiki document & export</summary><div class="stack" style={{ marginTop: ".6rem" }}>
    {doc ? <>
      <p class="small muted">Proposal document reference recorded by the issue opener. This is not ratification, finality or proof of authorship.</p>
      <div class="small" style={{ overflowWrap: "anywhere" }}>Content SHA-256: <code>{doc.contentHash}</code><br/>Provenance digest: <code>{doc.provenanceDigest}</code></div>
      {doc.fedwikiUrl && <button disabled={busy} onClick={() => void run(signal => loadWikiUrl(doc.fedwikiUrl!, signal))}>Load linked document</button>}
      <label class="field">Verify a JSON copy<input type="file" accept=".json,application/json" disabled={busy} onChange={e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void run(() => loadWikiFile(f)); }} /></label>
      {busy && <p role="status">Checking document…</p>}{error && <p role="alert" class="callout warn">{error}</p>}
      {current ? <><p class="small">Document hashes match.</p><WikiPreview page={current}/><button onClick={() => download(current)}>Export source JSON</button></> : <p class="muted small">No verified copy in this browser. Load the link or obtain the original JSON from its author.</p>}
    </> : <p class="small muted">No verified fedWiki reference is available for this issue.</p>}
    <button onClick={() => download(issueWikiSummary(issue, background, Date.now()))}>Export issue summary as fedWiki</button>
    <p class="small muted">The summary is a new page, not a reconstructed history of the issue.</p>
  </div></details>;
}
