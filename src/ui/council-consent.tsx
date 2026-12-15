import { useState } from "preact/hooks";
import type { Issue } from "../chain/gov";
import { consentStatus, type ConsentResponseKind } from "../chain/council-consent";
import { gov, myAddr } from "../state";
import { Addr, PersonField, act, useAsync } from "./kit";

export function CouncilConsentPanel({ issue, canStart, canFreeze }: { issue: Issue; canStart: boolean; canFreeze: boolean }) {
  const G = gov.value!;
  const me = myAddr.value ?? "";
  const support = useAsync(() => G.supportsConsentArgsPolicy(), [G.c.node, G.c.issue]);
  const policySupport = useAsync(() => G.supportsConsentCombinedPolicy(), [G.c.node, G.c.issue]);
  const block = useAsync(() => G.node.status(), [G.c.issue, issue.id]);
  const [index, setIndex] = useState(0);
  const [blocks, setBlocks] = useState(20);
  const [reason, setReason] = useState("");
  const [freezeArgs, setFreezeArgs] = useState(false);
  const [openRoll, setOpenRoll] = useState(false);
  const [reobject, setReobject] = useState(false);
  const [admit, setAdmit] = useState<string | null>(null);
  const r = issue.consent;
  if (!r) {
    if (!support.data || !canStart || Object.keys(issue.ballots).length || issue.guests.length || !issue.voters.length || issue.voters.length > 128) return null;
    return <div class="section card">
      <h3>Alternative: reasoned consent</h3>
      <p class="muted small">Instead of approval voting, choose one proposal and a fixed objection window. The proposal freezes. The electorate is frozen unless you explicitly select an open roll. Silence or abstention never creates a commitment.</p>
      <label class="field">Proposal<select value={index} onChange={e => setIndex(Number(e.currentTarget.value))}>{issue.options.slice(0,64).map((o,i) => <option value={i} key={i}>{o}</option>)}</select></label>
      <label class="field">Window (blocks)<input type="number" min={1} max={100} value={blocks} onInput={e => setBlocks(Number(e.currentTarget.value))} /></label>
      <label class="field"><span><input type="checkbox" checked={freezeArgs} disabled={!canFreeze && !freezeArgs} onChange={e => setFreezeArgs(e.currentTarget.checked)} /> Lock the arguments board until the consent outcome is recorded</span></label>
      <p class="muted small">Otherwise discussion can continue. If a matching board exists, its opening public arguments are committed either way.</p>
      {policySupport.data === true && <details>
        <summary>Optional consent policy</summary>
        <label><input type="checkbox" checked={openRoll} onChange={e => setOpenRoll(e.currentTarget.checked)} /> Allow the opener to add eligible signers before the deadline</label>
        <p class="muted small">Additions are public and permanent for this round; this is not a live group-membership check.</p>
        <label><input type="checkbox" checked={reobject} onChange={e => setReobject(e.currentTarget.checked)} /> Allow a signer to object again after resolution or withdrawal</label>
      </details>}
      <button disabled={(freezeArgs && !canFreeze) || !issue.options[index] || !Number.isInteger(blocks) || blocks < 1 || blocks > 100 ||
        !!support.error || ((openRoll || reobject) && (policySupport.data !== true || !!policySupport.error))}
        onClick={() => act("Opening consent window", t => openRoll || reobject
          ? G.startCouncilConsentCombined(issue.id,index,blocks,{version:"consent-policy/1",rollPolicy:openRoll?"open":"frozen",reobject,freezeArgs},t)
          : G.startCouncilConsent(issue.id,index,blocks,t,freezeArgs),
          { risk:"consequential", key:`consent-start:${issue.id}`,
            confirm:`Freeze this proposal and replace approval voting? Electorate: ${openRoll?"append-only open":"frozen"}; repeated objections: ${reobject?"allowed":"final after resolution or withdrawal"}; arguments board: ${freezeArgs?"temporarily locked":"discussion open"}.` })}>Open consent window</button>
    </div>;
  }
  const status = consentStatus(r, me);
  const expired = (block.data?.latestBlockNumber ?? -1) >= r.until;
  const knownPolicy = r.policy !== null;
  const mayReobject = r.policy?.reobject === true && (status === "resolve" || status === "withdraw");
  const respond = (op: ConsentResponseKind) => act("Recording consent response", t => G.respondCouncilConsent(issue.id,op,op === "abstain" ? "" : reason,t), { risk:"consequential", key:`consent:${issue.id}:${op}` });
  return <div class="section card" aria-label="Reasoned consent">
    <h2>{r.closed ? "Consent decision of record" : "Reasoned consent"}</h2>
    <p><b>{r.proposal}</b></p>
    <p>{r.outcome === "safe-enough-to-try" ? "Safe enough to try — no standing objection" : r.outcome === "objection-outstanding" ? "Not accepted — objection outstanding" : `Objection window closes at block ${r.until}`}</p>
    <p class="muted small">{r.closed && r.responded !== undefined ? r.responded : r.roll.filter(m => r.responses[m]).length} of {r.closed && r.eligible !== undefined ? r.eligible : r.roll.length} responded. Abstentions count as responses. Silence is not a vote. No personal commitments are created by this instrument.</p>
    {knownPolicy && r.freezeArgs !== undefined && <p class="small">Arguments policy: {r.freezeArgs ? (r.closed ? "Lock released after outcome" : "Locked until outcome is recorded") : "Discussion stays open"}.</p>}
    {r.argsAt?.status === "recorded" && <p class="muted small">Opening snapshot: {r.argsAt.count} public arguments. <span class="mono" title={r.argsAt.hash}>{r.argsAt.hash?.slice(0,12)}…</span></p>}
    {r.argsAt && r.argsAt.status !== "recorded" && <p class="muted small">Opening snapshot: {r.argsAt.status}.</p>}
    {r.policy === null ? <p class="callout warn">Unsupported recorded consent policy. Use a compatible client to respond.</p> :
      <p class="muted small">Electorate: {r.policy?.rollPolicy === "open" ? "append-only open" : "frozen"} · Re-objection: {r.policy?.reobject ? "allowed" : "final"}</p>}
    {r.openingRoll && <p class="small">Opening electorate: {r.openingRoll.length}; effective electorate: {r.roll.length}.</p>}
    {!!r.rollHistory?.length && <><h3>Electorate additions</h3>{r.rollHistory.map(entry => <p key={entry.seq}><Addr addr={entry.member} avatar={false} /> admitted by <Addr addr={entry.author} avatar={false} /> · block {entry.height}</p>)}</>}
    {!r.closed && !expired && knownPolicy && r.policy?.rollPolicy === "open" && me === issue.by && policySupport.data === true &&
      <div><PersonField label="Add an eligible signer" onChange={setAdmit} />
        <button disabled={!admit || r.roll.includes(admit) || r.roll.length >= 128 || !!policySupport.error}
          onClick={() => admit && act("Admitting a consent signer", t => G.enrollCouncilConsent(issue.id,admit,t),
            {risk:"consequential",key:`consent-enroll:${issue.id}`,confirm:`Add ${admit} to this round's electorate? This admission is permanent for the round.`})}>Add signer</button>
      </div>}
    <h3>Outstanding objections</h3>
    {Object.keys(r.standing).length ? Object.entries(r.standing).map(([m, text]) => <p key={m}><Addr addr={m} avatar={false} />: {text}</p>) : <p class="muted">None recorded.</p>}
    <h3>Response history</h3>
    {r.history.map((entry,i) => <p key={i}><Addr addr={entry.author} avatar={false} /> · {entry.kind} · block {entry.height}{entry.reason && `: ${entry.reason}`}</p>)}
    {!r.closed && <>
      <p class="small">Your status: {status}</p>
      {!expired && me && knownPolicy && (status === "silent" || status === "abstain" || status === "object" || mayReobject) && <>
        <label class="field">Reason<textarea value={reason} onInput={e => setReason(e.currentTarget.value)} /></label>
        {status !== "object" && <button disabled={!reason.trim()} onClick={() => respond("object")}>Raise objection</button>}
        {status === "silent" && <button onClick={() => respond("abstain")}>Abstain</button>}
        {status === "object" && <><button disabled={!reason.trim()} onClick={() => respond("resolve")}>Resolve my objection</button><button onClick={() => respond("withdraw")}>Withdraw my objection</button></>}
      </>}
      <button disabled={!me || !knownPolicy} onClick={() => act("Recording the consent outcome", t => G.finishCouncilConsent(issue.id,t), { risk:"irreversible", key:`consent-finish:${issue.id}`, confirm:"Record the outcome after the deadline, preserving every objection?" })}>Record outcome after deadline</button>
    </>}
  </div>;
}
