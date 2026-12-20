// votes.tsx — issues: create, cast (approval or ranked), and see the node's weighted result.
import { useEffect, useState } from "preact/hooks";
import { type Gov, type Group, type Issue, type Outcome, isMemberOf, makeId, q, qList, qSet, readRecord } from "../chain/gov";
import { gov, myAddr } from "../state";
import { DelegateModal, learnFrom } from "./groups";
import { aboutIssueId, isCouncilId } from "../chain/council";
import { Addr, Info, Loading, Modal, PLAIN, act, go, nameOf, useAsync } from "./kit";
import { Markdown } from "./markdown";
import { loadIssueScreen, needsCharterIssueView } from "./issue-route";
import { readSelectedCharterArchive, type CharterArchiveInput } from "./charter-archive-input";
import { readRhoGovCharterAuditAt } from "../chain/charter-v2-pinned-audit.js";
import TESTNET_RELEASE from "../chain/releases/testnet.json" with { type: "json" };
import { WikiImport, WikiIssuePanel } from "./fedwiki";
import { wikiIssueId, wikiOpenCall, readWikiAttachment, saveWikiSnapshot, wikiProposalDefaults, type ImportedWiki } from "../fedwiki-io";
import type { WikiIssueDocument } from "../fedwiki";

/** Long enough for a page of context; every character is stored on chain and costs phlo. */
const ABOUT_MAX = 5000;

const STATUS: Record<Issue["status"], [string, string]> = {
  open: ["Voting open", "accent"],
  locked: ["Paused", "warn"],
  closed: ["Closed", ""],
};

const ordinaryIssueHref = (gid: string, iid: string) => `/v/${encodeURIComponent(gid)}/${encodeURIComponent(iid)}`;
export const issueHref = (gid: string, iid: string) =>
  isCouncilId(gid) ? `/c/${encodeURIComponent(gid)}/d/${encodeURIComponent(iid)}` : ordinaryIssueHref(gid, iid);

export function IssueCard({ i, g }: { i: Issue; g?: Group }) {
  if (needsCharterIssueView(i.title, i.id)) {
    // Charter cards never present a plain Issue/4 winner or solicit generic votes.
    return (
      <div class="card click" onClick={() => go(ordinaryIssueHref(i.gid, i.id))}>
        <div class="row between">
          <h3 style={{ margin: 0 }}>Charter proposal</h3>
          <span class="badge warn">Pending verification</span>
        </div>
        <small class="muted">{g?.name ?? i.gid}</small>
      </div>
    );
  }
  const me = myAddr.value;
  const voted = !!me && !!i.ballots[me];
  const onRoll = !!me && (i.voters.includes(me) || i.guests.includes(me));
  const recorded = Object.values(i.results)[0];
  return (
    <div class="card click" onClick={() => go(issueHref(i.gid, i.id))}>
      <div class="row between">
        <h3 style={{ margin: 0 }}>{i.title}</h3>
        <span class={`badge ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span>
      </div>
      <div class="row small muted" style={{ marginTop: ".3rem" }}>
        {g && <span>{g.name}</span>}
        <span>{i.mode === "ranked" ? "Ranked choice" : "Approval"}</span>
        <span>{Object.keys(i.ballots).length}/{i.voters.length} voted</span>
        {i.status === "open" && onRoll && (voted ? <span class="badge accent">You voted</span> : <span class="badge warn">Your vote is needed</span>)}
        {i.status === "closed" && typeof recorded === "string" && <span>Result: <b>{recorded}</b></span>}
      </div>
    </div>
  );
}

export function NewIssueModal({ g, onClose }: { g: Group; onClose: () => void }) {
  const G = gov.value!;
  const [title, setTitle] = useState("");
  const [about, setAbout] = useState("");
  const [opts, setOpts] = useState<string[]>(["", ""]);
  const [mode, setMode] = useState<"approval" | "ranked">("approval");
  const [wiki, setWiki] = useState<ImportedWiki | null>(null);
  const [wikiBusy, setWikiBusy] = useState(false);
  const clean = [...new Set(opts.map((o) => o.trim()).filter(Boolean))];
  const reservedTitle = needsCharterIssueView(title.trim());
  const ok = !wikiBusy && title.trim() && !reservedTitle && clean.length >= 2 && about.length <= ABOUT_MAX;
  const create = async () => {
    if (!ok) return;
    const iid = makeId(title);
    onClose();
    const roll = g.members.map((m) => m.addr);
    // The description rides in the same deploy, as the title of `<iid>.about` (README, "stored as").
    if (wiki) saveWikiSnapshot(wiki);
    const r = await act(`Opening “${title.trim()}”`, (t) => about.trim() || wiki
      ? G.batch("issue", [
        ["open", [q(iid), q(g.id), q(title.trim()), q(mode), qList(clean), qSet(roll)]],
        ...(about.trim() ? [["open", [q(aboutIssueId(iid)), q(g.id), q(about.trim()), q("about"), "[]", qSet([])]] as [string, string[]]] : []),
        ...(wiki ? [wikiOpenCall(iid, g.id, wiki.document)] : []),
      ], t)
      : G.openIssue(iid, g.id, title.trim(), mode, clean, roll, t), {
      risk: "consequential", key: `openIssue:${iid}`, done: "The vote is open.",
    });
    if (r) go(issueHref(g.id, iid));
  };
  return (
    <Modal title="New vote" onClose={onClose}
      actions={<><button onClick={onClose}>Cancel</button><button class="primary" disabled={!ok} onClick={create}>Open vote</button></>}>
      <div class="stack">
        <label class="field">Question<input autoFocus value={title} placeholder="e.g. Which venue for the spring meetup?" onInput={(e) => setTitle((e.target as HTMLInputElement).value)} /></label>
        {reservedTitle && <p class="warn small">This title is reserved for a charter proposal, not an ordinary vote.</p>}
        <label class="field">Description <span class="muted small">(optional)</span>
          <span class="hint">Background, links, what people need to know. **bold**, *italic*, lists and https links work. It's stored on chain with the vote, in plain text anyone can read, and it can't be edited once the vote is open.</span>
          <textarea rows={5} value={about} onInput={(e) => setAbout((e.target as HTMLTextAreaElement).value)} />
          {about.length > ABOUT_MAX && <span class="badge warn">{about.length - ABOUT_MAX} characters over the {ABOUT_MAX} limit.</span>}
          {about.trim() && <details class="small"><summary>Preview</summary><Markdown text={about} /></details>}
        </label>
        <WikiImport onBusy={setWikiBusy} onChange={doc => { setWiki(doc); if (doc) { setTitle(old => wikiProposalDefaults(old, [], doc.page).title); setOpts(old => wikiProposalDefaults("", old, doc.page).options); } }} />
        <div class="field"><b>Options</b>
          {opts.map((o, k) => (
            <div class="row">
              <input class="grow" value={o} placeholder={`Option ${k + 1}`} onInput={(e) => setOpts(opts.map((x, j) => (j === k ? (e.target as HTMLInputElement).value : x)))} />
              {opts.length > 2 && <button class="ghost" aria-label="Remove option" onClick={() => setOpts(opts.filter((_, j) => j !== k))}>✕</button>}
            </div>
          ))}
          <div><button class="ghost" onClick={() => setOpts([...opts, ""])}>＋ Add option</button></div>
        </div>
        <div class="stack">
          <label class={`choice ${mode === "approval" ? "on" : ""}`}><input type="radio" checked={mode === "approval"} onChange={() => setMode("approval")} />
            <div><b>Approval</b><div class="muted small">Tick every option you're happy with. Most approval wins.</div></div></label>
          <label class={`choice ${mode === "ranked" ? "on" : ""}`}><input type="radio" checked={mode === "ranked"} onChange={() => setMode("ranked")} />
            <div><b>Ranked choice</b><div class="muted small">Put options in order of preference. Instant-runoff picks the winner.</div></div></label>
        </div>
        <p class="muted small">All {g.members.length} current members can vote, and so can anyone who joins before the first ballot: they're added when you next look at the vote. Anyone can suggest more options while voting is open.</p>
      </div>
    </Modal>
  );
}

// --- the issue page --------------------------------------------------------------

export function IssueScreen({ gid, iid }: { gid: string; iid: string }) {
  const G = gov.value!;
  // Do not retain the previous route's generic action panel while identifying this record.
  const key = JSON.stringify([G.c.node, G.c.chain, G.c.group, G.c.issue, gid, iid]);
  return <IssueRoute key={key} G={G} gid={gid} iid={iid} />;
}

function IssueRoute({ G, gid, iid }: { G: Gov; gid: string; iid: string }) {
  const a = useAsync(async () => {
    const view = await loadIssueScreen(G, gid, iid);
    if (view.kind === "ordinary") learnFrom([view.g], { community: G.c, addr: myAddr.value ?? "" });
    if (view.kind !== "ordinary") return view;
    const side = await G.issue(wikiIssueId(iid)).catch(() => null);
    return { ...view, wiki: readWikiAttachment(view.i, side) };
  }, [G.c.issue, gid, iid]);
  return (
    <Loading a={a}>{() => {
      const view = a.data!;
      if (view.kind === "charter") return <CharterIssueView key={view.i.title} i={view.i} version={view.version} G={G} gid={gid} />;
      if (view.kind === "missing") return <div class="empty">This vote doesn't exist. <a href="#/groups">Back to groups</a></div>;
      return <IssueView i={view.i} g={view.g} out={view.out} about={view.about} wiki={view.wiki} />;
    }}</Loading>
  );
}

function CharterIssueView({ G, gid, i, version }: { G: Gov; gid: string; i: Issue; version: "v2" | "unsupported" }) {
  return (
    <section class="card">
      <div class="row between">
        <h1 style={{ margin: 0 }}>Charter proposal</h1>
        <span class="badge warn">Pending verification</span>
      </div>
      <dl>
        <dt>Proposal</dt><dd><code>{i.id}</code></dd>
        <dt>Observed Issue/4 phase</dt><dd>{STATUS[i.status]?.[0] ?? "Unavailable"}</dd>
      </dl>
      {version === "v2" ? <PinnedCharterDiagnostic G={G} gid={gid} i={i} />
        : <p>This charter reference version cannot be verified on this page.</p>}
      <p class="muted">This view is read-only. It does not run the ordinary vote tally, change the roll, accept ballots or record a result.</p>
      <a href="#/groups">Back to groups</a>
    </section>
  );
}

type PinnedCharterAudit = Awaited<ReturnType<typeof readRhoGovCharterAuditAt>>;
const CHARTER_V2_TITLE = "qos/charter-ref/2:";
const PIN_HASH = /^[a-f0-9]{64}$/;
const DIAGNOSTIC_TEXT = {
  majority: "The approval weight meets this rule at the selected block.",
  "no-majority": "The approval weight does not meet this rule at the selected block.",
  "no-quorum": "Turnout does not meet the signed quorum at the selected block.",
  indeterminate: "The selected observation does not resolve this rule.",
} as const;

function charterArchiveLocator(i: Issue, gid: string): { charterHash: string; locator: string } {
  const charterHash = /^success-charter-([a-f0-9]{64})$/.exec(i.id)?.[1];
  if (!charterHash || i.gid !== gid || !i.title.startsWith(CHARTER_V2_TITLE) || i.title.length > 4096) {
    throw new Error("Proposal or group does not match the selected charter.");
  }
  let reference: { hash?: unknown; locator?: unknown } | null;
  try {
    reference = JSON.parse(decodeURIComponent(i.title.slice(CHARTER_V2_TITLE.length)));
  } catch {
    throw new Error("The charter reference is unreadable.");
  }
  if (!reference || reference.hash !== charterHash || typeof reference.locator !== "string" ||
      !/^urn:sha256:[a-f0-9]{64}$/.test(reference.locator)) {
    throw new Error("The charter reference does not specify the exact signed archive.");
  }
  return { charterHash, locator: reference.locator };
}

function PinnedCharterDiagnostic({ G, gid, i }: { G: Gov; gid: string; i: Issue }) {
  // Only the already selected community can supply genesis and contract URIs.
  const { node, chain, group, issue } = G.c;
  const genesisHash = chain?.toLowerCase() ?? "";
  const pinnedTestnet = node.replace(/\/+$/, "") === TESTNET_RELEASE.endpoint &&
    genesisHash === TESTNET_RELEASE.genesisBlockHash;
  const [networkId, setNetworkId] = useState(pinnedTestnet ? TESTNET_RELEASE.networkId : "");
  const [shardId, setShardId] = useState(pinnedTestnet ? TESTNET_RELEASE.shardId : "");
  const [blockHash, setBlockHash] = useState("");
  const [archiveSource, setArchiveSource] = useState<CharterArchiveInput["kind"]>("browser");
  const [pastedArchive, setPastedArchive] = useState("");
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [running, setRunning] = useState(false);
  const [checked, setChecked] = useState<PinnedCharterAudit | null>(null);
  const [notice, setNotice] = useState("");
  const chainPinned = PIN_HASH.test(genesisHash);
  const ready = chainPinned && !!networkId.trim() && !!shardId.trim() &&
    PIN_HASH.test(blockHash.trim().toLowerCase()) &&
    (archiveSource === "browser" || (archiveSource === "paste" ? !!pastedArchive : !!archiveFile));

  async function checkSelectedBlock() {
    if (running || !ready) return;
    setChecked(null);
    setNotice("");
    const source: CharterArchiveInput | null = archiveSource === "browser" ? { kind: "browser" } :
      archiveSource === "paste" ? { kind: "paste", text: pastedArchive } :
      archiveFile ? { kind: "file", file: archiveFile } : null;
    if (!source) return;
    setRunning(true);
    try {
      let reference: ReturnType<typeof charterArchiveLocator>;
      let artifact: unknown;
      try {
        reference = charterArchiveLocator(i, gid);
        artifact = await readSelectedCharterArchive(reference.locator, source);
      } catch (e) {
        setNotice(e instanceof Error ? e.message : "The signed archive could not be read.");
        return;
      }
      try {
        setChecked(await readRhoGovCharterAuditAt({
          nodeUrl: node, networkId: networkId.trim(), shardId: shardId.trim(), genesisHash,
          blockHash: blockHash.trim().toLowerCase(), groupUri: group, issueUri: issue,
          groupId: gid, charterHash: reference.charterHash,
        }, artifact));
      } catch {
        setNotice("The selected chain, block or signed evidence could not be verified. No diagnostic or result was recorded.");
      }
    } finally {
      setRunning(false);
    }
  }

  const finding = checked?.diagnostic?.finding;
  const rule = checked && "rule" in checked ? checked.rule : undefined;
  const reason = checked && "reason" in checked && typeof checked.reason === "string" ? checked.reason : "";
  return (
    <div class="stack">
      <h2>Check a pinned block</h2>
      <p class="muted">Uses the exact signed V2 archive and the selected community only. This check cannot verify the room’s wallet-to-anchor binding, historical opening membership, close-time weights or finality.</p>
      {!chainPinned ? <p class="warn">The selected community has no saved genesis pin. Verification remains pending.</p> : (
        <form class="stack" onSubmit={(e) => { e.preventDefault(); void checkSelectedBlock(); }}>
          <label class="field">Signed archive
            <select value={archiveSource} disabled={running} onChange={(e) => {
              const kind = e.currentTarget.value;
              if (kind !== "browser" && kind !== "paste" && kind !== "file") return;
              setArchiveSource(kind); setPastedArchive(""); setArchiveFile(null); setChecked(null); setNotice("");
            }}>
              <option value="browser">Existing browser archive</option>
              <option value="paste">Paste canonical JSON</option>
              <option value="file">Open local JSON file</option>
            </select>
          </label>
          {archiveSource === "paste" && <label class="field">Exact canonical archive JSON
            <textarea rows={5} value={pastedArchive} spellcheck={false} disabled={running}
              onInput={(e) => { setPastedArchive(e.currentTarget.value); setChecked(null); setNotice(""); }} />
          </label>}
          {archiveSource === "file" && <label class="field">Exact signed JSON archive (up to 5 MiB)
            <input type="file" accept=".json,application/json,text/plain" disabled={running}
              onChange={(e) => { setArchiveFile(e.currentTarget.files?.[0] ?? null); setChecked(null); setNotice(""); }} />
          </label>}
          {archiveSource !== "browser" && <p class="muted">The input stays in this tab; it is not uploaded or stored.</p>}
          <label class="field">Network ID<input value={networkId} disabled={running} onInput={(e) => { setNetworkId(e.currentTarget.value); setChecked(null); setNotice(""); }} /></label>
          <label class="field">Shard ID<input value={shardId} disabled={running} onInput={(e) => { setShardId(e.currentTarget.value); setChecked(null); setNotice(""); }} /></label>
          <label class="field">Selected block hash<input value={blockHash} disabled={running} spellcheck={false} onInput={(e) => { setBlockHash(e.currentTarget.value); setChecked(null); setNotice(""); }} /></label>
          <button type="submit" disabled={!ready || running}>{running ? "Checking…" : "Check signed policy"}</button>
        </form>
      )}
      <div aria-live="polite">
        {notice && <p class="warn">{notice}</p>}
        {checked && <>
          <p>{checked.ruleVerified
            ? "Archived wallet signatures match the Group/4 roles observed at this block."
            : "The signed rule could not be authenticated against the selected observation."}</p>
          {rule && <p>Signed rule: <code>{rule.id}</code>{rule.settings.quorum &&
            ` (quorum ${rule.settings.quorum.numerator}/${rule.settings.quorum.denominator})`}.</p>}
          {finding && <p><b>Read-only diagnostic:</b> {DIAGNOSTIC_TEXT[finding]}</p>}
          {reason && <p class="muted">{reason}</p>}
          <p class="muted">This is a check of the selected block’s state, not a charter decision.</p>
        </>}
      </div>
    </div>
  );
}

/** Roll top-ups this tab has already sent, by issue and newcomers, so a failed one isn't retried on every refresh. */
const toppedUp = new Set<string>();

function IssueView({ i, g, out, about, wiki }: { i: Issue; g: Group; out: Outcome; about: string; wiki: WikiIssueDocument | null }) {
  const G = gov.value!;
  const me = myAddr.value;
  const onRoll = !!me && (i.voters.includes(me) || i.guests.includes(me));
  const isOpener = me === i.by;
  // Issue/4 logs every roll change with the ballots already cast (quantum-os#244).
  const lateRoll = i.rollLog.filter((e) => e.ballotsBefore > 0);
  const member = isMemberOf(g, me);
  const missing = g.members.map((m) => m.addr).filter((a) => !i.voters.includes(a));
  const unvoted = Object.keys(i.ballots).length === 0;
  // The roll follows the group until the first ballot (#6). Only the opener can set it
  // (Issue contract), so their visit is when it catches up. Once anyone has voted, a
  // change shows publicly as "changed after voting began", so it waits for a press.
  const topUp = isOpener && i.status === "open" && unvoted && missing.length > 0 ? `${i.id}:${missing.join(",")}` : "";
  useEffect(() => {
    if (!topUp || toppedUp.has(topUp)) return;
    toppedUp.add(topUp);
    const n = missing.length, who = n === 1 ? nameOf(missing[0]) : `${n} new members`;
    act(`Adding ${who} to the vote`, (t) => G.setRoll(i.id, [...new Set([...i.voters, ...missing])], t), {
      risk: "consequential",
      key: `setRoll:${i.id}`,
      done: `${who} joined ${g.name} before anyone voted, so they can vote now.`,
    });
  }, [topUp]);
  const [delegating, setDelegating] = useState(false);
  const [adding, setAdding] = useState("");
  const topicDelegate = me ? g.topic[i.id]?.[me] : undefined;
  const standingDelegate = me ? g.deleg[me] : undefined;

  const closeAndRecord = async () => {
    const closed = await act("Closing the vote", (t) => G.close(i.id, t), {
      risk: "irreversible",
      key: `close:${i.id}`,
      confirm: "Close voting? No more ballots can be cast. The node's tally will be recorded as the result under your name.",
      done: "Voting closed.",
    });
    if (closed) {
      // Record what the node said, and the weights it said it over, rather than the
      // winner alone. Trust, disputes and delegations keep moving after a vote closes
      // (only the ballots freeze), so a record that gets compared against the live
      // tally later starts reading as wrong with nobody having touched it (RT-13).
      const weights = Object.entries(out.weights);
      const term = `{"winner": ${out.winner ? q(out.winner) : "Nil"}, "weight": ${weights.reduce((x, [, w]) => x + w, 0)}, "ballots": ${Object.keys(out.ballots).length}, "weights": {${weights.map(([a, w]) => `${q(a)}: ${w}`).join(", ")}}}`;
      await act("Recording the result", (t) => G.proposeTerm(i.id, term, t), {
        risk: "irreversible",
        key: `propose:${i.id}`,
        confirm: false, // the close above already asked, and it names both consequences
        done: out.winner ? `Recorded: ${out.winner}` : "Recorded: no winner.",
      });
    }
  };

  return (
    <div>
      <div class="topline"><span class="crumbs"><a href="#/groups">Groups</a> › <a href={`#/g/${encodeURIComponent(g.id)}`}>{g.name}</a> ›</span></div>
      <div class="row between">
        <h1 style={{ margin: 0 }}>{i.title}</h1>
        <span class={`badge ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span>
      </div>
      <div class="row small muted" style={{ margin: ".4rem 0 1rem" }}>
        <span>Opened by {nameOf(i.by)}</span>
        <span>· {i.mode === "ranked" ? "Ranked choice" : "Approval voting"}</span>
        <span>· {Object.keys(i.ballots).length} of {i.voters.length} voted</span>
      </div>
      {about && <div class="card soft" style={{ marginBottom: "1rem" }}><Markdown text={about} /></div>}
      <WikiIssuePanel key={G.c.issue + ":" + i.id + ":" + (wiki?.contentHash ?? "")} issue={i} background={about} document={wiki} />
      {lateRoll.length > 0 && (
        <div class="callout warn small" style={{ marginBottom: "1rem" }}>
          Who may vote was changed {lateRoll.length === 1 ? "once" : `${lateRoll.length} times`} after voting began
          (last: {lateRoll[lateRoll.length - 1].voters} voters, with {lateRoll[lateRoll.length - 1].ballotsBefore} ballot{lateRoll[lateRoll.length - 1].ballotsBefore === 1 ? "" : "s"} already cast).
          The vote's contract logs every change publicly, so this is the full record.
        </div>
      )}

      <div class="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
        <div class="card">
          <h2>{i.status === "open" ? (me && i.ballots[me] ? "Your vote (you can change it)" : "Cast your vote") : "Ballot"}</h2>
          {i.status === "open" && onRoll && (
            <p class="small muted">
              Your ballot weighs <b>{out.weights[me] ?? 0}</b>
              {out.trustActive
                ? " — one for you, plus the trust this group gives you, plus anyone who handed you their vote."
                : " — one each, for now. The first time anyone rates another member, the group switches to weighing each vote by its trust."}
            </p>
          )}
          {i.status !== "open" ? <p class="muted">Voting is {i.status === "closed" ? "closed" : "paused"}.</p>
            : !me ? <p class="muted">Set up your identity to vote.</p>
            : !onRoll ? (
              <div class="callout warn small">
                {member ? (unvoted
                  ? <>You joined {g.name} after this vote opened. Nobody has voted yet, so you'll be added the next time {nameOf(i.by)}, who opened it, looks at it.</>
                  : <>You joined {g.name} after this vote opened, so it isn't open to you yet. {nameOf(i.by)} can add you to it.</>)
                  : <>Only members of {g.name} can vote. <a href={`#/g/${encodeURIComponent(g.id)}`}>Join the group</a> first.</>}
              </div>
            ) : <Ballot i={i} />}
          {i.status === "open" && onRoll && (
            <div class="small muted" style={{ marginTop: ".9rem" }}>
              {me && i.ballots[me] ? "Your direct vote overrides any delegation."
                : topicDelegate ? <>Until you vote, {nameOf(topicDelegate)} carries your vote here.</>
                : standingDelegate ? <>Until you vote, {nameOf(standingDelegate)} (your delegate) carries your vote.</>
                : "If you don't vote and haven't delegated, your weight goes unused."}
              {" "}<button class="ghost small" onClick={() => setDelegating(true)}>{topicDelegate ? "Hand it to someone else" : PLAIN.delegateThisVote}</button>
              {topicDelegate && <button class="ghost small" onClick={() => act("Removing delegation for this vote", (t) => G.undelegate(g.id, i.id, t), { risk: "routine", key: `undelegate:${g.id}:${i.id}` })}>Remove</button>}
            </div>
          )}
        </div>

        <Results i={i} out={out} />
      </div>

      {i.status === "open" && member && (
        <div class="section card soft">
          <div class="row">
            <input class="grow" placeholder="Suggest another option" value={adding} onInput={(e) => setAdding((e.target as HTMLInputElement).value)} />
            <button disabled={!adding.trim() || i.options.includes(adding.trim())} onClick={() => { const o = adding.trim(); setAdding(""); act(`Adding “${o}”`, (t) => G.addOption(i.id, o, t), { risk: "routine", key: `addOption:${i.id}:${o}` }); }}>Add option</button>
          </div>
        </div>
      )}

      {isOpener && i.status !== "closed" && (
        <div class="section card">
          <h3>You opened this vote</h3>
          <div class="row">
            {missing.length > 0 && <button onClick={() => act("Adding members to the vote", (t) => G.setRoll(i.id, g.members.map((m) => m.addr), t), {
              risk: "consequential",
              key: `setRoll:${i.id}`,
              confirm: `Add ${missing.length} member${missing.length > 1 ? "s" : ""} to this vote? This replaces who may vote on it. Ballots already cast are not re-weighed, and who may vote can be changed again while the vote is open.`,
              done: `${missing.length} new member${missing.length > 1 ? "s" : ""} can now vote.`,
            })}>Add {missing.length} new member{missing.length > 1 ? "s" : ""} to the vote</button>}
            <button class="primary" onClick={closeAndRecord}>Close voting and record result</button>
          </div>
        </div>
      )}
      {delegating && <DelegateModal g={g} issueId={i.id} issueTitle={i.title} onClose={() => setDelegating(false)} />}
    </div>
  );
}

export function Ballot({ i }: { i: Issue }) {
  const G = gov.value!;
  const me = myAddr.value!;
  const prior = i.ballots[me] ?? [];
  const [picked, setPicked] = useState<string[]>(prior);
  const changed = JSON.stringify(picked) !== JSON.stringify(prior);
  const submit = () => act(prior.length ? "Changing your vote" : "Casting your vote", (t) => G.cast(i.id, picked, t), { risk: "consequential", key: `cast:${i.id}`, done: "Your ballot is on chain." });

  if (i.mode === "approval") {
    return (
      <div class="stack">
        <span class="muted small">Tick every option you'd be happy with.</span>
        {i.options.map((o) => {
          const on = picked.includes(o);
          return (
            <label class={`choice ${on ? "on" : ""}`}>
              <input type="checkbox" checked={on} onChange={() => setPicked(on ? picked.filter((x) => x !== o) : [...picked, o])} />
              <b>{o}</b>
            </label>
          );
        })}
        <div><button class="primary" disabled={!picked.length || !changed} onClick={submit}>{prior.length ? "Update my vote" : "Vote"}</button></div>
      </div>
    );
  }
  const rest = i.options.filter((o) => !picked.includes(o));
  const move = (k: number, d: number) => { const n = [...picked]; [n[k], n[k + d]] = [n[k + d], n[k]]; setPicked(n); };
  return (
    <div class="stack">
      <span class="muted small">Pick options in order of preference — first is your favourite. You don't have to rank them all.</span>
      <div class="rank">
        {picked.map((o, k) => (
          <div class="r">
            <span class="pos">{k + 1}</span><span class="grow">{o}</span>
            <button class="ghost small" aria-label="Move up" disabled={k === 0} onClick={() => move(k, -1)}>↑</button>
            <button class="ghost small" aria-label="Move down" disabled={k === picked.length - 1} onClick={() => move(k, 1)}>↓</button>
            <button class="ghost small" aria-label="Remove" onClick={() => setPicked(picked.filter((x) => x !== o))}>✕</button>
          </div>
        ))}
        {rest.map((o) => (
          <div class="r off">
            <span class="pos">–</span><span class="grow">{o}</span>
            <button class="small" onClick={() => setPicked([...picked, o])}>Rank {picked.length + 1}{["st", "nd", "rd"][picked.length] ?? "th"}</button>
          </div>
        ))}
      </div>
      <div><button class="primary" disabled={!picked.length || !changed} onClick={submit}>{prior.length ? "Update my vote" : "Vote"}</button></div>
    </div>
  );
}

function Results({ i, out }: { i: Issue; out: Outcome }) {
  // Per-option bars are shown for orientation; the WINNER is the node's own
  // rho:gov:tally over the same ballots and weights.
  const score: Record<string, number> = Object.fromEntries(i.options.map((o) => [o, 0]));
  for (const [voter, choices] of Object.entries(out.ballots)) {
    const w = out.weights[voter] ?? 0;
    if (out.mode === "ranked") { if (choices[0] in score) score[choices[0]] += w; }
    else for (const c of choices) if (c in score) score[c] += w;
  }
  const total = Object.values(out.weights).reduce((x, y) => x + y, 0);
  const max = Math.max(1, ...Object.values(score));
  const voters = Object.keys(out.ballots);
  const recorded = Object.entries(i.results);
  return (
    <div class="card">
      <h2>{i.status === "closed" ? "Result" : "Standing so far"}</h2>
      {!voters.length ? <p class="muted">No ballots yet.</p> : (
        <>
          {out.winner && <div class="callout" style={{ marginBottom: ".8rem" }}>{i.status === "closed" ? "Winner" : "Leading"}: <b>{out.winner}</b> <span class="muted small">— tallied by the node</span></div>}
          {i.options.map((o) => (
            <div class={`result ${o === out.winner ? "win" : ""}`}>
              <span class="opt">{o}</span>
              <div class="bar"><span style={{ width: `${(100 * score[o]) / max}%` }} /></div>
              <span class="small muted">{score[o]}</span>
            </div>
          ))}
          <p class="small muted">{out.mode === "ranked" ? "For orientation: the bars show weighted first preferences, and the winner and the Leading/Winner line above come from the node's instant runoff — so the longest bar need not be the winner." : "For orientation: the bars show weighted approvals."} Total weight cast: {total}.</p>
        </>
      )}
      <details>
        <summary>Who voted, and with what weight</summary>
        <div class="list small" style={{ marginTop: ".4rem" }}>
          {voters.map((v) => (
            <div class="item"><span class="grow"><Addr addr={v} avatar={false} /></span><span class="muted">{out.ballots[v].join(" › ")}</span><b>×{out.weights[v] ?? 0}</b></div>
          ))}
        </div>
        <p class="small muted">Ballots are public on chain. A weight includes every member whose vote was delegated to this voter{out.trustActive ? ", and each member counts 1 + their trust level" : ""}.</p>
      </details>
      {recorded.length > 0 && (
        <div class="small" style={{ marginTop: ".8rem" }}>
          {recorded.map(([by, r]) => {
            const rec = readRecord(r);
            return (
              <div>
                Recorded by {nameOf(by)}: <b>{rec.winner ?? "no winner"}</b>{" "}
                {rec.frozen
                  ? <span class="muted">— the node's tally at the moment it closed{rec.ballots !== undefined ? `, over ${rec.ballots} ballot${rec.ballots === 1 ? "" : "s"} weighing ${rec.weight ?? 0}` : ""}</span>
                  : <span class="muted">— recorded before rhogov kept the weights it was taken over</span>}
                {rec.winner === out.winner
                  ? <span class="badge accent">matches the node's tally</span>
                  : <span class="badge warn">the node's tally reads differently now</span>}
              </div>
            );
          })}
          {recorded.some(([, r]) => readRecord(r).winner !== out.winner) && (
            <p class="muted" style={{ marginTop: ".4rem" }}>
              A difference here is not evidence of tampering. Only the ballots freeze when a vote closes; trust, disputes and delegations keep moving, so the node's tally can read differently later with nobody having touched the record. The record is the node's answer at the moment it closed, over the weights kept with it, and that is what decided.
            </p>
          )}
        </div>
      )}
      <Info title="How the node counts these votes">
        Nobody counts these votes by hand — not the opener, not this app. The ballots, delegations and trust ratings are public facts in the Group and Issue contracts, and this page asks the node to run its built-in functions over them (<span class="mono">trustLevels → censure → resolveWeights → tally</span>). Anyone can repeat the same query and must get the same answer. A recorded result is a claim by whoever recorded it: closing a vote records the node's answer and the weights it was taken over, so the record can be checked against the weights on chain rather than against whatever the tally says today.
      </Info>
    </div>
  );
}
