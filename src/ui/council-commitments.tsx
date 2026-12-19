import { useState } from "preact/hooks";
import type { Issue } from "../chain/gov";
import { newSealNonce } from "../chain/sealed-council";
import { gov, myAddr } from "../state";
import { Addr, act, useAsync } from "./kit";

export function CouncilCommitments({ issue, actions, canOffer }: { issue: Issue; actions: string[]; canOffer: boolean }) {
  const G = gov.value!;
  const me = myAddr.value ?? "";
  const support = useAsync(() => G.supportsCouncilCommitments(), [G.c.node, G.c.issue]);
  const [index, setIndex] = useState(0);
  const [other, setOther] = useState("");
  const executor = other.trim() || me;
  if (!support.data || issue.status !== "closed") return null;
  const commitments = issue.commitments ?? [];
  const activeOffer = commitments.some(c => c.index === index && c.member === me && c.status === "active");
  return <div class="stack small" aria-label="Voluntary action commitments">
    <h3>Voluntary action commitments</h3>
    <p class="muted">Opt in to a specific action. You can withdraw until the named executor records use of your commitment.</p>
    {commitments.map(c => <div class="item" key={c.token}>
      <div class="grow"><b>{c.action}</b><div><Addr addr={c.member} avatar={false} /> · {c.status} · executor <Addr addr={c.executor} avatar={false} /></div></div>
      {c.status === "active" && c.member === me && <button onClick={() => act("Withdrawing your commitment",
        t => G.handleCouncilCommitment(issue.id, "withdraw", c.token, t),
        { risk: "consequential", key: `withdraw-commitment:${issue.id}:${c.token}` })}>Withdraw</button>}
      {c.status === "active" && c.executor === me && <button onClick={() => act("Recording use of this commitment",
        t => G.handleCouncilCommitment(issue.id, "use", c.token, t),
        { risk: "consequential", key: `use-commitment:${issue.id}:${c.token}`, confirm: `Record use of the commitment for “${c.action}”?` })}>Record use</button>}
    </div>)}
    {canOffer && issue.voters.includes(me) && <div class="row">
      <label class="field">Action
        <select value={index} onChange={e => setIndex(Number(e.currentTarget.value))}>
          {actions.slice(0, 64).map((action, k) => <option value={k} key={k}>{action}</option>)}
        </select>
      </label>
      <label class="field">Executor REV address (optional)
        <input value={other} placeholder="Your signing key" onInput={e => setOther(e.currentTarget.value)} />
      </label>
      <button disabled={activeOffer || !actions[index]} onClick={() => act("Opting in to a Council action",
        t => G.offerCouncilCommitment(issue.id, index, newSealNonce(), executor, t),
        { risk: "consequential", key: `offer-commitment:${issue.id}:${index}`, confirm: `Commit to “${actions[index]}” with ${executor} as executor?` })}>Opt in</button>
    </div>}
  </div>;
}
