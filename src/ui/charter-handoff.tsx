// Explicit, separately confirmed V2 charter publication. Never used by IssueScreen.
import { useEffect, useRef, useState } from "preact/hooks";
import { sha256 } from "@noble/hashes/sha2.js";
import { MAX_CHARTER_ARCHIVE_BYTES, readSelectedCharterArchive } from "./charter-archive-input";
import { Modal, href } from "./kit";

export type CharterPreview = Readonly<{
  proposalId: string; groupId: string; charterHash: string; locator: string;
  title: string; voters: readonly string[]; rule: unknown;
}>;
export type CharterReview = Readonly<{
  plan: CharterPreview; exactTerm: string; node: string; networkId: string;
  shardId: string; genesisHash: string; groupUri: string; issueUri: string;
  wallet: string; phloLimit: number; phloPrice: number;
}>;
export type CharterResult = Readonly<{ status: "pending" | "unknown" | "cancelled"; reason?: string }>;
type Props = {
  groupId: string; groupName: string;
  // Compare the captured route, endpoint, community and wallet with their current values.
  current: () => boolean;
  preview: (signed: unknown) => Promise<CharterPreview>;
  // Required: recheck the supplied exact plan/scope, and require true from review before any signing/send.
  submit?: (signed: unknown, preview: CharterPreview, review: (target: CharterReview) => Promise<boolean>) => Promise<CharterResult>;
  onClose: () => void;
};

function samePlan(a: CharterPreview, b: CharterPreview) {
  return a.proposalId === b.proposalId && a.groupId === b.groupId &&
    a.charterHash === b.charterHash && a.locator === b.locator && a.title === b.title &&
    a.voters.length === b.voters.length && a.voters.every((addr, j) => addr === b.voters[j]);
}

export function CharterHandoffModal({ groupName, groupId, current, preview, submit, onClose }: Props) {
  const [raw, setRaw] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [prepared, setPrepared] = useState<{ signed: unknown; plan: CharterPreview } | null>(null);
  const [review, setReview] = useState<CharterReview | null>(null);
  const [result, setResult] = useState<CharterResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const lock = useRef(false);
  const consent = useRef<((accept: boolean) => void) | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      consent.current?.(false);
      consent.current = null;
    };
  }, []);

  const stillCurrent = () => mounted.current && current();
  const close = () => {
    if (consent.current) answer(false);
    else if (!lock.current) onClose();
  };
  const clear = () => { setPrepared(null); setError(""); setResult(null); };
  const answer = (yes: boolean) => {
    const callback = consent.current;
    consent.current = null;
    setReview(null);
    callback?.(yes && stillCurrent());
  };
  const inspect = async () => {
    if (lock.current || !stillCurrent() || result) return;
    lock.current = true; setBusy(true); clear();
    try {
      if (file && (file.size < 1 || file.size > MAX_CHARTER_ARCHIVE_BYTES))
        throw new Error("Choose a nonempty canonical archive file at most 5 MiB.");
      const text = file
        ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
        : raw;
      if (!text || text.length > MAX_CHARTER_ARCHIVE_BYTES)
        throw new Error("Choose or paste a nonempty canonical signed archive at most 5 MiB.");
      const bytes = new TextEncoder().encode(text);
      if (bytes.length > MAX_CHARTER_ARCHIVE_BYTES)
        throw new Error("The signed archive exceeds 5 MiB.");
      const digest = Array.from(sha256(bytes), b => b.toString(16).padStart(2, "0")).join("");
      const locator = "urn:sha256:" + digest;
      const signed = await readSelectedCharterArchive(locator, { kind: "paste", text });
      if ((signed as { group?: { id?: string } }).group?.id !== groupId)
        throw new Error("The signed charter is for a different group.");
      if (!stillCurrent()) return;
      const plan = await preview(signed);
      if (!stillCurrent()) return;
      if (plan.groupId !== groupId || plan.locator !== locator)
        throw new Error("The selected group or archive does not match the preview.");
      setPrepared({ signed, plan });
    } catch (e) {
      if (stillCurrent()) setError(e instanceof Error ? e.message : "The charter could not be read.");
    } finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  const begin = async () => {
    if (!submit || !prepared || lock.current || result || !stillCurrent()) return;
    const { signed, plan } = prepared;
    lock.current = true; setBusy(true); setError("");
    let approved = false;
    let asked = false;
    try {
      const outcome = await submit(signed, plan, async (target) => {
        if (asked || !stillCurrent() || !samePlan(target.plan, plan)) return false;
        asked = true;
        const accepted = await new Promise<boolean>(resolve => {
          consent.current = resolve;
          setReview(target);
        });
        approved = accepted === true && stillCurrent();
        return approved;
      });
      if (stillCurrent()) setResult(outcome);
    } catch {
      if (stillCurrent()) {
        if (approved) setResult({ status: "unknown" });
        else setError("Preflight was blocked or cancelled before signing. Check the selected group and target.");
      }
    } finally {
      lock.current = false;
      if (mounted.current) { setBusy(false); setReview(null); }
    }
  };
  return <Modal title={review ? "Review exact charter publication" : "Signed V2 charter"} onClose={close}
    actions={review ? <>
      <button onClick={() => answer(false)}>Cancel</button>
      <button class="primary" onClick={() => answer(true)}>Sign and send one proposal</button>
    </> : <>
      <button disabled={busy} onClick={close}>{result ? "Close" : "Cancel"}</button>
      {!result && (prepared
        ? submit && <button class="primary" disabled={busy} onClick={() => void begin()}>Review exact publication</button>
        : <button class="primary" disabled={busy || (!raw && !file)} onClick={() => void inspect()}>Validate and preview</button>)}
    </>}>
    <div class="stack">
      <p class="muted">Group: <b>{groupName}</b> ({groupId}). A charter proposal is not a governance result.</p>
      {!submit && <p class="callout small">Preview only. This community has no verified publication target configured. No proposal will be signed or sent.</p>}
      {!review && !result && <>
        <label class="field">Canonical signed JSON file
          <input type="file" accept=".json,application/json" disabled={busy}
            onChange={e => { setFile(e.currentTarget.files?.[0] ?? null); clear(); }} />
        </label>
        {!file && <label class="field">Or paste the exact canonical signed JSON
          <textarea rows={5} disabled={busy} value={raw}
            onInput={e => { setRaw(e.currentTarget.value); clear(); }} />
        </label>}
      </>}
      {prepared && <>
        <dl class="small" style={{ overflowWrap: "anywhere" }}>
          <dt>Proposal</dt><dd class="mono">{prepared.plan.proposalId}</dd>
          <dt>Charter SHA-256</dt><dd class="mono">{prepared.plan.charterHash}</dd>
          <dt>Exact signed archive</dt><dd class="mono">{prepared.plan.locator}</dd>
          <dt>Signed rule (pending)</dt><dd><code>{JSON.stringify(prepared.plan.rule)}</code></dd>
        </dl>
        <details class="small"><summary>Frozen voters ({prepared.plan.voters.length}) and public reference</summary>
          <pre class="code">{prepared.plan.voters.join("\n")}</pre><pre class="code">{prepared.plan.title}</pre>
        </details>
      </>}
      {review && <>
        <dl class="small" style={{ overflowWrap: "anywhere" }}>
          <dt>Target node</dt><dd class="mono">{review.node}</dd>
          <dt>Network / shard</dt><dd class="mono">{review.networkId} / {review.shardId}</dd>
          <dt>Genesis</dt><dd class="mono">{review.genesisHash}</dd>
          <dt>Group/4</dt><dd class="mono">{review.groupUri}</dd>
          <dt>Issue/4</dt><dd class="mono">{review.issueUri}</dd>
          <dt>Signing wallet</dt><dd class="mono">{review.wallet}</dd>
          <dt>Phlo limit / price</dt><dd>{review.phloLimit} / {review.phloPrice}</dd>
        </dl>
        <p class="small">The reference is public. Submission can charge a network fee. The signed rule does not take effect.</p>
        <pre class="code" aria-label="Exact Rholang to sign">{review.exactTerm}</pre>
      </>}
      {error && <p class="warn" role="alert">{error}</p>}
      {busy && !review && <p role="status">Checking the target and proposal…</p>}
      {result && <div class="callout" role="status">
        {result.status === "pending" ? "Pending verification. This does not activate the rule or ratify the charter."
          : result.status === "unknown" ? "Submission is unconfirmed. Do not resend; use the read-only issue view."
          : "Cancelled before signing. Nothing was sent."}
        {prepared && result.status !== "cancelled" &&
          <p><a href={href("v", groupId, prepared.plan.proposalId)}>Check proposal without resending</a></p>}
      </div>}
    </div>
  </Modal>;
}
