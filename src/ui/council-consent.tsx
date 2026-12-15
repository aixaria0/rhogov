import { useState } from "preact/hooks";
import type { Issue } from "../chain/gov";
import { consentStatus, type ConsentResponseKind } from "../chain/council-consent";
import { gov, myAddr } from "../state";
import { Addr, act, useAsync } from "./kit";

export function CouncilConsentPanel({ issue, canStart, canFreeze }: { issue: Issue; canStart: boolean; canFreeze: boolean }) {
  const G = gov.value!;
  const me = myAddr.value ?? "";
  const support = useAsync(() => G.supportsConsentArgsPolicy(), [G.c.node, G.c.issue]);
  const block = useAsync(() => G.node.status(), [G.c.issue, issue.id]);
  const [index, setIndex] = useState(0);
  const [blocks, setBlocks] = useState(20);
  const [reason, setReason] = useState("");
  const [freezeArgs, setFreezeArgs] = useState(false);
  const r = issue.consent;
  if (!r) {
    if (!support.data || !canStart || Object.keys(issue.ballots).length || issue.guests.length || !issue.voters.length || issue.voters.length > 128) return null;
    return <div class="section card">
      <h3>Alternative: reasoned consent</h3>
      <p class="muted small">Instead of approval voting, choose one proposal and a fixed objection window. The electorate and proposal freeze. Silence or abstention never creates a commitment.</p>
      <label class="field">Proposal<select value={index} onChange={e => setIndex(Number(e.currentTarget.value))}>{issue.options.slice(0,64).map((o,i) => <option value={i} key={i}>{o}</option>)}</select></label>
      <label class="field">Window (blocks)<input type="number" min={1} max={100} value={blocks} onInput={e => setBlocks(Number(e.currentTarget.value))} /></label>
      <label class="field"><span><input type="checkbox" checked={freezeArgs} disabled={!canFreeze && !freezeArgs} onChange={e => setFreezeArgs(e.currentTarget.checked)} /> Lock the arguments board until the consent outcome is recorded</span></label>
      <p class="muted small">Otherwise discussion can continue. If a matching board exists, its opening public arguments are committed either way.</p>
      <button disabled={(freezeArgs && !canFreeze) || !issue.options[index] || !Number.isInteger(blocks) || blocks < 1 || blocks > 100} onClick={() => act("Opening consent window", t => G.startCouncilConsent(issue.id,index,blocks,t,freezeArgs), { risk:"consequential", key:`consent-start:${issue.id}`, confirm:freezeArgs ? "Start consent and temporarily lock the arguments board?" : "Start consent with discussion open?" })}>Open consent window</button>
    </div>;
  }
  const status = consentStatus(r, me);
  const expired = (block.data?.latestBlockNumber ?? -1) >= r.until;
  const respond = (op: ConsentResponseKind) => act("Recording consent response", t => G.respondCouncilConsent(issue.id,op,op === "abstain" ? "" : reason,t), { risk:"consequential", key:`consent:${issue.id}:${op}` });
  return <div class="section card" aria-label="Reasoned consent">
    <h2>{r.closed ? "Consent decision of record" : "Reasoned consent"}</h2>
    <p><b>{r.proposal}</b></p>
    <p>{r.outcome === "safe-enough-to-try" ? "Safe enough to try — no standing objection" : r.outcome === "objection-outstanding" ? "Not accepted — objection outstanding" : `Objection window closes at block ${r.until}`}</p>
    <p class="muted small">{r.roll.filter(m => r.responses[m]).length} of {r.roll.length} responded. Abstentions count as responses. Silence is not a vote. No personal commitments are created by this instrument.</p>
    {r.freezeArgs !== undefined && <p class="small">Arguments policy: {r.freezeArgs ? "Locked until outcome is recorded" : "Discussion stays open"}.</p>}
    {r.argsAt?.status === "recorded" && <p class="muted small">Opening snapshot: {r.argsAt.count} public arguments. <span class="mono" title={r.argsAt.hash}>{r.argsAt.hash?.slice(0,12)}…</span></p>}
    {r.argsAt && r.argsAt.status !== "recorded" && <p class="muted small">Opening snapshot: {r.argsAt.status}.</p>}
    <h3>Outstanding objections</h3>
    {Object.keys(r.standing).length ? Object.entries(r.standing).map(([m, text]) => <p key={m}><Addr addr={m} avatar={false} />: {text}</p>) : <p class="muted">None recorded.</p>}
    <h3>Response history</h3>
    {r.history.map((entry,i) => <p key={i}><Addr addr={entry.author} avatar={false} /> · {entry.kind} · block {entry.height}{entry.reason && `: ${entry.reason}`}</p>)}
    {!r.closed && <>
      <p class="small">Your status: {status}</p>
      {!expired && me && (status === "silent" || status === "abstain" || status === "object") && <>
        <label class="field">Reason<textarea value={reason} onInput={e => setReason(e.currentTarget.value)} /></label>
        {status !== "object" && <button disabled={!reason.trim()} onClick={() => respond("object")}>Raise objection</button>}
        {status === "silent" && <button onClick={() => respond("abstain")}>Abstain</button>}
        {status === "object" && <><button disabled={!reason.trim()} onClick={() => respond("resolve")}>Resolve my objection</button><button onClick={() => respond("withdraw")}>Withdraw my objection</button></>}
      </>}
      <button disabled={!me} onClick={() => act("Recording the consent outcome", t => G.finishCouncilConsent(issue.id,t), { risk:"irreversible", key:`consent-finish:${issue.id}`, confirm:"Record the outcome after the deadline, preserving every objection?" })}>Record outcome after deadline</button>
    </>}
  </div>;
}
