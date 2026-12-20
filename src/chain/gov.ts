// gov.ts — RGov as a typed API over the three on-chain contracts.
//
// The contracts are quantum-os's rgov-core (Inbox, Group, Issue — vendored in
// ./rgov-core.js). They hold FACTS only: who is a member, who delegated to whom,
// who rated whom, who censured whom, who voted for what. The POLICY — trust
// levels, censure, liquid-democracy weights, the tally — is computed by the
// node's own `rho:gov:*` natives. So every number this UI shows about standing
// or outcome comes from one read-only query the node evaluates
// (`standingProgram`), not from arithmetic in the browser.
//
// Identity is derived on chain from the signing key (rho:rev:address
// "fromDeployerId"), so a write can only ever touch the caller's own row.

import * as core from "./rgov-core.js";
import { opening, archiveCharter, auditVote, frozenRoll } from "./charter-policy.js";
import { observeCharterV2Issue } from "./charter-protocol-v2.js";
import { inspectRhoGovV2ForPreview, planRhoGovV2Preview } from "./success-charter-v2.js";
import { openBrowserReviewedCharter, type BrowserCharterScope, type CharterPreview, type CharterReview } from "./charter-v2-browser.js";
import { proposalId as charterProposalId, encodeCharterTitle,
         verifyCharterSignatures, readCharterIssue, type ExportedCharter, type CharterStatus
       } from "./success-charter";
import { readConsentPolicy, readCombinedConsentPolicy, type CouncilConsent, type ConsentResponseKind, type ConsentEntry, type ConsentPolicy, type ConsentAdmission, type CombinedConsentPolicy, type ArgumentsSnapshot } from "./council-consent";
import { readSealedEstimate, sealedPayload, type SealedRound } from "./sealed-council";
import { revAddressOf } from "./keys";
import { looksLike, nameError } from "./people";
import { RNode, type RhoValue, type Tick } from "./node";

export const q = (s: string) => JSON.stringify(String(s));

/** A write the person declined at the review step. Not a failure: nothing was signed. */
export class ReviewDeclined extends Error {
  constructor() { super("Declined before signing."); this.name = "ReviewDeclined"; }
}

/**
 * Asked before a write signs, with the exact rholang it is about to sign.
 *
 * This lives here, not in the UI, because this is the only place the term exists:
 * it is built and then signed inside one call, so a review that happened any earlier
 * would have no term to show and any later would be a review of something already
 * sent. The review step rides on the write's own progress callback (`Tick.review`,
 * attached by `act()`), not on a module-wide setting, so two writes running at once
 * each get their own review and one finishing never switches off the other's.
 */
async function gate(term: string, t?: Tick): Promise<void> {
  if (t?.review && !(await t.review(term))) throw new ReviewDeclined();
}

/**
 * A recorded result, read back from an Issue's `results`.
 *
 * Closing a vote records the node's answer *and* the weights it was taken over, so the
 * record can be checked against the weights on chain rather than against whatever the
 * live tally says — only the ballots freeze at close, and trust, disputes and
 * delegations keep moving afterwards. Records made before that are a bare winner
 * string; both shapes are understood, and neither is guessed at.
 */
export function readRecord(r: RhoValue): { winner: string | null; weight?: number; ballots?: number; frozen: boolean } {
  if (r && typeof r === "object" && !Array.isArray(r) && "winner" in (r as Record<string, RhoValue>)) {
    const m = r as Record<string, RhoValue>;
    return {
      winner: m.winner == null ? null : String(m.winner),
      weight: typeof m.weight === "number" ? m.weight : undefined,
      ballots: typeof m.ballots === "number" ? m.ballots : undefined,
      frozen: true,
    };
  }
  return { winner: typeof r === "string" ? r : null, frozen: false };
}

/**
 * rgov-core's write and install programs answer on `return` as well as on
 * `rho:rchain:deployId`, expecting a deploy wrapper to bind `return` (quantum-os's
 * /rholang does). We read the deployId answer from deploy-status, so `return`
 * only has to be bound — a free name is refused by the normalizer.
 */
const forDeploy = (term: string) => `new return in {\n${term}\n}`;
export const qList = (xs: string[]) => `[${xs.map(q).join(", ")}]`;
export const qSet = (xs: string[]) => `{${xs.map((x) => `${q(x)}: true`).join(", ")}}`;

export interface Community {
  /** What people call it. Local label; not on chain. */
  name: string;
  node: string;
  /** The genesis block hash of the chain it was installed on, once known (#89). */
  chain?: string;
  inbox: string;
  group: string;
  issue: string;
}

export interface Member { addr: string; role: "admin" | "member"; label: string }

export interface Group {
  id: string;
  name: string;
  policy: "open" | "invite";
  admins: string[];
  adminReady?: string[];
  members: Member[];
  invited: string[];
  /**
   * Everyone on the group's request list (its hidden `~asks:<gid>` group, see
   * Gov.askToJoin), including people since admitted. `pendingOf` narrows it to
   * those still waiting for an admin.
   */
  asked: string[];
  /** Standing delegations: delegator → delegate. */
  deleg: Record<string, string>;
  /** Per-issue delegations: issueId → (delegator → delegate). */
  topic: Record<string, Record<string, string>>;
  /** rater → (ratee → 0..5), as recorded (raw). */
  ratings: Record<string, Record<string, number>>;
  /** censurer → targets. */
  censures: Record<string, string[]>;
}

/** What one address's standing in a group is, from chain facts alone. */
export type MembershipStatus = "admin" | "member" | "invited" | "asked" | "none";

/**
 * A person's status in one group, from the group's own state. Admin outranks
 * member, then an invitation, then a request to join; an address the group has
 * never heard of is "none".
 */
export function membershipStatus(g: Group, addr: string | null): MembershipStatus {
  if (!addr) return "none";
  if (g.admins.includes(addr) || g.members.some((m) => m.addr === addr && m.role === "admin")) return "admin";
  if (g.members.some((m) => m.addr === addr)) return "member";
  if (g.invited.includes(addr)) return "invited";
  if (g.asked.includes(addr)) return "asked";
  return "none";
}

export const isMemberOf = (g: Group, addr: string | null) => {
  const s = membershipStatus(g, addr);
  return s === "admin" || s === "member";
};

/**
 * A full group read. `ids` is every group id the contract listed (excluding the
 * hidden name list), `groups` those that decoded, and `unreadable` those whose
 * own read failed — so a caller can tell "the group is gone" from "I couldn't
 * read it this time".
 */
export interface GroupsRead { ids: string[]; groups: Group[]; unreadable: string[]; }

export interface Issue {
  id: string;
  gid: string;
  title: string;
  by: string;
  status: "open" | "locked" | "closed";
  mode: "approval" | "ranked";
  options: string[];
  /** Native public options, before client-projected sealed reveals. */
  publicOptions?: string[];
  voters: string[];
  guests: string[];
  ballots: Record<string, string[]>;
  results: Record<string, RhoValue>;
  sealed?: SealedRound;
  commitments?: CouncilCommitment[];
  consent?: CouncilConsent;
  /** Every change to the roll, logged by Issue/4 with how many ballots were already in. Empty on older contracts. */
  rollLog: { seq: number; voters: number; ballotsBefore: number }[];
}

export interface CouncilCommitment {
  token: string;
  index: number;
  action: string;
  member: string;
  executor: string;
  status: "active" | "withdrawn" | "used";
}

export interface Standing {
  /** Trust level per member after censure (0..5); empty when nobody has rated anyone. */
  levels: Record<string, number>;
  discredited: string[];
  /** Whether trust weighting is in effect (any rating exists). */
  trustActive: boolean;
}

export interface Outcome extends Standing {
  weights: Record<string, number>;
  winner: string | null;
  ballots: Record<string, string[]>;
  mode: string;
}

export class GovError extends Error {}

/** Contracts answer `("gov-error", reason, …)` instead of failing silently. Surface it. */
function check(v: RhoValue[]): RhoValue[] {
  const first = v[0];
  if (Array.isArray(first) && first[0] === "gov-error") {
    throw new GovError(humanError(first.slice(1).map(String)));
  }
  return v;
}

function humanError(parts: string[]): string {
  const [reason] = parts;
  const known: Record<string, string> = {
    "no identity": "The node could not derive your identity from this deploy.",
    "not an admin": "Only a group admin can do that.",
    "not invited": "This group is invite-only and you haven't been invited yet.",
    "no such group": "That group doesn't exist (yet) on this community's contract.",
    "no such issue": "That issue doesn't exist.",
    "not the opener": "Only the person who opened this issue can do that.",
    "last admin": "You're this group's only admin, and others are still in it. Make someone else an admin first (Members & trust), then try again.",
    "not on the roll": "This vote isn't open to you. Ask whoever opened it to add you.",
    "arguments frozen by consent": "Arguments are frozen by consent.",
    "invalid or busy arguments board": "Check the arguments board owner, group and status, and finish any active sealed round first.",
    "consent round frozen": "This decision is frozen for consent.",
    "sealed round active": "This decision is frozen during the sealed round.",
    "not open": "Voting on this issue is closed.",
    closed: "This issue is closed.",
    "invite-only locker": "That inbox only accepts messages from people its owner has invited.",
    "no such locker": "That inbox doesn't exist.",
    "no facet": "The community's contract couldn't be reached at that address. Check the community settings.",
    "bad verb or arity": "The contract didn't recognise that request — this app and the contract may be different versions.",
  };
  return known[reason] ?? `The contract refused: ${parts.join(" · ")}`;
}

const asMap = (v: RhoValue): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});
const asList = (v: RhoValue): any[] => (Array.isArray(v) ? v : []);
const keys = (v: RhoValue) => Object.keys(asMap(v));

export function toGroup(id: string, raw: RhoValue): Group | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as Record<string, any>;
  const members: Member[] = Object.entries(asMap(g.members)).map(([addr, m]) => ({
    addr, role: (asMap(m).role === "admin" ? "admin" : "member"), label: String(asMap(m).label ?? ""),
  }));
  const censures: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(asMap(g.censures))) censures[k] = keys(v as RhoValue);
  return {
    id,
    name: String(g.name ?? id),
    policy: g.policy === "invite" ? "invite" : "open",
    admins: keys(g.admins),
    ...(g.adminReady ? { adminReady: keys(g.adminReady) } : {}),
    members,
    invited: keys(g.invited),
    asked: [],
    deleg: asMap(g.deleg) as Record<string, string>,
    topic: asMap(g.topic) as Record<string, Record<string, string>>,
    ratings: asMap(g.ratings) as Record<string, Record<string, number>>,
    censures,
  };
}

export function toIssue(id: string, raw: RhoValue): Issue | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const i = raw as Record<string, any>;
  if (id.startsWith("success-charter-")) {
    const map = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
    if (i.mode !== "approval" || !["open","closed","locked"].includes(i.status) ||
        !map(i.voters) || !map(i.guests) || !map(i.ballots) ||
        (i.rollLog !== undefined && !Array.isArray(i.rollLog)))
      throw new GovError("invalid charter issue shape");
  }
  const ballots: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(asMap(i.ballots))) ballots[k] = asList(v as RhoValue).map(String);
  const options = asList(i.options).map(String);
  const publicOptions = [...options];
  const r = asMap(i.sealed);
  const sealed: SealedRound | undefined = typeof r.nonce === "string" && typeof r.commitUntil === "number" && typeof r.revealUntil === "number"
    ? { nonce: r.nonce, commitUntil: r.commitUntil, revealUntil: r.revealUntil,
        commits: asMap(r.commits) as Record<string, string>, reveals: asMap(r.reveals) as Record<string, string>,
        withdrawn: keys(r.withdrawn), closed: r.closed === true } : undefined;
  if (sealed?.closed) {
    for (const addr of Object.keys(sealed.reveals).sort()) {
      const wire = sealed.reveals[addr];
      if (typeof wire !== "string") continue;
      const text = core.channelText.decode(wire);
      if (i.mode === "estimate" && !Object.hasOwn(ballots, addr)) {
        const estimate = readSealedEstimate(text, options);
        if (estimate.length) ballots[addr] = estimate;
      }
      if (i.mode === "args" && !options.includes(text)) options.push(text);
    }
  }
  const c = asMap(i.consent);
  const responses: Record<string, ConsentResponseKind> = Object.create(null);
  const standing: Record<string, string> = Object.create(null);
  const history: ConsentEntry[] = [];
  const isResponse = (x: unknown): x is ConsentResponseKind => x === "object" || x === "resolve" || x === "withdraw" || x === "abstain";
  for (const [member, kind] of Object.entries(asMap(c.responses))) if (isResponse(kind)) responses[member] = kind;
  for (const [member, reason] of Object.entries(asMap(c.standing))) if (typeof reason === "string") standing[member] = core.channelText.decode(reason);
  for (const raw of asList(c.history)) {
    const { author, kind, reason, height } = asMap(raw);
    if (typeof author === "string" && isResponse(kind) && typeof reason === "string" && Number.isSafeInteger(height))
      history.push({ author, kind, reason: core.channelText.decode(reason), height });
  }
  const rollHistory: ConsentAdmission[] = [];
  for (const raw of asList(c.rollHistory)) {
    const { author, kind, member, height, seq } = asMap(raw);
    if (typeof author === "string" && kind === "enroll" && typeof member === "string" &&
        Number.isSafeInteger(height) && height >= 0 && Number.isSafeInteger(seq) && seq > 0)
      rollHistory.push({ author, kind, member, height, seq });
  }
  const at = asMap(c.argsAt);
  let argsAt: ArgumentsSnapshot | undefined;
  if (typeof at.boardId === "string") {
    if (at.status === "recorded" && Number.isSafeInteger(at.count) && at.count >= 0 &&
        typeof at.hash === "string" && /^[a-f0-9]{64}$/.test(at.hash) &&
        typeof at.opener === "string" && at.codec === "rhogov-args-at/1") {
      argsAt = { boardId: at.boardId, status: "recorded", count: at.count, hash: at.hash, opener: at.opener, codec: at.codec };
    } else if (at.status === "absent" || at.status === "unpaired" || at.status === "invalid-options") {
      argsAt = { boardId: at.boardId, status: at.status };
    }
  }
  const combined = readCombinedConsentPolicy(c.policy);
  const policy = combined ? (c.freezeArgs === combined.freezeArgs ? combined : null) : readConsentPolicy(c.policy);
  const consent: CouncilConsent | undefined = typeof c.proposal === "string" && Number.isSafeInteger(c.until)
    && (c.outcome === "pending" || c.outcome === "safe-enough-to-try" || c.outcome === "objection-outstanding")
    ? { proposal: c.proposal, until: c.until, roll: keys(c.roll), history, responses, standing, closed: c.closed === true, outcome: c.outcome,
        ...(Object.hasOwn(c,"policy") ? { policy } : {}),
        ...(typeof c.freezeArgs === "boolean" ? { freezeArgs: c.freezeArgs } : {}),
        ...(argsAt ? { argsAt } : {}),
        ...(Object.hasOwn(c,"openingRoll") ? { openingRoll: keys(c.openingRoll) } : {}),
        ...(Object.hasOwn(c,"rollHistory") ? { rollHistory } : {}),
        ...(Number.isSafeInteger(c.responded) && c.responded >= 0 ? { responded:c.responded } : {}),
        ...(Number.isSafeInteger(c.eligible) && c.eligible >= 0 ? { eligible:c.eligible } : {}) } : undefined;
  const commitments: CouncilCommitment[] = [];
  for (const [token, raw] of Object.entries(asMap(i.commitments))) {
    const { index, action, member, executor, status } = asMap(raw as RhoValue);
    if (typeof action === "string" && typeof index === "number" && typeof member === "string" && typeof executor === "string"
        && (status === "active" || status === "withdrawn" || status === "used")) {
      commitments.push({ token, index, action, member, executor, status });
    }
  }
  return {
    id,
    gid: String(i.gid ?? ""),
    title: String(i.title ?? id),
    by: String(i.by ?? ""),
    status: i.status === "closed" ? "closed" : i.status === "locked" ? "locked" : "open",
    mode: i.mode === "ranked" ? "ranked" : "approval",
    options, publicOptions,
    voters: keys(i.voters),
    guests: keys(i.guests),
    ballots,
    results: asMap(i.results),
    ...(sealed ? { sealed } : {}),
    ...(commitments.length ? { commitments } : {}),
    ...(consent ? { consent } : {}),
    rollLog: asList(i.rollLog).map((e) => asMap(e)).map((e) => ({ seq: Number(e.seq ?? 0), voters: Number(e.voters ?? 0), ballotsBefore: Number(e.ballotsBefore ?? 0) })),
  };
}

/** A stable, readable id: slug plus a short random suffix so two "Budget"s don't collide. */
export function makeId(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "item";
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 5);
  return `${slug}-${rand}`;
}

/** The facet-lookup prologue rgov-core uses: accepts both registry reply shapes. */
const lookupRead = (uri: string, caps: string, rec: string) =>
  `lookup!(\`${uri}\`, *${rec}) | for (@r <- ${rec}) { match r { (_, c) => { ${caps}!(c) } c => { ${caps}!(c) } } }`;

/**
 * One read-only query that has the node compute a group's standing — and, given
 * an issue, its weighted outcome — with its own natives:
 *
 *   Group.ratingsOf + adminsOf ─▶ rho:gov:trustLevels ─▶ levels
 *   Group.censuresOf + levels + vouchersOf ─▶ rho:gov:censure ─▶ (discredited, levels')
 *   ballots + Group.delegationsOf(gid, iid) + levels' ─▶ rho:gov:resolveWeights ─▶ weights
 *   ballots + weights + mode ─▶ rho:gov:tally ─▶ winner
 *
 * With no ratings at all, trust is passed as {} so every member weighs 1 —
 * one person, one vote — matching quantum-os's trustWeightsFor.
 */
export function standingProgram(groupUri: string, gid: string, issueUri?: string, iid?: string, ballotsLiteral?: string): string {
  const withIssue = !!(issueUri && iid);
  return `new return, lookup(\`rho:registry:lookup\`),
    trustLevels(\`rho:gov:trustLevels\`), censure(\`rho:gov:censure\`),
    resolveWeights(\`rho:gov:resolveWeights\`), tally(\`rho:gov:tally\`),
    gRec, gCaps, iRec, iCaps, r1, r2, r3, r4, r5, r6, lv, cs, trustCh, w, t in {
  ${lookupRead(groupUri, "gCaps", "gRec")} |
  ${withIssue ? lookupRead(issueUri!, "iCaps", "iRec") : `iCaps!({"read": Nil})`} |
  for (@gc <- gCaps; @ic <- iCaps) {
    match [gc, ic] {
      [{"read": gRead, ..._}, {"read": iRead, ..._}] => {
        @gRead!("ratingsOf", [${q(gid)}], *r1) |
        @gRead!("adminsOf", [${q(gid)}], *r2) |
        @gRead!("censuresOf", [${q(gid)}], *r3) |
        ${withIssue
          ? `@gRead!("delegationsOf", [${q(gid)}, ${q(iid!)}], *r4) | ${ballotsLiteral ? `r5!(${ballotsLiteral}) | r6!("approval") |` : `@iRead!("ballotsOf", [${q(iid!)}], *r5) | @iRead!("modeOf", [${q(iid!)}], *r6) |`}`
          : `r4!({}) | r5!({}) | r6!("approval") |`}
        for (@ratings <- r1; @admins <- r2; @censures <- r3; @deleg <- r4; @ballots <- r5; @mode <- r6) {
          trustLevels!(ratings, admins, *lv) |
          for (@levels <- lv) {
            censure!(censures, levels, ratings, *cs) |
            for (@(discredited, levels2) <- cs) {
              match ratings.length() == 0 {
                true  => { trustCh!({}) }
                false => { trustCh!(levels2) }
              } |
              for (@trust <- trustCh) {
                ${withIssue ? `resolveWeights!(ballots.keys().toList(), deleg, trust, *w) |
                for (@weights <- w) {
                  match ballots.keys().toList().length() == 0 {
                    true  => { t!(Nil) }
                    false => { tally!(ballots, weights, mode, *t) }
                  } |
                  for (@winner <- t) {
                    return!({"levels": levels2, "discredited": discredited, "trustActive": ratings.length() > 0,
                             "weights": weights, "winner": winner, "ballots": ballots, "mode": mode})
                  }
                }` : `return!({"levels": levels2, "discredited": discredited, "trustActive": ratings.length() > 0})`}
              }
            }
          }
        }
      }
      _ => { return!(("gov-error", "no facet", "read", ${q(groupUri)})) }
    }
  }
}`;
}

/** A rholang literal for a ballots map {voter: [choice, …]}. */
export const ballotsLiteral = (b: Record<string, string[]>) =>
  `{${Object.entries(b).map(([k, v]) => `${q(k)}: ${qList(v)}`).join(", ")}}`;

/**
 * Several `self` calls on ONE contract in ONE deploy, run in order, answering
 * the list of their answers. Same lookup and facet binding as rgov-core's
 * writeProgram (both registry reply shapes; the facet bound out of the map by a
 * pattern), so it costs one signature and one block instead of N.
 */
export function batchProgram(uri: string, calls: [string, string[]][]): string {
  const step = (k: number): string => {
    if (k === calls.length) return `return!(acc${k}) | deployId!(acc${k})`;
    const [verb, args] = calls[k];
    return `new r${k} in {
          @found!(*deployerId, ${q(verb)}, [${args.join(", ")}], *r${k}) |
          for (@a${k} <- r${k}) { let @acc${k + 1} <- acc${k} ++ [a${k}] in { ${step(k + 1)} } }
        }`;
  };
  const err = `("gov-error", "no facet", "self", ${q(uri)})`;
  return forDeploy(`new lookup(\`rho:registry:lookup\`), deployerId(\`rho:rchain:deployerId\`),
    deployId(\`rho:rchain:deployId\`), stored, capsCh in {
  lookup!(\`${uri}\`, *stored) |
  for (@record <- stored) {
    match record { (_, c) => { capsCh!(c) } c => { capsCh!(c) } } |
    for (@caps <- capsCh) {
      match caps {
        {"self": found, ..._} => { let @acc0 <- [] in { ${step(0)} } }
        _ => { return!(${err}) | deployId!(${err}) }
      }
    }
  }
}`);
}

/** Names compare without surrounding space; capitals count ("Jim" and "jim" are two names). */
export const sameName = (a: string, b: string) => a.trim() === b.trim();

/** The hidden group holding a community's names (see Gov.names). */
export const NAMES_GID = "~names";

/** A group's request list (see Gov.askToJoin). Ids starting with "~" are never shown as groups. */
export const ASKS_PREFIX = "~asks:";
export const asksId = (gid: string) => ASKS_PREFIX + gid;

/** Asked to join and not yet let in: not a member, and (invite-only) not yet invited. */
export const pendingOf = (g: Group) => g.asked.filter((a) => !isMemberOf(g, a) && !g.invited.includes(a));
/** Whether this person is waiting on an admin of `g`. */
export const isPending = (g: Group, a: string | null) => !!a && pendingOf(g).includes(a);

export class Gov {
  readonly node: RNode;
  constructor(public c: Community, private key: () => string | null) {
    this.node = new RNode(c.node, c.chain);
  }

  // --- plumbing --------------------------------------------------------------

  private async read(uri: string, verb: string, args: string[] = []): Promise<RhoValue> {
    const v = check(await this.node.explore(core.readProgram(uri, verb, args)));
    return v[0] ?? null;
  }

  private async write(uri: string, verb: string, args: string[], onTick?: (s: string) => void): Promise<RhoValue[]> {
    const key = this.key();
    if (!key) throw new GovError("Set up your identity first (Account).");
    const term = forDeploy(core.writeProgram(uri, "self", verb, args));
    await gate(term, onTick);
    // Combined Issue/5 shares a growing state cell across all single writes.
    // Native CI reproduced exhaustion at 2M and completed the same fixture
    // at 3M. Select by capability BEFORE signing, never by automatic retry.
    // This is a candidate budget, not a worst-case resource guarantee.
    let phloLimit: number | undefined;
    if (uri === this.c.issue) {
      if (await this.supportsConsentCombinedPolicy()) phloLimit = 3_000_000;
      else if (verb === "consent" || await this.supportsConsentPolicy() || await this.supportsConsentArgsPolicy()) phloLimit = 2_000_000;
    }
    return check(await this.node.deploy(term, key, phloLimit === undefined ? { onTick } : { onTick, phloLimit }));
  }

  /** The exact rholang a write would sign — shown to the user before signing. */
  preview(kind: "inbox" | "group" | "issue", verb: string, args: string[]): string {
    return forDeploy(core.writeProgram(this.c[kind], "self", verb, args));
  }

  private v4?: Promise<boolean>;
  /**
   * Whether this community runs the Group/4 and Issue/4 contracts (quantum-os
   * #247–#250): uninvite, the last-admin guard, the public roll log and an
   * opener-only propose. A community installed earlier keeps the contracts it
   * was installed with. `version` is an installer-only verb, so this asks the
   * one read the new Issue added; both contracts are installed in one deploy,
   * so the Issue's answer speaks for the Group's.
   */
  hasV4Contracts(): Promise<boolean> {
    return (this.v4 ??= this.node.explore(core.readProgram(this.c.issue, "rollLogOf", [q("")]))
      .then((v) => v.length > 0 && !(Array.isArray(v[0]) && v[0][0] === "gov-error"))
      .catch((e) => { this.v4 = undefined; throw e; }));
  }

  // --- groups ----------------------------------------------------------------

  /** Does this community's Group contract answer on its node at all? (An absent contract answers nothing.) */
  async answers(): Promise<boolean> {
    const v = await this.node.explore(core.readProgram(this.c.group, "groups"));
    return v.length > 0 && !(Array.isArray(v[0]) && v[0][0] === "gov-error");
  }

  async groupIds(): Promise<string[]> { return asList(await this.read(this.c.group, "groups")).map(String); }

  private async rawGroup(gid: string): Promise<Group | null> { return toGroup(gid, await this.read(this.c.group, "groupOf", [q(gid)])); }

  /** A group, with its request list attached. */
  async group(gid: string): Promise<Group | null> {
    const [g, asks] = await Promise.all([this.rawGroup(gid), this.rawGroup(asksId(gid)).catch(() => null)]);
    return g && { ...g, asked: (asks?.members ?? []).map((m) => m.addr) };
  }

  /**
   * Every visible group (not the hidden "~" ones), each with its request list
   * attached. `unreadable` lists visible groups whose own read failed, so a
   * caller can tell "the group is gone" from "I couldn't read it this time".
   */
  async groupsRead(): Promise<GroupsRead> {
    const ids = await this.groupIds();
    const visible = ids.filter((id) => !id.startsWith("~"));
    const load = (xs: string[]) => Promise.all(xs.map(async (id) => ({ id, g: await this.rawGroup(id).catch(() => null) })));
    const [all, asks] = await Promise.all([load(visible), load(ids.filter((id) => id.startsWith(ASKS_PREFIX)))]);
    const asked = new Map(asks.filter((x): x is { id: string; g: Group } => !!x.g).map(({ id, g }) => [id.slice(ASKS_PREFIX.length), g.members.map((m) => m.addr)]));
    return {
      ids: visible,
      groups: all.filter((x): x is { id: string; g: Group } => !!x.g).map(({ g }) => ({ ...g, asked: asked.get(g.id) ?? [] })),
      unreadable: all.filter((x) => !x.g).map((x) => x.id),
    };
  }

  async groups(): Promise<Group[]> { return (await this.groupsRead()).groups; }

  /**
   * Ask to join an invite-only group. The contract has no "request" verb, so
   * this is a convention like the name list: an open hidden group,
   * `~asks:<gid>`, that the asker joins by their own key, in one deploy (create
   * it if nobody has, an "already" answer being fine; leave, so its creator is
   * listed like everyone else; join). Admins read it and approve by inviting
   * (Gov.invite); the asker then joins, leaving the list in the same deploy.
   */
  askToJoin(gid: string, label: string, t?: (s: string) => void) {
    return this.batch("group", Gov.askCalls(gid, label), t);
  }
  static askCalls(gid: string, label: string): [string, string[]][] {
    const id = asksId(gid);
    return [["create", [q(id), q(id), q("open")]], ["leave", [q(id)]], ["join", [q(id), q(label || "member")]]];
  }

  // --- names -----------------------------------------------------------------
  // A community's own name list, for chains without a name directory: an open
  // group nobody sees as a group, whose members' labels are their names. Each
  // label is set by its own key (join is a self verb), so nobody can name
  // anyone else.

  /** address → name, from the community's name list. */
  async names(): Promise<Record<string, string>> {
    const g = await this.rawGroup(NAMES_GID).catch(() => null);
    return Object.fromEntries((g?.members ?? []).filter((m) => m.label && m.label !== NAMES_GID).map((m) => [m.addr, m.label]));
  }

  /**
   * Put your name on the community's list, in one deploy: create the list if
   * nobody has yet (an "already" answer is fine), leave it, and join under the
   * new name, so the creator is listed by name like everyone else and a
   * rename is the same three steps.
   */
  async setName(name: string, t?: (s: string) => void) {
    const me = this.key() ? revAddressOf(this.key()!) : "";
    const bad = nameError(name);
    if (bad) throw new GovError(bad);
    const taken = Object.entries(await this.names()).find(([a, n]) => a !== me && looksLike(n, name));
    if (taken) throw new GovError(`“${name}” is already someone else's name in this community. Names are unique here: choose another on Account.`);
    return this.batch("group", [["create", [q(NAMES_GID), q(NAMES_GID), q("open")]], ["leave", [q(NAMES_GID)]], ["join", [q(NAMES_GID), q(name)]]], t);
  }

  createGroup(gid: string, name: string, policy: "open" | "invite", t?: (s: string) => void) {
    return this.write(this.c.group, "create", [q(gid), q(name), q(policy)], t);
  }
  join(gid: string, label: string, t?: (s: string) => void) { return this.write(this.c.group, "join", [q(gid), q(label)], t); }
  leave(gid: string, t?: (s: string) => void) { return this.write(this.c.group, "leave", [q(gid)], t); }
  private groupExitFeature?: Promise<boolean>;
  supportsVoluntaryExit(): Promise<boolean> {
    return (this.groupExitFeature ??= this.node.explore(core.readProgram(this.c.group, "exitSupported"))
      .then(v => v[0] === true).catch(e => { this.groupExitFeature = undefined; throw e; }));
  }
  declineInvitation(gid: string, t?: (s: string) => void) { return this.write(this.c.group, "decline", [q(gid)], t); }
  setAdminReady(gid: string, ready: boolean, t?: (s: string) => void) {
    return this.write(this.c.group, "adminReady", [q(gid), String(ready)], t);
  }
  leaveWithSuccessor(gid: string, successor: string, t?: (s: string) => void) {
    return this.write(this.c.group, "leave", [q(gid), q(successor)], t);
  }
  invite(gid: string, addr: string, t?: (s: string) => void) { return this.write(this.c.group, "invite", [q(gid), q(addr)], t); }
  /** Withdraw an invitation (admins; Group/4 and later, see hasV4Contracts). */
  uninvite(gid: string, addr: string, t?: (s: string) => void) { return this.write(this.c.group, "uninvite", [q(gid), q(addr)], t); }
  setRole(gid: string, addr: string, role: "admin" | "member", t?: (s: string) => void) {
    return this.write(this.c.group, "setRole", [q(gid), q(addr), q(role)], t);
  }
  delegate(gid: string, to: string, issueId: string | null, t?: (s: string) => void) {
    return this.write(this.c.group, "delegate", [q(gid), q(to), issueId ? q(issueId) : "Nil"], t);
  }
  undelegate(gid: string, issueId: string | null, t?: (s: string) => void) {
    return this.write(this.c.group, "undelegate", [q(gid), issueId ? q(issueId) : "Nil"], t);
  }
  rate(gid: string, ratee: string, level: number, t?: (s: string) => void) {
    return this.write(this.c.group, "rate", [q(gid), q(ratee), String(Math.max(0, Math.min(5, Math.round(level))))], t);
  }
  censure(gid: string, target: string, on: boolean, t?: (s: string) => void) {
    return this.write(this.c.group, on ? "censure" : "uncensure", [q(gid), q(target)], t);
  }

  async standing(gid: string): Promise<Standing> {
    const v = check(await this.node.explore(standingProgram(this.c.group, gid)));
    const m = asMap(v[0] ?? null);
    return { levels: asMap(m.levels), discredited: asList(m.discredited).map(String), trustActive: m.trustActive === true };
  }

  // --- issues ----------------------------------------------------------------

  private sealedFeature?: Promise<boolean>;
  supportsSealedRounds(): Promise<boolean> {
    return (this.sealedFeature ??= this.node.explore(core.readProgram(this.c.issue, "sealedSupported"))
      .then(v => v[0] === true).catch(e => { this.sealedFeature = undefined; throw e; }));
  }

  sealedRound(iid: string, action: "start" | "commit" | "withdraw" | "reveal" | "finish", args: (string | number)[], t?: (s: string) => void) {
    const wire = `[${args.map((x, index) => typeof x === "string"
      ? q(action === "reveal" && index === 1 ? sealedPayload(x) : x) : String(x)).join(", ")}]`;
    return this.write(this.c.issue, "sealed", [q(iid), q(action), wire], t);
  }

  private consentFeature?: Promise<boolean>;
  supportsCouncilConsent(): Promise<boolean> {
    return (this.consentFeature ??= this.node.explore(core.readProgram(this.c.issue, "consentSupported"))
      .then(v => v[0] === true).catch(e => { this.consentFeature = undefined; throw e; }));
  }

  private consentPolicyFeature?: Promise<boolean>;
  supportsConsentPolicy(): Promise<boolean> {
    return (this.consentPolicyFeature ??= this.node.explore(core.readProgram(this.c.issue, "consentPolicySupported"))
      .then(v => v[0] === true).catch(e => { this.consentPolicyFeature = undefined; throw e; }));
  }

  async startCouncilConsentPolicy(iid: string, index: number, blocks: number, policy: ConsentPolicy, t?: (s: string) => void) {
    const p = readConsentPolicy(policy);
    if (!p || !Number.isSafeInteger(index) || index < 0 || index >= 64 ||
        !Number.isSafeInteger(blocks) || blocks < 1 || blocks > 100)
      throw new GovError("Choose a valid consent policy, proposal and window.");
    if (!await this.supportsConsentPolicy()) throw new GovError("This contract cannot record the selected consent policy.");
    return this.write(this.c.issue, "consent", [q(iid), q("start"), JSON.stringify([index, blocks, p])], t);
  }

  async enrollCouncilConsent(iid: string, addr: string, t?: (s: string) => void) {
    if (!/^1111[1-9A-HJ-NP-Za-km-z]{20,60}$/.test(addr)) throw new GovError("Enter a complete REV address.");
    if (!await this.supportsConsentPolicy()) throw new GovError("This contract cannot record consent enrollment.");
    return this.write(this.c.issue, "consent", [q(iid), q("enroll"), JSON.stringify([addr])], t);
  }

  private consentArgsFeature?: Promise<boolean>;
  supportsConsentArgsPolicy(): Promise<boolean> {
    return (this.consentArgsFeature ??= this.node.explore(core.readProgram(this.c.issue, "consentArgsPolicySupported"))
      .then(v => v[0] === true).catch(e => { this.consentArgsFeature = undefined; throw e; }));
  }

  private consentCombinedFeature?: Promise<boolean>;
  supportsConsentCombinedPolicy(): Promise<boolean> {
    return (this.consentCombinedFeature ??= this.node.explore(core.readProgram(this.c.issue, "consentCombinedPolicySupported"))
      .then(v => v[0] === true).catch(e => { this.consentCombinedFeature = undefined; throw e; }));
  }

  async startCouncilConsentCombined(iid: string, index: number, blocks: number, policy: CombinedConsentPolicy, t?: (s: string) => void) {
    const p = readCombinedConsentPolicy(policy);
    if (!p || !Number.isSafeInteger(index) || index < 0 || index >= 64 ||
        !Number.isSafeInteger(blocks) || blocks < 1 || blocks > 100)
      throw new GovError("Choose a valid combined consent policy, proposal and window.");
    if (!await this.supportsConsentCombinedPolicy())
      throw new GovError("This contract cannot record the combined consent policy. No consent was submitted.");
    return this.write(this.c.issue, "consent", [q(iid), q("start"), JSON.stringify([index, blocks, p])], t);
  }

  async startCouncilConsent(iid: string, index: number, blocks: number, t?: (s: string) => void, freezeArgs = false) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= 64 || !Number.isSafeInteger(blocks) || blocks < 1 || blocks > 100 || typeof freezeArgs !== "boolean")
      throw new GovError("Choose a proposal, arguments policy and a window from 1 to 100 blocks.");
    if (!await this.supportsConsentArgsPolicy())
      throw new GovError("This contract cannot record the arguments policy. No consent was submitted.");
    return this.write(this.c.issue, "consent", [q(iid), q("start"), `[${index}, ${blocks}, {"freezeArgs": ${freezeArgs}}]`], t);
  }

  respondCouncilConsent(iid: string, op: ConsentResponseKind, reason: string, t?: (s: string) => void) {
    const text = reason.trim();
    const wire = core.channelText.encode(text);
    if ((op === "object" || op === "resolve") && !text || op === "abstain" && text || wire.length > 2048)
      throw new GovError("Enter a bounded reason for the objection or resolution.");
    return this.write(this.c.issue, "consent", [q(iid), q(op), `[${q(wire)}]`], t);
  }

  finishCouncilConsent(iid: string, t?: (s: string) => void) {
    return this.write(this.c.issue, "consent", [q(iid), q("finish"), "[]"], t);
  }

  private commitmentsFeature?: Promise<boolean>;
  supportsCouncilCommitments(): Promise<boolean> {
    return (this.commitmentsFeature ??= this.node.explore(core.readProgram(this.c.issue, "commitmentsSupported"))
      .then(v => v[0] === true).catch(e => { this.commitmentsFeature = undefined; throw e; }));
  }

  offerCouncilCommitment(iid: string, index: number, token: string, executor: string, t?: (s: string) => void) {
    if (!Number.isSafeInteger(index) || index < 0 || !/^[0-9a-f]{32}$/.test(token) || !/^1111[1-9A-HJ-NP-Za-km-z]{20,60}$/.test(executor)) {
      throw new GovError("Choose a recorded action and a valid executor address.");
    }
    return this.write(this.c.issue, "commitment", [q(iid), q("offer"), `[${index}, ${q(token)}, ${q(executor)}]`], t);
  }

  handleCouncilCommitment(iid: string, op: "withdraw" | "use", token: string, t?: (s: string) => void) {
    return this.write(this.c.issue, "commitment", [q(iid), q(op), `[${q(token)}]`], t);
  }

  async issueIds(gid: string): Promise<string[]> { return asList(await this.read(this.c.issue, "issuesOf", [q(gid)])).map(String); }
  async issue(iid: string): Promise<Issue | null> { return toIssue(iid, await this.read(this.c.issue, "issueOf", [q(iid)])); }
  async issues(gid: string): Promise<Issue[]> {
    const ids = await this.issueIds(gid);
    const all = await Promise.all(ids.map((id) => this.issue(id).catch(() => null)));
    return all.filter((i): i is Issue => !!i);
  }

  openIssue(iid: string, gid: string, title: string, mode: "approval" | "ranked" | "estimate" | "args", options: string[], voters: string[], t?: (s: string) => void) {
    return this.write(this.c.issue, "open", [q(iid), q(gid), q(title), q(mode), qList(options), qSet(voters)], t);
  }
  addOption(iid: string, opt: string, t?: (s: string) => void) { return this.write(this.c.issue, "addOption", [q(iid), q(opt)], t); }
  setRoll(iid: string, voters: string[], t?: (s: string) => void) { return this.write(this.c.issue, "setRoll", [q(iid), qSet(voters)], t); }
  cast(iid: string, choices: string[], t?: (s: string) => void) { return this.write(this.c.issue, "cast", [q(iid), qList(choices)], t); }
  lock(iid: string, t?: (s: string) => void) { return this.write(this.c.issue, "lock", [q(iid)], t); }
  close(iid: string, t?: (s: string) => void) { return this.write(this.c.issue, "close", [q(iid)], t); }
  propose(iid: string, winner: string | null, t?: (s: string) => void) {
    return this.write(this.c.issue, "propose", [q(iid), winner === null ? "Nil" : q(winner)], t);
  }

  async outcome(gid: string, iid: string): Promise<Outcome> {
    const v = check(await this.node.explore(standingProgram(this.c.group, gid, this.c.issue, iid)));
    const m = asMap(v[0] ?? null);
    const ballots: Record<string, string[]> = {};
    for (const [k, b] of Object.entries(asMap(m.ballots))) ballots[k] = asList(b as RhoValue).map(String);
    return {
      levels: asMap(m.levels), discredited: asList(m.discredited).map(String), trustActive: m.trustActive === true,
      weights: asMap(m.weights), winner: typeof m.winner === "string" ? m.winner : null, ballots, mode: String(m.mode ?? "approval"),
    };
  }

  /**
   * A chamber's weighted standing on an issue, counting ONLY the ballots given
   * (its own members'): the chamber's trust, censure and delegation, run
   * through the same natives. Delegating outside the chamber abstains here.
   */
  async chamberOutcome(chamberGid: string, iid: string, ballots: Record<string, string[]>): Promise<Outcome> {
    const v = check(await this.node.explore(standingProgram(this.c.group, chamberGid, this.c.issue, iid, ballotsLiteral(ballots))));
    const m = asMap(v[0] ?? null);
    return {
      levels: asMap(m.levels), discredited: asList(m.discredited).map(String), trustActive: m.trustActive === true,
      weights: asMap(m.weights), winner: typeof m.winner === "string" ? m.winner : null, ballots, mode: "approval",
    };
  }

  /** Run several self calls on one contract in a single deploy. Fails if any answers gov-error. */
  async batch(kind: "group" | "issue" | "inbox", calls: [string, string[]][], t?: (s: string) => void): Promise<RhoValue[]> {
    const key = this.key();
    if (!key) throw new GovError("Set up your identity first (Account).");
    const term = batchProgram(this.c[kind], calls);
    await gate(term, t);
    const v = await this.node.deploy(term, key, { onTick: t, phloLimit: 3_000_000 });
    const answers = asList(v[0] ?? null);
    const bad = answers.find((a) => Array.isArray(a) && a[0] === "gov-error");
    if (bad) throw new GovError(humanError((bad as RhoValue[]).slice(1).map(String)));
    check(v);
    return answers;
  }

  /** Record an arbitrary rholang value as this caller's result on an issue. */
  proposeTerm(iid: string, term: string, t?: (s: string) => void) {
    return this.write(this.c.issue, "propose", [q(iid), term], t);
  }

  // --- QuantumOS success-charter/1 bridge (Issue/4) ---------------------------

  /** Read an Issue/4 proposal; never mutate the group or infer a vote result. */
  /** Evidence-only read: no policy/quorum promotion from a bare ballot majority. */
  async successCharterBallotAudit(groupId: string, charterHash: string) {
    const id=charterProposalId(charterHash);
    const issue = await this.issue(id);
    if (!issue || issue.status !== "closed") throw new GovError("closed charter issue required");
    readCharterIssue(issue, groupId, charterHash);
    // This is a diagnostic against the recorded roll. Never substitute current
    // membership for historical Group/4 state or promote from a moving tip.
    const tally = Object.keys(issue.ballots).length * 2 > issue.voters.length
      ? await this.outcome(groupId, id) : null;
    return { ...auditVote(issue.voters, issue.ballots, tally), status: "pending" as const };
  }

  /** Validate and preview a signed v2 artifact; never submit or archive it. */
  async previewSuccessCharterV2(artifact: unknown) {
    const snapshot = inspectRhoGovV2ForPreview(artifact);
    const group = await this.group(snapshot.group.id);
    if (!group) throw new GovError("on-chain group must exist before charter preview");
    return planRhoGovV2Preview(snapshot, group.members);
  }


  /** Uses the current wallet through Gov's existing accessor; the UI never receives it. */
  async publishReviewedSuccessCharterV2(artifact: unknown, expected: CharterPreview,
    current: () => BrowserCharterScope | null, review: (request: CharterReview) => Promise<boolean>) {
    const scope = () => {
      const s = current();
      return s && s.node === this.c.node && s.genesis === this.c.chain && s.groupUri === this.c.group &&
        s.issueUri === this.c.issue && s.groupId === expected.groupId ? s : null;
    };
    return openBrowserReviewedCharter(artifact, expected, {
      current: scope,
      readMembers: async gid => {
        const group = await this.group(gid);
        if (!group || group.id !== gid) throw new GovError("The reviewed on-chain group is unavailable");
        return group.members;
      },
      key: () => this.key(),
      journal: () => ({storage: globalThis.localStorage, locks: globalThis.navigator.locks}),
      review,
    });
  }

  async successCharterStatus(groupId: string, charterHash: string): Promise<CharterStatus> {
    const proposalId = charterProposalId(charterHash);
    const raw = await this.read(this.c.issue, "issueOf", [q(proposalId)]);
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const title = (raw as Record<string, unknown>).title;
      if (typeof title === "string" && title.startsWith("qos/charter-ref/2:")) {
        return { ...observeCharterV2Issue(raw, { proposalId, groupId }),
          status: "pending" as const };
      }
    }
    return readCharterIssue(toIssue(proposalId, raw), groupId, charterHash);
  }

  /**
   * Human-gated, idempotent export into the existing RhoGov Issue/4 contract.
   * Keep the signed artifact off chain and publish its content address.
   * The Tick.review callback must approve the exact rholang before signing.
   */
  async handoffSuccessCharter(charter: ExportedCharter, onTick?: Tick):
    Promise<CharterStatus & {submitted:boolean}> {
    if (!onTick?.review) throw new GovError("explicit human review is required to hand off a charter");
    encodeCharterTitle(charter); // full off-chain validation
    const group=await this.group(charter.group.id);
    if (!group) throw new GovError("on-chain group must exist before charter handoff");
    verifyCharterSignatures(charter,group.members);
    const id=charterProposalId(charter.charterHash);
    const plan = opening(charter, group.members.map(m => m.addr));
    const prior=await this.issue(id);
    if (prior) {
      if (opening(charter, prior.voters).title !== prior.title)
        throw new GovError("idempotency collision or signature-set mismatch");
      return {...readCharterIssue(prior, charter.group.id, charter.charterHash), submitted:false};
    }
    // A real signed, separately confirmed Issue/4 write. We must never
    // automatically retry if submission or post-read has an ambiguous outcome.
    const review = onTick.review;
    const gated: Tick = Object.assign((msg: string) => onTick(msg), {
      signed: onTick.signed,
      review: async (term: string) => {
        if (!await review(term)) return false;
        const current = await this.group(charter.group.id);
        if (!current || JSON.stringify(frozenRoll(current.members.map(m => m.addr))) !== JSON.stringify(plan.voters))
          throw new GovError("group electorate changed during review");
        verifyCharterSignatures(charter, current.members);
        archiveCharter(charter, plan.locator);
        return true;
      }
    });
    await this.openIssue(id, charter.group.id, plan.title, "approval", plan.options, plan.voters, gated);
    const after=await this.issue(id);
    if (!after) return {status:"unknown", proposalId:id,
                         reason:"submitted but record not yet visible; do not auto-retry",
                         submitted:true};
    if (after.title!==plan.title) throw new GovError("post-submit CHAIN_CONTENT_HASH_MISMATCH");
    return {...readCharterIssue(after,charter.group.id,charter.charterHash),submitted:true};
  }

  // --- inbox -----------------------------------------------------------------

  /** Message counts by type in someone's default locker. Public: counts, never bodies. */
  async inboxCounts(addr: string): Promise<Record<string, number>> {
    const types = asList(await this.read(this.c.inbox, "typesIn", [q(addr), q("inbox")])).map(String);
    const out: Record<string, number> = {};
    await Promise.all(types.map(async (ty) => {
      const n = await this.read(this.c.inbox, "countIn", [q(addr), q("inbox"), q(ty)]);
      if (typeof n === "number" && n > 0) out[ty] = n;
    }));
    return out;
  }

  /**
   * Send a message. The contract stamps `from` with the sender's derived
   * address, so it cannot be forged. `fields` become a rholang map.
   */
  send(to: string, type: string, fields: Record<string, string | number>, t?: (s: string) => void) {
    const body = Object.entries({ ...fields, type, at: Date.now() })
      .map(([k, v]) => `${q(k)}: ${typeof v === "number" ? String(Math.trunc(v)) : q(v)}`).join(", ");
    return this.write(this.c.inbox, "send", [q(to), q("inbox"), `{${body}}`], t);
  }

  /** Consume everything in your default locker. Returns messages; the locker is left empty on chain. */
  async receive(t?: (s: string) => void): Promise<InboxMessage[]> {
    let v: RhoValue[];
    try {
      v = await this.write(this.c.inbox, "receive", [q("inbox")], t);
    } catch (e) {
      if (e instanceof GovError && /inbox doesn't exist/.test(e.message)) return [];
      throw e;
    }
    return messagesOf(asList(v[0] ?? null)[1] ?? null);
  }

  /**
   * Read your default locker WITHOUT consuming it (#2): the Inbox's self `export`
   * verb returns your lockers and leaves them as they are, so any browser with
   * your key can read the same messages again. A signed deploy, so it costs a fee.
   */
  async peek(t?: (s: string) => void): Promise<InboxMessage[]> {
    const v = await this.write(this.c.inbox, "export", [], t);
    const lockers = asMap(asList(v[0] ?? null)[1] ?? null);
    return messagesOf(asMap((lockers.inbox ?? null) as RhoValue).msgs ?? null);
  }

  /**
   * Your received messages, newest first, as the Inbox keeps them (Inbox/4,
   * quantum-os#241): everything collected since the community was installed,
   * up to the newest HISTORY_KEEP, without any capability a message carried.
   * A self verb, so it is a signed deploy and costs a fee; nobody else's key
   * can ask for your history. `next` is the cursor for the page below, or null.
   */
  async history(query: HistoryQuery, cursor: number | null, t?: (s: string) => void): Promise<HistoryPage> {
    const key = this.key();
    if (!key) throw new GovError("Set up your identity first (Account).");
    const term = forDeploy(core.historyProgram(this.c.inbox, query, cursor, core.HISTORY_PAGE));
    await gate(term, t);
    const v = await this.node.deploy(term, key, { onTick: t });
    const first = asList(v[0] ?? null);
    if (first[0] === "gov-error" && first[1] === "bad verb or arity") throw new GovError(NO_HISTORY);
    check(v);
    // A Nil cursor is dropped from the decoded tuple, so a missing third element means "no more".
    const next = typeof first[2] === "number" ? first[2] : null;
    return { entries: asList(first[1] ?? null).map(toHistoryEntry), next };
  }

  /** Delete entries from your history by seq. Unknown seqs are ignored, so a retry is harmless. */
  async forgetHistory(seqs: number[], t?: (s: string) => void): Promise<number> {
    const key = this.key();
    if (!key) throw new GovError("Set up your identity first (Account).");
    const term = forDeploy(core.forgetHistoryProgram(this.c.inbox, seqs));
    await gate(term, t);
    const v = await this.node.deploy(term, key, { onTick: t });
    const first = asList(v[0] ?? null);
    if (first[0] === "gov-error" && first[1] === "bad verb or arity") throw new GovError(NO_HISTORY);
    check(v);
    return Number(first[1] ?? 0);
  }

  // --- installation ----------------------------------------------------------

  /**
   * Deploy fresh Inbox, Group and Issue contracts — in ONE deploy, so a
   * community is installed all-or-nothing, with one signature and one block.
   * Each install program is self-contained and reports
   * ["installed", <name>, <uri>, <owner>] on deployId; the three run in parallel.
   */
  /**
   * Install the three contracts in one deploy. `resume` is the signature of an
   * earlier install that never confirmed: it is looked for instead of
   * installing a second set. `onSubmitted` gets a new install's signature as
   * soon as it exists, so the caller can remember it.
   */
  static async install(nodeUrl: string, key: string, onTick?: (s: string) => void,
    opts: { resume?: string; onSubmitted?: (sig: string, genesis: string) => void; genesis?: string } = {}): Promise<{ inbox: string; group: string; issue: string }> {
    const node = new RNode(nodeUrl, opts.genesis);
    const term = forDeploy([core.installInboxProgram(), core.installCouncilGroupProgram(), core.installCouncilIssueProgram()].join("\n|\n"));
    onTick?.(opts.resume ? "Looking for the community you started earlier…" : "installing Inbox, Group and Issue…");
    if (!opts.resume) await gate(term, onTick);
    // Measured: each install uses ~390k phlo, so three fit in 2M with room to spare.
    const v = opts.resume
      ? await node.outcome(opts.resume, { onTick })
      : await node.deploy(term, key, { phloLimit: 2_000_000, onTick, onSubmitted: opts.onSubmitted });
    const out: Record<string, string> = {};
    const visit = (x: RhoValue): void => {
      if (!Array.isArray(x)) return;
      if (x[0] === "installed" && typeof x[1] === "string" && typeof x[2] === "string") out[x[1].toLowerCase()] = x[2];
      else x.forEach(visit);
    };
    v.forEach(visit);
    const missing = ["inbox", "group", "issue"].filter((k) => !/^rho:id:/.test(out[k] ?? ""));
    if (missing.length) throw new GovError(`The install deploy landed but did not report ${missing.join(", ")}: ${JSON.stringify(v).slice(0, 200)}`);
    return out as { inbox: string; group: string; issue: string };
  }
}

export interface InboxMessage { from: string; type: string; at: number; fields: Record<string, string> }

export interface HistoryQuery { from?: string; type?: string; title?: string }
export interface HistoryEntry { seq: number; from: string; type: string; title: string; msg: InboxMessage }
export interface HistoryPage { entries: HistoryEntry[]; next: number | null }

export const NO_HISTORY = "This community's Inbox was installed before the chain kept a history of messages, so there is none to search. A community started with this version of rhogov keeps one.";

function toHistoryEntry(raw: RhoValue): HistoryEntry {
  const e = asMap(raw);
  const msg = messagesOf({ [String(e.type ?? "")]: [e.msg ?? {}] } as RhoValue)[0];
  return { seq: Number(e.seq ?? 0), from: String(e.from ?? ""), type: String(e.type ?? ""), title: String(e.title ?? ""), msg };
}

/** The messages in a locker's `msgs` map (type → list), oldest first. */
function messagesOf(msgs: RhoValue): InboxMessage[] {
  const byType = asMap(msgs);
  const out: InboxMessage[] = [];
  for (const list of Object.values(byType)) {
    for (const m of asList(list as RhoValue)) {
      const mm = asMap(m);
      out.push({
        from: String(mm.from ?? ""), type: String(mm.type ?? ""), at: Number(mm.at ?? 0),
        fields: Object.fromEntries(Object.entries(mm).filter(([k]) => !["from", "type", "at"].includes(k)).map(([k, x]) => [k, typeof x === "object" ? JSON.stringify(x) : String(x)])),
      });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
