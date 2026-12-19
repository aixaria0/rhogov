import { useEffect, useState } from "preact/hooks";
import { newSealNonce, sealedDigest, sealedPhase } from "../chain/sealed-council";
import type { Issue } from "../chain/gov";
import { gov, myAddr } from "../state";
import { act, useAsync } from "./kit";

type PrivateIdea = { nonce: string; payload: string };

function readLocalSeal(key: string): PrivateIdea | null {
  try {
    const item = JSON.parse(localStorage.getItem(key) ?? "null") as PrivateIdea | null;
    return item && /^[0-9a-f]{32}$/.test(item.nonce) && typeof item.payload === "string" ? item : null;
  } catch { return null; }
}

export function SealedCouncilControls({ issue, initialEmpty, payload }: { issue: Issue; initialEmpty: boolean; payload: string | null }) {
  const G = gov.value!;
  const me = myAddr.value ?? "";
  const round = issue.sealed;
  const active = !!round && !round.closed;
  const supports = useAsync(() => issue.by === me && initialEmpty && !round ? G.supportsSealedRounds() : Promise.resolve(false), [G.c.issue, issue.id, me, initialEmpty, !!round]);
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try { const h = (await G.node.status()).latestBlockNumber; if (live) setHeight(h); }
      catch { if (live) setHeight(undefined); }
      finally { reading = false; }
    };
    void read();
    const clock = setInterval(read, 2000);
    return () => { live = false; clearInterval(clock); };
  }, [G.c.node, issue.id, active]);

  if (!round) {
    return supports.data && issue.status === "open" ? <div>
      <button onClick={() => act("Opening a sealed first round", t => G.sealedRound(issue.id, "start", [newSealNonce(), 20, 20], t),
        { risk: "consequential", key: `seal-start:${issue.id}`, confirm: "Open a sealed first round with 20 blocks to commit and 20 to reveal?" })}>Start sealed first round</button>
    </div> : null;
  }
  if (round.closed) return <p class="muted small">Sealed first round finished.</p>;
  const phase = height === undefined ? undefined : sealedPhase(round, height);
  const key = "rhogov:sealed:" + JSON.stringify([G.c.node, G.c.issue, issue.id, round.nonce, me]);
  const local = readLocalSeal(key);
  const committed = Object.hasOwn(round.commits, me);
  const revealed = Object.hasOwn(round.reveals, me);
  const withdrawn = round.withdrawn.includes(me);
  const commit = () => act("Sealing your contribution", async t => {
    if (!payload || payload.length > 2048) throw new Error("Enter a contribution of up to 2,048 characters.");
    const entry = readLocalSeal(key) ?? { nonce: newSealNonce(), payload };
    if (entry.payload !== payload) throw new Error("Retry with the contribution already saved in this browser.");
    const hash = sealedDigest(issue.id, round.nonce, me, entry.nonce, entry.payload);
    localStorage.setItem(key, JSON.stringify(entry));
    return G.sealedRound(issue.id, "commit", [hash], t);
  }, { risk: "consequential", key: `seal-commit:${issue.id}`, done: "Commitment recorded. The contribution stays in this browser until you reveal it." });
  const reveal = () => act("Publishing your sealed contribution", async t => {
    const tip = (await G.node.status()).latestBlockNumber;
    if (tip === undefined || sealedPhase(round, tip) !== "reveal") throw new Error("Wait for the reveal window to open on the node.");
    const entry = readLocalSeal(key);
    if (!entry || sealedDigest(issue.id, round.nonce, me, entry.nonce, entry.payload) !== round.commits[me]) {
      throw new Error("This browser has no local contribution matching the commitment.");
    }
    const result = await G.sealedRound(issue.id, "reveal", [entry.nonce, entry.payload], t);
    localStorage.removeItem(key);
    return result;
  }, { risk: "consequential", key: `seal-reveal:${issue.id}`, confirm: "Reveal your contribution publicly on chain?" });
  return (
    <div class="callout small stack" aria-label="Sealed first round">
      <b>Sealed first round{phase ? ` · ${phase}` : " · reading block height"}</b>
      <span>Commit until block {round.commitUntil}. Reveal until block {round.revealUntil}. You can abstain.</span>
      <span>{Object.keys(round.commits).length} commitments · {Object.keys(round.reveals).length} reveals</span>
      <div class="row">
        {phase === "commit" && issue.voters.includes(me) && !committed && <button disabled={!payload} onClick={commit}>Seal my contribution</button>}
        {phase === "reveal" && committed && !revealed && !withdrawn && <button disabled={!local} onClick={reveal}>Reveal my contribution</button>}
        {(phase === "commit" || phase === "reveal") && committed && !revealed && !withdrawn &&
          <button onClick={() => act("Withdrawing your sealed commitment", async t => {
            const result = await G.sealedRound(issue.id, "withdraw", [], t); localStorage.removeItem(key); return result;
          }, { risk: "consequential", key: `seal-withdraw:${issue.id}` })}>Withdraw</button>}
        {phase === "finish" && me && <button onClick={() => act("Finishing the sealed round", t => G.sealedRound(issue.id, "finish", [], t),
          { risk: "routine", key: `seal-finish:${issue.id}` })}>Finish sealed round</button>}
      </div>
      {phase === "reveal" && committed && !revealed && !withdrawn && !local && <span>Open the browser where you sealed your contribution to reveal it.</span>}
    </div>
  );
}
