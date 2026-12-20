// groups.tsx — the groups directory and a group's page (members, trust, delegation, votes).
import { useState } from "preact/hooks";
import { type Community, type Group, type Issue, type Standing, asksId, isMemberOf, isPending, makeId, membershipStatus, pendingOf, q, qSet } from "../chain/gov";
import { chainReset, displayName, forgetMembership, gov, learnGroups, learnNames, liveGenesis, myAddr, nodeBase } from "../state";
import { resolveBrowserCharterPin, type BrowserCharterScope } from "../chain/charter-v2-browser.js";
import { Addr, Info, Loading, Modal, PLAIN, PersonField, Trust, act, go, href, nameOf, route, useAsync, usePeopleFilter } from "./kit";
import { IssueCard, NewIssueModal } from "./votes";
import { CharterHandoffModal } from "./charter-handoff";
import { COUNCIL_PREFIX, isAuxIssue } from "../chain/council";

/** The contract labels a group's creator with the group's own name; that is not a person's name. */
export const memberLabel = (g: Group, addr: string) => {
  const m = g.members.find((x) => x.addr === addr);
  return m && m.label && m.label !== g.name ? m.label : "";
};
export const learnFrom = (
  gs: Group[],
  scope?: { community: Community; addr: string },
  all?: { ids: string[]; unreadable?: string[] },
) => {
  learnGroups(gs, scope, all);
  learnNames(gs.flatMap((g) => g.members.map((m) => ({ addr: m.addr, label: memberLabel(g, m.addr) }))));
};

// --- directory ---------------------------------------------------------------

export function GroupsScreen() {
  const G = gov.value!;
  // Councils and their chambers live under Councils; plain groups here.
  const a = useAsync(async () => {
    const r = await G.groupsRead();
    learnFrom(r.groups, { community: G.c, addr: myAddr.value ?? "" }, r);
    return r.groups.filter((g) => !g.id.startsWith(COUNCIL_PREFIX));
  }, [G.c.group]);
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <div class="row between">
        <h1>Groups</h1>
        <button class="primary" onClick={() => setCreating(true)}>＋ New group</button>
      </div>
      <p class="muted">A group is a set of members who vote together, delegate to each other and vouch for each other.</p>
      <Loading a={a}>{() => {
        const mine = a.data!.filter((g) => isMemberOf(g, myAddr.value));
        const others = a.data!.filter((g) => !isMemberOf(g, myAddr.value));
        return (
          <>
            <div class="section">
              <h2>Your groups</h2>
              {mine.length ? <div class="grid">{mine.map((g) => <GroupCard g={g} />)}</div>
                : <div class="card soft empty">You're not in any group yet. Join one below, or start one.</div>}
            </div>
            {others.length > 0 && (
              <div class="section">
                <h2>Other groups in this community</h2>
                <div class="grid">{others.map((g) => <GroupCard g={g} />)}</div>
              </div>
            )}
          </>
        );
      }}</Loading>
      {creating && <NewGroupModal onClose={() => setCreating(false)} />}
    </div>
  );
}

function GroupCard({ g }: { g: Group }) {
  const me = myAddr.value;
  const status = membershipStatus(g, me);
  return (
    <div class="card click" onClick={() => go(`/g/${encodeURIComponent(g.id)}`)}>
      <div class="row between"><h3>{g.name}</h3>{g.policy === "invite" ? <span class="badge">Invite only</span> : <span class="badge accent">Open</span>}</div>
      <div class="muted small">{g.members.length} member{g.members.length === 1 ? "" : "s"}{status === "admin" ? " · you're an admin" : ""}</div>
      {status === "invited" && <div style={{ marginTop: ".5rem" }}><span class="badge warn">You're invited</span></div>}
      {status === "asked" && <div style={{ marginTop: ".5rem" }}><span class="badge">You asked to join</span></div>}
      {status === "admin" && pendingOf(g).length > 0 && <div style={{ marginTop: ".5rem" }}><span class="badge warn">{pendingOf(g).length} asking to join</span></div>}
    </div>
  );
}

function NewGroupModal({ onClose }: { onClose: () => void }) {
  const G = gov.value!;
  const [name, setName] = useState("");
  const [policy, setPolicy] = useState<"open" | "invite">("open");
  const create = async () => {
    const gid = makeId(name);
    onClose();
    const term = G.preview("group", "create", [JSON.stringify(gid), JSON.stringify(name), JSON.stringify(policy)]);
    const r = await act(`Creating “${name}”`, (t) => G.createGroup(gid, name.trim(), policy, t),
      { risk: "consequential", key: term, done: "Group created. You're its first admin." });
    if (r) go(`/g/${encodeURIComponent(gid)}`);
  };
  return (
    <Modal title="New group" onClose={onClose}
      actions={<><button onClick={onClose}>Cancel</button><button class="primary" disabled={!name.trim()} onClick={create}>Create group</button></>}>
      <div class="stack">
        <label class="field">Name<input autoFocus value={name} placeholder="e.g. Budget committee" onInput={(e) => setName((e.target as HTMLInputElement).value)} /></label>
        <div class="stack">
          <label class={`choice ${policy === "open" ? "on" : ""}`}><input type="radio" checked={policy === "open"} onChange={() => setPolicy("open")} />
            <div><b>Open</b><div class="muted small">Anyone in the community can join.</div></div></label>
          <label class={`choice ${policy === "invite" ? "on" : ""}`}><input type="radio" checked={policy === "invite"} onChange={() => setPolicy("invite")} />
            <div><b>Invite only</b><div class="muted small">Admins invite people by address; invitees join when they're ready.</div></div></label>
        </div>
        <p class="muted small">You become the group's first admin. Admins start with the highest trust level, which is where all trust in the group flows from.</p>
      </div>
    </Modal>
  );
}

// --- a group's page --------------------------------------------------------------

export function GroupScreen({ gid, tab = "votes" }: { gid: string; tab?: string }) {
  const G = gov.value!;
  const a = useAsync(async () => {
    const [g, st, all] = await Promise.all([G.group(gid), G.standing(gid), G.issues(gid)]);
    const issues = all.filter((i) => !isAuxIssue(i.id));
    if (g) learnFrom([g], { community: G.c, addr: myAddr.value ?? "" });
    else forgetMembership(gid);
    return { g, st, issues };
  }, [G.c.group, gid]);
  const me = myAddr.value;
  return (
    <Loading a={a}>{() => {
      const { g, st, issues } = a.data!;
      if (!g) return <div class="empty">This group doesn't exist in this community. <a href="#/groups">See all groups</a></div>;
      const member = isMemberOf(g, me);
      const setTab = (t: string) => go(`/g/${encodeURIComponent(gid)}/${t}`);
      return (
        <div>
          <div class="topline"><span class="crumbs"><a href="#/groups">Groups</a> ›</span></div>
          <div class="row between">
            <div>
              <h1>{g.name}</h1>
              <div class="row small muted">
                {g.policy === "invite" ? <span class="badge">Invite only</span> : <span class="badge accent">Open</span>}
                <span>{g.members.length} member{g.members.length === 1 ? "" : "s"}</span>
                {membershipStatus(g, me) === "admin" && <span class="badge accent">You're an admin</span>}
                {me && st.discredited.includes(me) && <span class="badge danger">You've been censured</span>}
              </div>
            </div>
            {!member && <JoinButton g={g} />}
          </div>
          <div class="tabs" role="tablist">
            {[["votes", `Votes (${issues.length})`], ["members", "Members"], ["about", "About"]].map(([k, l]) => (
              <button role="tab" class={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>
          {tab === "members" ? <Members g={g} st={st} /> : tab === "about" ? <About g={g} /> : <Votes g={g} issues={issues} member={member} />}
        </div>
      );
    }}</Loading>
  );
}

export function JoinButton({ g }: { g: Group }) {
  const G = gov.value!;
  const me = myAddr.value;
  const can = g.policy === "open" || (!!me && g.invited.includes(me));
  if (!can) {
    // Invite-only: ask, and the admins see the request (pendingOf) and approve it.
    if (isPending(g, me)) return <span class="badge">You asked to join · waiting for an admin to approve</span>;
    const ask = () => act(`Asking to join ${g.name}`, (t) => G.askToJoin(g.id, displayName.value, t), {
      risk: "consequential",
      key: `ask:${g.id}`,
      done: `Asked. ${g.name}'s admins see your request and can let you in; you'll see “You're invited” here when they do.`,
    });
    return <button class="primary" onClick={ask} title="Your address goes on this group's request list, which anyone can read.">Ask to join</button>;
  }
  const join = () => {
    const term = G.preview("group", "join", [JSON.stringify(g.id), JSON.stringify(displayName.value)]);
    // Joining takes you off the request list too, in the same deploy.
    const asked = !!me && g.asked.includes(me);
    return act(`Joining ${g.name}`, (t) => asked
      ? G.batch("group", [["join", [q(g.id), q(displayName.value || "member")]], ["leave", [q(asksId(g.id))]]], t)
      : G.join(g.id, displayName.value || "member", t),
      { risk: "consequential", key: term, done: `You're a member of ${g.name}.` });
  };
  return <><button class="primary" onClick={join}>Join group</button><DeclineInvitation g={g} /></>;
}

export function DeclineInvitation({ g }: { g: Group }) {
  const G = gov.value!;
  const me = myAddr.value;
  const supported = useAsync(() => G.supportsVoluntaryExit(), [G]).data === true;
  if (!supported || !me || !g.invited.includes(me) || isMemberOf(g, me)) return null;
  return <button onClick={() => act(`Declining the invitation to ${g.name}`, t => G.declineInvitation(g.id, t),
    { risk: "consequential", key: `decline:${g.id}`, done: "Invitation declined." })}>Decline invitation</button>;
}

function Votes({ g, issues, member }: { g: Group; issues: Issue[]; member: boolean }) {
  const G = gov.value!;
  const wallet = myAddr.value;
  const admin = membershipStatus(g, wallet) === "admin";
  const [creating, setCreating] = useState(false);
  const [charter, setCharter] = useState<string | null>(null);
  const target = JSON.stringify([G.c.node, G.c.chain, G.c.group, G.c.issue, g.id, wallet]);
  const current = () => {
    const { parts } = route.value;
    return gov.value === G && myAddr.value === wallet &&
      parts[0] === "g" && parts[1] === g.id && (parts[2] ?? "votes") === "votes";
  };
  const publicationScope = (): BrowserCharterScope | null => {
    if (!wallet || !current() || chainReset.value || !G.c.chain) return null;
    const genesis = liveGenesis.value[nodeBase(G.c.node)];
    if (!genesis) return null;
    return {node:G.c.node,genesis:G.c.chain,liveGenesis:genesis,groupUri:G.c.group,
      issueUri:G.c.issue,groupId:g.id,wallet};
  };
  const canPublish = admin && !!resolveBrowserCharterPin(publicationScope());
  const open = issues.filter((i) => i.status !== "closed").reverse();
  const closed = issues.filter((i) => i.status === "closed").reverse();
  return (
    <div class="stack">
      <div class="row between">
        <span class="muted">Members propose questions; everyone the vote is open to can vote; the node counts.</span>
        <div class="row wrap">
          {admin && <button onClick={() => setCharter(target)}>Preview signed charter</button>}
          {member && <button class="primary" onClick={() => setCreating(true)}>＋ New vote</button>}
        </div>
      </div>
      {!issues.length && <div class="card soft empty">No votes yet.{member ? " Start one with “New vote”." : ""}</div>}
      {open.map((i) => <IssueCard i={i} g={g} />)}
      {closed.length > 0 && <><h3 class="section">Closed</h3>{closed.map((i) => <IssueCard i={i} g={g} />)}</>}
      {creating && <NewIssueModal g={g} onClose={() => setCreating(false)} />}
      {admin && charter === target && <CharterHandoffModal key={target}
        groupId={g.id} groupName={g.name} current={current}
        preview={artifact => G.previewSuccessCharterV2(artifact)}
        submit={canPublish ? (artifact, plan, review) => G.publishReviewedSuccessCharterV2(artifact, plan, publicationScope, review) : undefined}
        onClose={() => setCharter(null)} />}
    </div>
  );
}

// --- members, trust, delegation, censure --------------------------------------------

/** Whether this community runs Group/4 + Issue/4 (uninvite, last-admin guard, roll log). False until known. */
export function useV4(): boolean {
  const G = gov.value;
  return useAsync(() => (G ? G.hasV4Contracts() : Promise.resolve(false)), [G]).data === true;
}

const LEVELS = ["No trust", "A little", "Some", "Solid", "Strong", "Full (admin)"];

function Members({ g, st }: { g: Group; st: Standing }) {
  const G = gov.value!;
  const me = myAddr.value;
  const member = isMemberOf(g, me);
  const admin = membershipStatus(g, me) === "admin";
  const myLevel = me ? st.levels[me] ?? 0 : 0;
  const myDelegate = me ? g.deleg[me] : undefined;
  // Delegations made for one particular vote, which the group view never showed: they
  // were only visible on the vote's own page, so a member could not tell they had any.
  const perIssue = me ? Object.values(g.topic ?? {}).filter((byAddr) => byAddr[me]).length : 0;
  const [rating, setRating] = useState<string | null>(null);
  const [delegating, setDelegating] = useState(false);
  const [inviting, setInviting] = useState(false);
  const v4 = useV4();
  const censuredByMe = (addr: string) => !!me && (g.censures[me] ?? []).includes(addr);
  const censureCount = (addr: string) => Object.values(g.censures).filter((ts) => ts.includes(addr)).length;
  const ranked = [...g.members].sort((x, y) => (st.levels[y.addr] ?? 0) - (st.levels[x.addr] ?? 0) || x.addr.localeCompare(y.addr));
  const find = usePeopleFilter(ranked.map((m) => m.addr), "Find a member by name…");
  const sorted = find.matches.map((a) => ranked.find((m) => m.addr === a)!);
  return (
    <div class="stack">
      {member && (
        <div class="card soft">
          <div class="row between">
            <div>
              <b>Your vote</b>
              <div class="small">
                {myDelegate ? <>When you don't vote yourself, your vote goes to <Addr addr={myDelegate} avatar={false} />.</> : "You vote for yourself. You can hand your vote to someone you trust when you don't vote."}
              </div>
            </div>
            <div class="row">
              <button onClick={() => setDelegating(true)}>{myDelegate ? "Hand it to someone else" : PLAIN.delegate}</button>
              {myDelegate && <button class="ghost" onClick={() => act("Taking your vote back", (t) => G.undelegate(g.id, null, t), { risk: "routine", key: `undelegate:${g.id}:standing`, done: "You vote for yourself again." })}>Take it back</button>}
            </div>
          </div>
          {perIssue > 0 && (
            <div class="small muted" style={{ marginTop: ".4rem" }}>
              You've also handed your vote on {perIssue} particular vote{perIssue > 1 ? "s" : ""}. Each one is shown on that vote's page, where you can change it or take it back.
            </div>
          )}
          <div class="small muted" style={{ marginTop: ".5rem" }}>
            Your trust level: <Trust level={myLevel} /> {myLevel}/5{!st.trustActive && " · trust weighting starts once anyone rates a member"}
          </div>
        </div>
      )}
      <AskingToJoin g={g} admin={admin} />
      <div class="row between">
        <h2 style={{ margin: 0 }}>{g.members.length} member{g.members.length === 1 ? "" : "s"}</h2>
        {admin && <button onClick={() => setInviting(true)}>Invite someone</button>}
      </div>
      {g.members.length > 5 && find.box}
      <div class="card" style={{ padding: ".3rem 1rem" }}>
        <div class="list">
          {sorted.map((m) => {
            const lvl = st.levels[m.addr] ?? 0;
            const disc = st.discredited.includes(m.addr);
            const self = m.addr === me;
            const delegators = Object.entries(g.deleg).filter(([, to]) => to === m.addr).length;
            return (
              <div class="item">
                <div class="grow stack" style={{ gap: ".2rem" }}>
                  <div class="row"><Addr addr={m.addr} />
                    {m.role === "admin" && <span class="badge accent">admin</span>}
                    {disc && <span class="badge danger">censured</span>}
                    {!disc && censureCount(m.addr) > 0 && <span class="badge warn">{censureCount(m.addr)} censure{censureCount(m.addr) > 1 ? "s" : ""}</span>}
                  </div>
                  <div class="row small muted">
                    <Trust level={lvl} /> <span>{LEVELS[lvl]}</span>
                    {g.deleg[m.addr] && <span>· votes via {nameOf(g.deleg[m.addr])}</span>}
                    {delegators > 0 && <span>· carries {delegators} delegated vote{delegators > 1 ? "s" : ""}</span>}
                  </div>
                </div>
                {member && !self && (
                  <div class="row">
                    <button class="small" onClick={() => setRating(m.addr)}>Rate{g.ratings[me!]?.[m.addr] !== undefined ? ` (${g.ratings[me!][m.addr]})` : ""}</button>
                    <button class={`small ${censuredByMe(m.addr) ? "" : "danger"}`}
                      title={myLevel < lvl ? "Censures count only from members at or above this member's trust level" : ""}
                      onClick={() => {
                        const on = !censuredByMe(m.addr);
                        act(on ? `Censuring ${nameOf(m.addr)}` : "Withdrawing censure", (t) => G.censure(g.id, m.addr, on, t), {
                          risk: on ? "consequential" : "routine",
                          key: `censure:${g.id}:${m.addr}`,
                          confirm: on ? `Censure ${nameOf(m.addr)}? A censure says their trust is undeserved. If two-thirds of members at or above their level agree, their trust drops to 0 and those who vouched for them lose the trust they staked.` : false,
                        });
                      }}>{censuredByMe(m.addr) ? PLAIN.uncensure : PLAIN.censure}</button>
                    {admin && (
                      <button class="small ghost" onClick={() => act(m.role === "admin" ? "Removing admin" : "Making admin",
                        (t) => G.setRole(g.id, m.addr, m.role === "admin" ? "member" : "admin", t), {
                          risk: "consequential",
                          key: `setRole:${g.id}:${m.addr}`,
                          confirm: m.role === "admin"
                            ? `Remove admin from ${nameOf(m.addr)}? Admins hold the top trust level, so this lowers their voting weight to 1, and lowers it for anyone they vouch for. If they are the last admin, nobody can invite or promote afterwards.`
                            : `Make ${nameOf(m.addr)} an admin? Admins hold the top trust level, so this raises their voting weight to 6.`,
                        })}>{m.role === "admin" ? "Remove admin" : "Make admin"}</button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {g.invited.length > 0 && <div class="small muted">Invited, not joined yet: {g.invited.map((a) => (
        <span class="row" style={{ display: "inline-flex", marginRight: ".6rem" }}><Addr addr={a} avatar={false} />
          {admin && v4 && <button class="small ghost" title="Take the invitation back. It leaves the group's current state; the deploy that made it stays in the chain's history."
            onClick={() => act(`Withdrawing ${nameOf(a)}'s invitation`, (t) => G.uninvite(g.id, a, t), { risk: "consequential", key: `uninvite:${g.id}:${a}`, done: "Invitation withdrawn." })}>Withdraw</button>}
        </span>))}</div>}
      <Info title="How trust and delegation work in this group">
        <p><b>Trust</b> starts with the admins (level 5) and flows down: a rating you give can be at most one below your own level, so two members nobody trusts can't vouch each other up. The node computes everyone's level with its <span class="mono">rho:gov:trustLevels</span> function; each member's vote weighs <b>1 + their level</b>. Until anyone rates anyone, every vote weighs 1.</p>
        <p><b>Delegation</b> is liquid: if you don't vote, your weight passes to your delegate — and on to theirs if they don't vote either. Voting yourself always overrides it. Loops abstain.</p>
        <p><b>Censure</b> is accountability: when at least two-thirds (and at least two) of the members at or above someone's level censure them, their trust drops to 0 and everyone who vouched for them loses what they staked.</p>
      </Info>
      {rating && <RateModal g={g} addr={rating} myLevel={myLevel} onClose={() => setRating(null)} />}
      {delegating && <DelegateModal g={g} issueId={null} onClose={() => setDelegating(false)} />}
      {inviting && <InviteModal g={g} onClose={() => setInviting(false)} />}
    </div>
  );
}

/** People who asked to join and wait for an admin (pendingOf). Admins approve each one. */
function AskingToJoin({ g, admin }: { g: Group; admin: boolean }) {
  const [approving, setApproving] = useState<string | null>(null);
  const pending = pendingOf(g);
  if (!pending.length) return null;
  return (
    <div class="card stack">
      <b>Asking to join ({pending.length})</b>
      <p class="small muted">{admin ? "Approve each person you recognise. Approving invites them and, if you choose, says how much you trust them, in one step; they then join." : "An admin of this group approves each request."}</p>
      {pending.map((p) => (
        <div class="row between wrap" style={{ borderTop: "1px solid var(--line)", paddingTop: ".5rem" }}>
          <span><Addr addr={p} /> <span class="badge">Pending approval</span></span>
          {admin && <button class="small primary" onClick={() => setApproving(p)}>Approve…</button>}
        </div>
      ))}
      {approving && <ApproveModal addr={approving} groups={[g]} onClose={() => setApproving(null)} />}
    </div>
  );
}

/**
 * Let someone in, in one step: for each chosen group, invite them where it's
 * invite-only and you're an admin, and rate them where you're a member (both
 * in ONE group deploy); then, optionally, put them on the open votes' rolls
 * (one issue deploy). `rolls` names those votes, for a council.
 */
export function ApproveModal({ addr, groups, preselect, rolls, onClose }: {
  addr: string; groups: Group[]; preselect?: string[]; onClose: () => void;
  rolls?: { issues: Issue[]; what: string };
}) {
  const G = gov.value!;
  const me = myAddr.value!;
  const st = useAsync(async () => Object.fromEntries(await Promise.all(groups.filter((g) => isMemberOf(g, me)).map(async (g) =>
    [g.id, (await G.standing(g.id).catch(() => null))?.levels[me] ?? 0] as const))), [addr]);
  const isIn = (g: Group) => isMemberOf(g, addr);
  const needsInvite = (g: Group) => g.policy === "invite" && !isIn(g) && !g.invited.includes(addr);
  const canInvite = (g: Group) => g.admins.includes(me);
  const usable = (g: Group) => !needsInvite(g) || canInvite(g);
  const [sel, setSel] = useState<string[]>(() => groups.filter((g) => usable(g) && (isIn(g) || g.asked.includes(addr) || preselect?.includes(g.id))).map((g) => g.id));
  const chosen = groups.filter((g) => sel.includes(g.id));
  const ratable = chosen.filter((g) => isMemberOf(g, me));
  const myLevels = ratable.map((g) => st.data?.[g.id] ?? 0);
  const cap = myLevels.length ? Math.max(0, Math.min(...myLevels) - 1) : 0;
  const [level, setLevel] = useState<number | null>(null);
  const lv = level ?? Math.min(3, cap);
  const openRolls = (rolls?.issues ?? []).filter((i) => i.status !== "closed" && !i.voters.includes(addr));
  const [addRolls, setAddRolls] = useState(true);
  const inviting = chosen.filter(needsInvite);
  const voted = openRolls.some((i) => Object.keys(i.ballots).length > 0);
  const who = nameOf(addr);
  const approve = async () => {
    onClose();
    const calls: [string, string[]][] = [
      ...inviting.map((g) => ["invite", [q(g.id), q(addr)]] as [string, string[]]),
      ...(lv > 0 ? ratable.map((g) => ["rate", [q(g.id), q(addr), String(lv)]] as [string, string[]]) : []),
    ];
    if (calls.length) {
      const r = await act(`Approving ${who}`, (t) => G.batch("group", calls, t), {
        risk: inviting.length ? "irreversible" : "consequential",
        key: `approve:${addr}:${sel.join(",")}`,
        done: inviting.length ? `${who} is approved: they'll see an invitation to join ${inviting.map((g) => g.name).join(", ")}.` : `${who} is approved.`,
      });
      if (r === undefined) return;
    }
    if (rolls && addRolls && openRolls.length) {
      await act(`Adding ${who} to ${rolls.what}`, (t) => G.batch("issue", openRolls.map((i) => ["setRoll", [q(i.id), qSet([...i.voters, addr])]] as [string, string[]]), t), {
        risk: "consequential", key: `addToRolls:${openRolls[0].id}:${addr}`, done: `${who} can now take part in ${rolls.what}.`,
      });
    }
  };
  const nothing = !inviting.length && !(lv > 0 && ratable.length) && !(rolls && addRolls && openRolls.length);
  return (
    <Modal title={`Approve ${who}`} onClose={onClose}
      actions={<><button onClick={onClose}>Cancel</button><button class="primary" disabled={nothing} onClick={approve}>Approve</button></>}>
      <div class="stack">
        <div class="field"><b>{groups.length > 1 ? "Stakeholder groups" : "Group"}</b>
          {groups.map((g) => {
            const on = sel.includes(g.id);
            const note = isIn(g) ? "already a member" : g.invited.includes(addr) ? "invited, not joined yet" : g.asked.includes(addr) ? "asked to join" : g.policy === "open" ? "open: they can join it themselves" : "";
            return (
              <label class={`choice ${on ? "on" : ""}`}>
                <input type="checkbox" checked={on} disabled={!usable(g)} onChange={() => setSel(on ? sel.filter((x) => x !== g.id) : [...sel, g.id])} />
                <div><b>{g.name}</b> {g.policy === "invite" && <span class="badge">invite only</span>}
                  <div class="muted small">{!usable(g) ? "Invite-only, and you're not one of its admins." : note}</div></div>
              </label>
            );
          })}
        </div>
        {ratable.length > 0 && (
          <label class="field">How much you trust {who}{ratable.length > 1 ? ` (in ${ratable.map((g) => g.name).join(", ")})` : ""}
            <select value={lv} onChange={(e) => setLevel(Number((e.target as HTMLSelectElement).value))}>
              {LEVELS.map((l, i) => <option value={i}>{i === 0 ? "Don't rate them now" : `${i} — ${l}`}</option>)}
            </select>
            <span class="hint">{cap ? `You can confer up to level ${cap}, one below your own; a higher rating is recorded but capped by the node.` : "Your own trust level is too low to raise anyone, so a rating is recorded but has no effect yet."} A rating weighs every vote in the group, and you can change it later on Members.</span>
          </label>
        )}
        {rolls && openRolls.length > 0 && (
          <label class="row"><input type="checkbox" style={{ width: "auto" }} checked={addRolls} onChange={(e) => setAddRolls((e.target as HTMLInputElement).checked)} />
            Add them to {rolls.what} too, so they can take part{voted ? ". People have already voted there: this changes who may vote while it's under way, and ballots already cast are not re-weighed." : ""}</label>
        )}
        {inviting.length > 0 && <p class="small muted">Inviting writes their address into {inviting.map((g) => g.name).join(" and ")}'s public state, where anyone can read it, and an invitation can't be withdrawn. They then join themselves; until they do, their ballot counts in no group.</p>}
      </div>
    </Modal>
  );
}

export function RateModal({ g, addr, myLevel, onClose }: { g: Group; addr: string; myLevel: number; onClose: () => void }) {
  const G = gov.value!;
  const me = myAddr.value!;
  const current = g.ratings[me]?.[addr];
  const [v, setV] = useState<number>(current ?? Math.max(0, Math.min(3, myLevel - 1)));
  const cap = Math.max(0, myLevel - 1);
  return (
    <Modal title={`How much do you trust ${nameOf(addr)}?`} onClose={onClose}
      actions={<><button onClick={onClose}>Cancel</button><button class="primary" onClick={() => { onClose(); act(`Rating ${nameOf(addr)} ${v}/5`, (t) => G.rate(g.id, addr, v, t), { risk: "consequential", key: `rate:${g.id}:${addr}` }); }}>Save rating</button></>}>
      <div class="stack">
        <p class="small muted">This is how much you vouch for {nameOf(addr)} — it weighs <b>every</b> vote in this group, not only this member's. The first rating anyone gives switches the group from one vote each to 1 + trust level.</p>
        {LEVELS.map((l, i) => (
          <label class={`choice ${v === i ? "on" : ""}`}>
            <input type="radio" checked={v === i} onChange={() => setV(i)} />
            <div class="row grow between"><span><b>{i}</b> — {l}</span><Trust level={i} /></div>
          </label>
        ))}
        <p class="muted small">
          {cap === 0 ? "Your rating is recorded, but it can't raise anyone yet: you can confer at most one level below your own, and your level is " + myLevel + "."
            : `You can confer up to level ${cap} (one below your own ${myLevel}). A higher rating is recorded but capped by the node.`}
        </p>
      </div>
    </Modal>
  );
}

export function DelegateModal({ g, issueId, issueTitle, onClose }: { g: Group; issueId: string | null; issueTitle?: string; onClose: () => void }) {
  const G = gov.value!;
  const me = myAddr.value!;
  const current = issueId ? g.topic[issueId]?.[me] : g.deleg[me];
  const [to, setTo] = useState<string>(current ?? "");
  const pick = usePeopleFilter(g.members.filter((m) => m.addr !== me).map((m) => m.addr));
  const loops = (target: string) => {
    let cur = target; const seen = new Set([me]);
    while (cur) { if (seen.has(cur)) return true; seen.add(cur); cur = (issueId ? g.topic[issueId]?.[cur] : undefined) ?? g.deleg[cur]; }
    return false;
  };
  return (
    <Modal title={issueId ? `Delegate your vote on “${issueTitle}”` : "Delegate your vote"} onClose={onClose}
      actions={<><button onClick={onClose}>Cancel</button><button class="primary" disabled={!to} onClick={() => { onClose(); act(`Delegating to ${nameOf(to)}`, (t) => G.delegate(g.id, to, issueId, t), { risk: "consequential", key: `delegate:${g.id}:${to}:${issueId ?? "standing"}`, done: `${nameOf(to)} now carries your vote${issueId ? " on this issue" : ""}.` }); }}>Delegate</button></>}>
      <p class="muted small">{issueId ? "Only for this vote — it overrides your standing delegate here." : "For every vote in this group where you don't vote yourself."} You can always vote directly instead, and you can take it back any time.</p>
      <div class="stack">
        {g.members.length > 2 && pick.box}
        {pick.matches.map((a) => (
          <label class={`choice ${to === a ? "on" : ""}`}>
            <input type="radio" checked={to === a} onChange={() => setTo(a)} />
            <div class="row grow between"><Addr addr={a} />{loops(a) && <span class="badge warn">would form a loop</span>}</div>
          </label>
        ))}
        {pick.q && !pick.matches.length && <div class="muted small">No member's name starts with “{pick.q.trim()}” (capitals count first).</div>}
        {g.members.length < 2 && <div class="empty">Nobody else is in this group yet.</div>}
      </div>
    </Modal>
  );
}

function InviteModal({ g, onClose }: { g: Group; onClose: () => void }) {
  const G = gov.value!;
  const [addr, setAddr] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);
  const v4 = useV4();
  const already = isMemberOf(g, addr);
  const send = async () => {
    const a = addr!;
    onClose();
    if (g.policy === "invite") await act(`Inviting ${nameOf(a)}`, (t) => G.invite(g.id, a, t), {
      risk: v4 ? "consequential" : "irreversible",
      key: `invite:${g.id}:${a}`,
      done: "Invitation recorded on chain.",
    });
    if (notify) await act(`Sending ${nameOf(a)} the invitation`, (t) => G.send(a, "invite", { gid: g.id, group: g.name, body: `You're invited to join ${g.name}.` }, t), { risk: "routine", key: `send:${a}:invite:${g.id}`, done: "Delivered to their inbox." });
  };
  return (
    <Modal title={`Invite someone to ${g.name}`} onClose={onClose}
      actions={<><button onClick={onClose}>Cancel</button><button class="primary" disabled={!addr || already} onClick={send}>Invite</button></>}>
      <div class="stack">
        <PersonField label="Who" onChange={setAddr} />
        {already && <span class="badge warn">{nameOf(addr!)} is already a member.</span>}
        <label class="row"><input type="checkbox" style={{ width: "auto" }} checked={notify} onChange={(e) => setNotify((e.target as HTMLInputElement).checked)} /> Also send them a message with a link to join</label>
        {v4
          ? <p class="small muted">An invitation writes their address into this group's public state, where anyone can read it. An admin can withdraw it until they join (Members & trust); that removes it from the group's state, but the deploy that made it stays in the chain's history.</p>
          : <p class="small muted">An invitation writes their address into this group's public state, where anyone can read it. It cannot be withdrawn: this community's contracts predate withdrawing invitations, so it stays there until they join, and anyone whose key is lost keeps their invitation published.</p>}
        {g.policy === "open" && <p class="muted small">This group is open, so anyone can already join; the message just lets them know.</p>}
      </div>
    </Modal>
  );
}

function About({ g }: { g: Group }) {
  const G = gov.value!;
  const me = myAddr.value;
  const v4 = useV4();
  const voluntaryExit = useAsync(() => G.supportsVoluntaryExit(), [G]).data === true;
  const [successor, setSuccessor] = useState("");
  const ready = !!me && (g.adminReady ?? []).includes(me);
  const candidates = g.members.filter(m => m.addr !== me && (g.adminReady ?? []).includes(m.addr));
  // The last admin leaving while others remain strands the group: nobody could
  // invite or promote again. Group/4 refuses it; older contracts allow it.
  const strands = !!me && g.admins.length === 1 && g.admins[0] === me && g.members.length > 1;
  return (
    <div class="stack">
      <div class="card">
        <div class="stack small">
          <div><b>Membership:</b> {g.policy === "invite" ? "invite only — admins invite, invitees accept" : "open — anyone in the community can join"}</div>
          <div><b>Admins:</b> {g.admins.map((a) => <span style={{ marginRight: ".6rem" }}><Addr addr={a} avatar={false} /></span>)}</div>
          <div><b>Group id:</b> <span class="mono">{g.id}</span></div>
          <div><b>Stored in:</b> <span class="mono">{G.c.group}</span></div>
        </div>
      </div>
      {voluntaryExit && isMemberOf(g, me) && !g.admins.includes(me!) && <div>
        <button onClick={() => act(ready ? "Withdrawing admin availability" : "Offering to take over as admin",
          t => G.setAdminReady(g.id, !ready, t), { risk: "consequential", key: `admin-ready:${g.id}` })}>
          {ready ? "Withdraw admin availability" : "Offer to take over as admin"}
        </button>
      </div>}
      {isMemberOf(g, me) && (strands && voluntaryExit
        ? <div class="stack">
            <p class="small muted">You're the only admin. Choose a member who has offered to take over. Leaving transfers the role and withdraws your live delegations.</p>
            {candidates.length > 0 && <label class="field">Successor
              <select value={successor} onChange={e => setSuccessor(e.currentTarget.value)}>
                <option value="">Choose a willing member</option>
                {candidates.map(m => <option value={m.addr} key={m.addr}>{nameOf(m.addr)}</option>)}
              </select>
            </label>}
            <div><button class="danger" disabled={!candidates.some(m => m.addr === successor)} onClick={() => act(`Leaving ${g.name}`,
              t => G.leaveWithSuccessor(g.id, successor, t), { risk: "irreversible", key: `leave:${g.id}`,
                confirm: `Make ${nameOf(successor)} an admin and leave ${g.name}?` }).then(r => r !== undefined && go("/groups"))}>Leave group</button></div>
          </div>
        : strands && v4
        ? <div class="stack" style={{ gap: ".3rem" }}><div><button class="danger" disabled>Leave group</button></div>
            <p class="small muted">You're the only admin. Make someone else an admin first (<a href={href("g", g.id, "members")}>Members & trust</a>); the group's contract refuses to let its last admin leave while others remain, because nobody could invite or promote afterwards.</p></div>
        : <div><button class="danger" onClick={() => act(`Leaving ${g.name}`, (t) => G.leave(g.id, t), { risk: "irreversible", key: `leave:${g.id}`,
            confirm: strands
              ? `You're the only admin of ${g.name}. If you leave, nobody can invite or promote anyone in it again. Make someone else an admin first (Members & trust). Leave anyway?`
              : voluntaryExit ? `Leave ${g.name} and withdraw your standing and issue delegations?`
              : `Leave ${g.name}? Your standing delegation in this group is dropped too.` }).then((r) => r !== undefined && go("/groups"))}>Leave group</button></div>)}
      <p class="small"><a href={href("g", g.id, "members")}>Members and trust →</a></p>
    </div>
  );
}
