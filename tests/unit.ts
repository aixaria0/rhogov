// unit.ts — offline checks (no node): decoding, keys, council arithmetic.
import { ARCHIVE_MAX_BYTES, exportInboxArchive, mergeInboxArchive, parseInboxArchive } from "../src/inbox-archive";
import { approvalShare, approvals, asking, chamberPower, combine, decodeArg, encodeArg, estimateBallot, parseEstimate } from "../src/chain/council";
import { checkGate, phaseOf } from "../src/chain/gates";
import { RHOLO_TEMPLATE, VOLUNTARY_CHARTER, checkDefinition, exportDefinition, groupCalls, issueCalls, laterUnder, readPlacement, sourceOf } from "../src/chain/definition";
import { Gov, type Group, type GroupsRead, type InboxMessage, membershipStatus, pendingOf, readRecord, ReviewDeclined, toGroup } from "../src/chain/gov";
import {
  active, addCommunity, addressBook, archived, archiveForTransfer, chainIdOf, chainReset, displayName, earlier, fromEarlierChain,
  importArchive, knownGenesis, learnGroups, learnListed, learnNames, liveGenesis, memberships, membershipKey, membershipOf, myAddr,
  nameNotes, ownKeyHere, readMembershipCache, setActive, setDisplayName, setKey, setSetupNode, setupNode, UNKNOWN_CHAIN, usable,
  type MembershipEntry,
} from "../src/state";
import { inviteRows } from "../src/ui/invitations";
import { inline as mdInline, parse as mdParse, safeHref } from "../src/markdown";
import { filterPeople, looksLike, nameError, resolvePerson, suggestNames } from "../src/chain/people";
import { revAddressOf, signDeployData, signLegacyDeployData } from "../src/chain/keys";
import genesisDeploy from "./fixtures/rholo-genesis-deploy.json";
import testnetRelease from "../src/chain/releases/testnet.json";
import { decryptKeystore, encryptKeystore, ethAddressOf, keystoreFileName, looksLikeKeystore } from "../src/chain/keystore";
import { decode, StillUnknown, RNode, type Tick } from "../src/chain/node";
import { chainFailure } from "../src/chain/errors";
import { forgetPending, keepPending, pendingFor, pendingWrites, ReceiptRefused, writeId } from "../src/ui/pending-writes";

// Node has no localStorage. The app's storage helpers tolerate that, but
// setKey's remove path and the membership cache need one for these checks.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
};

let pass = 0, fail = 0;
const ok = (label: string, cond: boolean, got?: unknown) => {
  if (cond) pass++; else fail++;
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${cond ? "" : `  got ${JSON.stringify(got)}`}`);
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Produced by Rholo SignedDeployData::sign at 5a96fe48a with the public test scalar 1.
{
  const { data, deployer, genesisHash, signature } = genesisDeploy;
  const key = "0".repeat(63) + "1";
  ok("D-1 signing matches the Rust deploy vector",
    eq(signDeployData(data, key, genesisHash), { deployer, signature }));
  ok("D-1 signing changes with the genesis for the same shard",
    signDeployData(data, key, "cd".repeat(32)).signature !== signature);

  const savedFetch = globalThis.fetch;
  const posts: Record<string, unknown>[] = [];
  let servedNetworkId = testnetRelease.networkId;
  let observed: string | undefined = testnetRelease.genesisBlockHash;
  let blockZero = testnetRelease.genesisBlockHash;
  let build: string | undefined;
  let signed = 0;
  const beforeSend = () => { signed++; };
  try {
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      switch (path) {
        case "/api/status": return Response.json({
          shardId: testnetRelease.shardId, networkId: servedNetworkId, latestBlockNumber: 5,
          version: { node: build },
        });
        case "/api/v1/shards": return Response.json({ primaryShard: testnetRelease.shardId,
          shards: [{ shardId: testnetRelease.shardId, genesisHash: observed }] });
        case "/api/blocks/1": return Response.json([]);
        case "/api/blocks/0/0": return Response.json([{ blockNumber: 0, blockHash: blockZero }]);
        case "/api/explore-deploy": return Response.json({ expr: [{ ExprInt: { data: 2_000_000 } }] });
        case "/api/deploy":
          posts.push(JSON.parse(String(init?.body)));
          return Response.json("Success");
        default: throw new Error(`unhandled test request ${path}`);
      }
    };
    const node = new RNode(testnetRelease.endpoint);
    await node.submit("Nil", key);
    ok("testnet deploy signs the committed genesis",
      posts.length === 1 && posts[0].signature === signDeployData(
        posts[0].data as typeof data, key, testnetRelease.genesisBlockHash).signature);
    observed = "01".repeat(32);
    let rejected = false;
    try { await node.submit("Nil", key, undefined, beforeSend); } catch (e) { rejected = /expected genesis/.test(String(e)); }
    ok("testnet reset stops the write before signing and POST", rejected && signed === 0 && posts.length === 1);

    observed = undefined;
    await node.submit("Nil", key);
    ok("a missing shard genesis field still uses D-1 signing with block zero",
      posts.length === 2 && posts[1].signature === signDeployData(
        posts[1].data as typeof data, key, blockZero).signature);

    const local = new RNode("http://127.0.0.1:40403", blockZero);
    build = "RChain Node 0.1.0 (bc80abbba42661f0252c04f931e6a4ac58bb6737)";
    rejected = false;
    try { await local.submit("Nil", key, undefined, beforeSend); } catch (e) { rejected = /predates genesis-bound/.test(String(e)); }
    ok("the bundled legacy localnet build refuses before signing and POST", rejected && signed === 0 && posts.length === 2);

    build = "rholo node 0.1.0 (a5259969a7c5673ccdfc5dad97981d0a3607fcf0)";
    blockZero = "edd277849ea96848f983d854fa8eb92d942fda2e6b9d4937d4827da423a9f8d9";
    await new RNode("https://playground.rhobot.net").submit("Nil", key);
    ok("the pinned legacy Playground still uses legacy signing",
      posts.length === 3 && posts[2].signature === signLegacyDeployData(posts[2].data as typeof data, key).signature);
    rejected = false;
    try { await local.submit("Nil", key, undefined, beforeSend); } catch (e) { rejected = /predates genesis-bound/.test(String(e)); }
    ok("the same build at a different endpoint cannot use legacy signing", rejected && signed === 0 && posts.length === 3);

    // The Dec 24 reset kept the endpoint and shard but retired this chain (Rholo #783).
    const retiredNetwork = "testnet-c21611d1de2d748";
    const retiredGenesis = "c21611d1de2d748727489cca89fdaed7e9187f0235e7e10f41bff6ec6b7acdd3";
    const refusedBeforeWrite = async (candidate: RNode): Promise<boolean> => {
      const nPosts = posts.length, nSigned = signed;
      try { await candidate.submit("Nil", key, undefined, beforeSend); }
      catch (e) { return /different chain/.test(String(e)) && signed === nSigned && posts.length === nPosts; }
      return false;
    };
    build = undefined;
    servedNetworkId = retiredNetwork;
    observed = retiredGenesis;
    ok("the retired Testnet at the public URL is refused before signing or POST", await refusedBeforeWrite(node));

    servedNetworkId = testnetRelease.networkId;
    observed = testnetRelease.genesisBlockHash;
    ok("a stale selected Testnet genesis blocks writes on the new chain",
      await refusedBeforeWrite(new RNode(testnetRelease.endpoint, retiredGenesis)));
  } finally { globalThis.fetch = savedFetch; }
}


// A failed read has three different meanings, and the card must not turn a
// temporary refusal into a lost community (rhogov#122). The first case is the
// playground's verbatim 503 body.
ok("a new browser starts on the testnet", setupNode.value === testnetRelease.endpoint, setupNode.value);
ok("a throttled node is busy, not a missing contract", chainFailure("resource state throttled: headroom below the throttle floor (528 MiB available); new deploy and explore work is refused while the node is throttled") === "busy");
ok("a critical node is busy", chainFailure("resource state critical: headroom below the critical floor (210 MiB available)") === "busy");
ok("an unavailable node is busy", chainFailure("resource state unavailable: resource facts are unreadable") === "busy");
ok("a bare HTTP 503 is busy", chainFailure("HTTP 503") === "busy");
ok("a short throttled body is busy", chainFailure("throttled") === "busy");
ok("a refusal that mentions the network is still busy", chainFailure("resource state throttled on network playground: headroom below the throttle floor") === "busy");
ok("a node that never answered is unreachable", chainFailure("Can't reach the node at https://playground.rhobot.net (Failed to fetch)") === "unreachable");
ok("a missing contract stays a contract failure", chainFailure("unexpected answer: nothing readable") === "contracts");

// RhoExpr: both the C38 `data` envelope and the older bare form.
ok("decode envelope int", decode({ ExprInt: { data: 42 } }) === 42);
ok("decode bare int", decode({ ExprInt: 42 }) === 42);
ok("decode envelope map", eq(decode({ ExprMap: { data: { a: { ExprString: { data: "x" } } } } }), { a: "x" }));
ok("decode bare map as pairs", eq(decode({ ExprMap: [["a", { ExprInt: 1 }]] }), { a: 1 }));
ok("decode tuple → array", eq(decode({ ExprTuple: { data: [{ ExprBool: { data: true } }, { ExprString: { data: "s" } }] } }), [true, "s"]));
ok("decode unforgeable", eq(decode({ ExprUnforg: { data: { UnforgPrivate: { data: "ab" } } } }), { unforgeable: "UnforgPrivate", hex: "ab" }));

// The REV address derivation matches quantum-os localnet wallet.txt for alice.
ok("rev address of alice", revAddressOf("0b60b3ffcc43a607e037c3da3c1ed366261d742288abdf92d53cf80b9e3cf98f") === "1111bn92xHbttqWHEXqD8PiykFxgeUjizzquT6JRePj2pAoHFAuiK");

// Group decoding.
const g = toGroup("g", { name: "G", policy: "invite", admins: { a: true }, members: { a: { role: "admin", label: "G" }, b: { role: "member", label: "Bee" } }, invited: { c: true }, deleg: { b: "a" }, topic: {}, ratings: { a: { b: 3 } }, censures: { a: { b: true } } })!;
ok("toGroup", g.policy === "invite" && g.members.length === 2 && eq(g.invited, ["c"]) && eq(g.censures, { a: ["b"] }) && g.ratings.a.b === 3, g);

// Requests to join: pending until invited or a member; admins are prompted per group, or per council.
const asked = { ...g, asked: ["b", "c", "d", "e"] };
ok("pending = asked, not a member, not invited", eq(pendingOf(asked), ["d", "e"]), pendingOf(asked));
const council = { ...g, id: "council-x", name: "X", asked: [] }, chamber = { ...asked, id: "council-x.val", name: "Validators" };
ok("a chamber's requests point at its council", eq(asking([council, chamber, { ...asked, id: "plain" }], "a"), [{ name: "X", n: 2, to: "/c/council-x" }, { name: "G", n: 2, to: "/g/plain/members" }]), asking([council, chamber, { ...asked, id: "plain" }], "a"));
ok("only admins are asked", asking([chamber], "b").length === 0);

// Estimates and the median.
ok("estimate round trip", eq(parseEstimate(estimateBallot({ "c.dev": 30, "c.val": 70 })), { "c.dev": 30, "c.val": 70 }));
ok("malformed estimate entries ignored", eq(parseEstimate(["x=1", "junk", "y=-3", "z=abc"]), { x: 1 }));
const issue = (ballots: Record<string, string[]>) => ({ ballots } as any);
let p = chamberPower(["a", "b"], null);
ok("no estimates → equal power", p.share.a === 0.5 && p.share.b === 0.5 && p.estimators === 0, p);
p = chamberPower(["a", "b", "c"], issue({ v1: ["a=60", "b=20", "c=20"], v2: ["a=20", "b=60", "c=20"], v3: ["a=1", "b=1", "c=8"] }));
// normalised: v1 60/20/20, v2 20/60/20, v3 10/10/80 → medians a 20, b 20, c 20 → equal thirds
ok("median resists one extreme estimate", Math.abs(p.share.c - 1 / 3) < 1e-9 && p.estimators === 3, p);
p = chamberPower(["a", "b"], issue({ v1: ["a=3", "b=1"] }));
ok("only proportions matter", p.share.a === 0.75, p);
// A stakeholder group added after people estimated: older ballots don't name it.
p = chamberPower(["a", "b", "n"], issue({ v1: ["a=50", "b=50"], v2: ["a=30", "b=70"], v3: ["a=20", "b=40", "n=40"] }));
// a: 50, 30, 20 → 30; b: 50, 70, 40 → 50; n: only v3 names it → 40; shares 30/120, 50/120, 40/120
ok("a ballot that doesn't name a group isn't a 0 for it", Math.abs(p.share.n - 40 / 120) < 1e-9 && p.coveredBy.n === 1 && p.coveredBy.a === 3 && p.estimators === 3, p);
p = chamberPower(["a", "b", "n"], issue({ v1: ["a=50", "b=50"] }));
ok("a group nobody has estimated yet has no power", p.share.n === 0 && p.share.a === 0.5 && p.coveredBy.n === 0, p);
p = chamberPower(["a", "b"], issue({ v1: ["a=1", "b=0"], v2: ["a=1", "b=0"], v3: ["a=1", "b=1"] }));
ok("an explicit 0 still counts", p.share.b === 0, p);

// Combination across stakeholder groups.
const out = (weights: Record<string, number>, ballots: Record<string, string[]>) => ({ weights, ballots, levels: {}, discredited: [], trustActive: false, winner: null, mode: "approval" });
const sA = approvalShare(["x", "y"], out({ v1: 3, v2: 1 }, { v1: ["x"], v2: ["y"] }));
ok("weighted approval share", sA.x === 0.75 && sA.y === 0.25, sA);
const sB = approvalShare(["x", "y"], out({ v3: 1 }, { v3: ["y", "y"] }));
ok("duplicate approvals count once", sB.y === 1, sB);
const groups = [{ chamber: { id: "A" }, share: sA }, { chamber: { id: "B" }, share: sB }, { chamber: { id: "C" }, share: { x: 0, y: 0 } }] as any;
const c = combine(["x", "y"], groups, { share: { A: 0.5, B: 0.3, C: 0.2 }, median: {}, estimators: 0, coveredBy: {} });
ok("Σ power × share", Math.abs(c.score.x - 0.375) < 1e-9 && Math.abs(c.score.y - 0.425) < 1e-9 && c.winner === "y", c);
const t = combine(["x", "y"], [{ chamber: { id: "A" }, share: { x: 0.5, y: 0.5 } }] as any, { share: { A: 1 }, median: {}, estimators: 0, coveredBy: {} });
ok("a tie names no winner", t.winner === null && eq(t.tie.sort(), ["x", "y"]), t);
ok("vote counts: one per person per option, unknown options ignored",
  eq(approvals(["x", "y", "z"], { a: ["x", "y"], b: ["x", "x"], c: ["w"] }), { x: 2, y: 1, z: 0 }));

// Gates (councils): a phase moves on by itself when its gates hold, from public data alone.
{
  const pw = { share: { A: 0.6, B: 0.4 }, median: {}, estimators: 0, coveredBy: {} };
  const dec = { options: ["x", "y"], status: "open", ballots: {} } as any;
  const board = (points: string[], ballots: Record<string, string[]>) => ({ options: points, ballots }) as any;
  const res = (a: Record<string, number>, b: Record<string, number> | null) => [
    { chamber: { id: "A", name: "Users" }, share: a, ballots: 2 },
    { chamber: { id: "B", name: "Validators" }, share: b ?? {}, ballots: b ? 1 : 0 },
  ] as any;
  const two = [encodeArg("pro", "x", "fast"), encodeArg("con", "x", "risky")];
  const quiet = { decision: dec, args: board([], {}), results: res({}, null), power: pw };
  ok("gate: no points, deliberation stays", phaseOf("deliberate", false, quiet).phase === "deliberate");
  ok("gate: says what it waits for", checkGate({ kind: "points", min: 2 }, quiet).says === "0 of 2 points for or against");
  const debated = { ...quiet, args: board(two, { p: [two[0]], r: [two[1]] }) };
  ok("gate: two points and two endorsers open voting", eq(phaseOf("deliberate", false, debated), { ...phaseOf("deliberate", false, debated), phase: "vote", auto: true }));
  ok("gate: one endorser is not enough", phaseOf("deliberate", false, { ...debated, args: board(two, { p: two }) }).phase === "deliberate");
  ok("gate: a silent group blocks the decision", phaseOf("vote", false, { ...debated, results: res({ x: 1 }, null) }).waiting.some((w) => !w.met && w.says === "not yet voted: Validators"));
  // x: 0.6×0.9 + 0.4×0.5 = 0.74 ≥ 2/3 → decided by the gate; y: 0.6×0.1 + 0.4×0.5 = 0.26
  const strong = { ...debated, results: res({ x: 0.9, y: 0.1 }, { x: 0.5, y: 0.5 }) };
  ok("gate: strong trust-weighted support decides", phaseOf("vote", false, strong).phase === "decided");
  ok("gate: from deliberation straight through when everything holds", eq([phaseOf("deliberate", false, strong).phase, phaseOf("deliberate", false, strong).auto], ["decided", true]));
  // x: 0.6×0.6 + 0.4×0.5 = 0.56 < 2/3
  ok("gate: weaker support keeps voting open", phaseOf("vote", false, { ...debated, results: res({ x: 0.6, y: 0.4 }, { x: 0.5, y: 0.5 }) }).phase === "vote");
  ok("gate: a facilitator's hold stops it", phaseOf("deliberate", true, strong).phase === "deliberate");
  ok("gate: a closed decision does not move", phaseOf("vote", false, { ...strong, decision: { ...dec, status: "closed" } }).phase === "vote");
}

// Council definitions: checked before signing, created as conventions, exported back.
{
  const T = RHOLO_TEMPLATE;
  const good = checkDefinition(JSON.parse(JSON.stringify(T)));
  ok("definition: the rholo template checks", !!good.def && good.errors.length === 0, good.errors);
  ok("definition: the checked template preserves the voluntary charter", eq(good.def?.charter, VOLUNTARY_CHARTER));
  const errs = (d: any, ex?: Set<string>) => checkDefinition(d, ex).errors;
  for (const charter of [null, { ...VOLUNTARY_CHARTER, version: "2" }, { ...VOLUNTARY_CHARTER, clause: "Different clause" }, { ...VOLUNTARY_CHARTER, outcomeRule: "" }]) {
    ok("definition: a malformed or changed charter is rejected", errs({ ...T, charter }).some((e) => e.includes('"charter"')), charter);
  }
  const base = { kind: "rhogov-council-definition", version: 1 };
  const ch2 = [{ slug: "a", name: "A" }, { slug: "b", name: "B" }];
  ok("definition: not JSON-shaped is refused", errs([1]).length === 1);
  ok("definition: a council with one group is refused", errs({ ...base, councils: [{ slug: "x", name: "X", purpose: "p", chambers: [ch2[0]] }] }).some((e) => e.includes("at least two")));
  ok("definition: an existing council is not written over", errs({ ...base, councils: [{ slug: "x", name: "X", purpose: "p", chambers: ch2 }] }, new Set(["council-x"])).some((e) => e.includes("already has")));
  ok("definition: a slug with a dot is refused", errs({ ...base, councils: [{ slug: "x.y", name: "X", purpose: "p", chambers: ch2 }] }).some((e) => e.includes('"slug"')));
  ok("definition: an unknown parent is named", errs({ ...base, councils: [{ slug: "x", name: "X", purpose: "p", parent: "nope", chambers: ch2 }] }).some((e) => e.includes('"nope"')));
  ok("definition: a parent loop is refused", errs({ ...base, councils: [
    { slug: "x", name: "X", purpose: "p", chambers: ch2 },
    { slug: "y", name: "Y", purpose: "p", parent: "z", chambers: ch2 }, { slug: "z", name: "Z", purpose: "p", parent: "y", chambers: ch2 }] }).some((e) => e.includes("circle")));
  ok("definition: a child can't be created before its later parent", errs({ ...base, councils: [
    { slug: "x", name: "X", purpose: "p", chambers: ch2 }, { slug: "y", name: "Y", purpose: "p", parent: "x", later: true, chambers: ch2 },
    { slug: "z", name: "Z", purpose: "p", parent: "y", chambers: ch2 }] }).some((e) => e.includes("Mark it")));
  const now = T.councils.filter((c) => !c.later);
  const gc = groupCalls(now);
  ok("definition: one group deploy creates the council and its chambers", gc.length === 8 && gc[0][1][0] === '"council-rholo-network"' && gc[1][1][0] === '"council-rholo-network.validators"' && gc[1][1][2] === '"invite"', gc.map((c) => c[1][0]));
  const ic = issueCalls(T, now, "me");
  const pl = readPlacement(JSON.parse(ic[1][1][2]));
  ok("definition: the stored title has no backslash for the rholang parser to refuse", !ic[1][1][2].includes("\\"), ic[1][1][2].slice(0, 80));
  ok("definition: the source council records the whole file", sourceOf(T) === "council-rholo-network" && pl?.parent === null && pl?.def?.councils.length === T.councils.length, pl);
  ok("definition: the source records the charter in the file", eq(pl?.def?.charter, VOLUNTARY_CHARTER));
  const { charter: _charter, ...legacy } = T;
  const storedLegacy = readPlacement(encodeURIComponent(JSON.stringify({ parent: null, source: sourceOf(legacy), def: legacy })));
  ok("definition: old stored records read without claiming a charter", !!storedLegacy?.def && storedLegacy.def.charter === undefined, storedLegacy);
  const importedLegacy = readPlacement(JSON.parse(issueCalls(legacy, now, "me")[1][1][2]));
  ok("definition: loading a legacy file records the charter", eq(importedLegacy?.def?.charter, VOLUNTARY_CHARTER), importedLegacy);
  const child = readPlacement(JSON.parse(issueCalls(T, [T.councils[1]], "me")[1][1][2]));
  ok("definition: a later council records its parent, not the file", child?.parent === "council-rholo-network" && child.source === "council-rholo-network" && !child.def, child);
  ok("definition: a later council stores the inherited charter", eq(child?.charter, VOLUNTARY_CHARTER), child);
  const legacyChild = readPlacement(JSON.parse(issueCalls(legacy, [legacy.councils[1]], "me")[1][1][2]));
  ok("definition: a later council from a legacy file still records the charter", eq(legacyChild?.charter, VOLUNTARY_CHARTER), legacyChild);
  ok("definition: later councils wait under their parent", laterUnder(T, "council-rholo-network", new Set(["council-rholo-network", "council-rholo-fees"])).length === 5);
  const built = [
    { cid: "council-rholo-network", name: "Net", purpose: "p", parent: null, chambers: [{ id: "council-rholo-network.users", name: "Users", policy: "open" as const }, { id: "council-rholo-network.validators", name: "Validators", policy: "invite" as const }] },
    { cid: "council-rholo-fees", name: "Fees", purpose: "q", parent: "council-rholo-network", chambers: [{ id: "council-rholo-fees.users", name: "Users", policy: "open" as const }, { id: "council-rholo-fees.providers", name: "Providers", policy: "open" as const }] },
    { cid: "council-other", name: "Other", purpose: "r", parent: null, chambers: [] },
  ];
  const ex = exportDefinition("council-rholo-network", built, T);
  ok("definition: export round-trips through the checker", checkDefinition(ex).errors.length === 0, checkDefinition(ex).errors);
  ok("definition: export retains the voluntary charter", eq(checkDefinition(ex).def?.charter, VOLUNTARY_CHARTER));
  ok("definition: export keeps the tree and the councils not yet created", eq(ex.councils.map((c) => c.slug).sort(), T.councils.map((c) => c.slug).sort()) && ex.councils.find((c) => c.slug === "rholo-fees")?.parent === "rholo-network" && !ex.councils.find((c) => c.slug === "rholo-fees")?.later);
  ok("definition: export from a sub-council makes it the top", (() => { const e = exportDefinition("council-rholo-fees", built); return e.councils.length === 1 && !e.councils[0].parent; })());
}

// Choosing a person by name or address.
{
  const A = "1111bn92xHbttqWHEXqD8PiykFxgeUjizzquT6JRePj2pAoHFAuiK", B = "1111pJu4TJaJDNJDTinnftr2fcHvMfnDeTRXRzwgPfwuKmGMa5juj";
  const C = "1111gW5kkGxHg7xDg6dRkZx2f7qxTizJzaCH9VEM1oJKWRvSX9Sk5";
  const people: Record<string, string> = { [A]: "Aria", [B]: "Jim", [C]: "jim" };
  const r1 = resolvePerson(" Aria ", people);
  ok("a name resolves, ignoring surrounding space", r1.ok && r1.addr === A);
  ok("capitals count: Jim and jim are two people", (() => { const x = resolvePerson("Jim", people), y = resolvePerson("jim", people); return x.ok && y.ok && x.addr === B && y.addr === C; })());
  ok("a name in the wrong case is not someone else's", !resolvePerson("aria", people).ok);
  const r2 = resolvePerson(B, people);
  ok("an address is taken as typed", r2.ok && r2.addr === B && r2.name === "Jim");
  const r5 = resolvePerson("Zed", people);
  ok("an unknown name is refused", !r5.ok && r5.why === "unknown");
  const r6 = resolvePerson("1111bn92xHbttqWHEX", people);
  ok("text starting with a digit is an address, and a cut-short one is called out", !r6.ok && r6.why === "bad-address");
  ok("names that start with what's typed are offered", eq(suggestNames("J", ["Jim", "jim", "Jo", "Aria"]), ["Jim", "Jo", "jim"]));
  ok("…none once it reads as an address", eq(suggestNames("11", ["11 is not a name"]), []));
  const nm = (a: string) => people[a];
  ok("filtering people: names starting with what's typed, exact capitals first", eq(filterPeople("j", [A, B, C], nm), [C, B]));
  ok("…an empty filter keeps everyone; digits filter by address", eq(filterPeople("", [A, B], nm), [A, B]) && eq(filterPeople("1111pJ", [A, B, C], nm), [B]));
  ok("look-alikes are one name: Greek α, Cyrillic а, fullwidth, zero-width", looksLike("Ada", "Adα") && looksLike("Ada", "Аda") && looksLike("Ada", "Ａｄａ") && looksLike("Ada", "Ad\u200Ba"));
  ok("…and shapes that coincide: l/I/1, O/0, rn/m", looksLike("Ian", "lan") && looksLike("B0b", "BOb") && looksLike("Kim", "Kirn"));
  ok("capitals still count where shapes differ", !looksLike("Jim", "jim") && !looksLike("Ada", "ada"));
  ok("mixed alphabets and invisible characters are refused", nameError("Adα") !== "" && nameError("Ad\u200Ba") !== "" && nameError("Αδα") === "" && nameError("Анна") === "");
  ok("a name can't start with a digit", nameError("1st") !== "" && nameError("Ada") === "" && nameError("  ") !== "");
}

// Names belong to one community (#38a): a group label learned in A isn't shown in B.
{
  const A = { name: "A", node: "http://n", inbox: "rho:id:a1", group: "rho:id:a2", issue: "rho:id:a3" };
  const B = { name: "B", node: "http://n", inbox: "rho:id:b1", group: "rho:id:b2", issue: "rho:id:b3" };
  addCommunity(A); addCommunity(B);
  setActive(A.group);
  learnNames([{ addr: "1111T", label: "Treasurer" }, { addr: "1111U", label: "Ada" }, { addr: "1111V", label: "Adα" }]);
  ok("look-alike labels are numbered, neither shown as the owner", addressBook.value["1111U"] === "Ada (1)" && addressBook.value["1111V"] === "Adα (2)" && !!nameNotes.value["1111U"]);
  ok("a label shows in the community that gave it", addressBook.value["1111T"] === "Treasurer");
  setActive(B.group);
  learnNames([]);
  ok("…and not in another community", addressBook.value["1111T"] === undefined);

  const C = { name: "C", node: "http://n", inbox: "rho:id:c1", group: "rho:id:c2", issue: "rho:id:c3" };
  addCommunity(C);
  setActive(C.group);
  learnListed({ "1111A": "Ada", "1111B": "Adα" });
  ok("two claimed look-alikes are both numbered",
    addressBook.value["1111A"] === "Ada (1)" && addressBook.value["1111B"] === "Adα (2)", addressBook.value);
  setActive(null);
}

// A timeout is not terminal. Only finality on the original chain clears a receipt.
{
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const originalTimeout = globalThis.setTimeout;
  let now = 0;
  let reads = 0;
  const genesis = "22".repeat(32);
  const blockHash = "11".repeat(32);
  const node = new RNode("http://offline", genesis);
  try {
    Date.now = () => now;
    globalThis.setTimeout = ((fn: () => void, delay = 0) => {
      now += delay;
      queueMicrotask(fn);
      return 0;
    }) as unknown as typeof setTimeout;
    globalThis.fetch = async () => { reads++; return new Response("unavailable", { status: 503 }); };
    let caught: unknown;
    try { await node.outcome("sig", { timeoutMs: 120_000, unconfirmed: true }); }
    catch (e) { caught = e; }
    ok("all settlement reads unavailable keeps the original signature pending",
      reads > 0 && caught instanceof StillUnknown && caught.sig === "sig" && /Don't repeat/.test(caught.message));

    let row = { deployId: "sig", stage: "includedUnfinalized", finalized: false, blockHash, settlementConfirmed: false };
    let executionReads = 0;
    globalThis.fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/v1/deploy-settlement/sig") return Response.json(row);
      if (path === "/api/blocks/0/0") return Response.json([{ blockNumber: 0, blockHash: genesis }]);
      if (path === "/api/v1/deploy-status/sig") {
        executionReads++;
        return Response.json({ ProcessedWithSuccess: { deployResult: [{ ExprInt: { data: 7 } }], block: { blockHash } } });
      }
      throw new Error(`unhandled test request ${path}`);
    };
    ok("inclusion alone does not clear pending status", await node.deployStatus("sig") === "waiting");
    caught = undefined;
    try { await node.outcome("sig", { timeoutMs: 900 }); } catch (e) { caught = e; }
    ok("inclusion does not return execution results before finality", caught instanceof StillUnknown && executionReads === 0);
    row = { ...row, stage: "finalizedSuccess", finalized: true, settlementConfirmed: true };
    const outcome = await node.outcome("sig", { timeoutMs: 900 });
    ok("a finalized receipt reads the result from the same block", eq(outcome, [7]) && executionReads === 1);
    let refused = false;
    try { await new RNode("http://offline", "33".repeat(32)).deployStatus("sig"); }
    catch (e) { refused = e instanceof StillUnknown; }
    ok("a terminal result on another genesis cannot clear the original receipt", refused);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    globalThis.setTimeout = originalTimeout;
  }
}

// The same write cannot be started twice while the first is still in flight (#63).
{
  const g = globalThis as any;
  g.location ??= { hash: "", origin: "http://unit", pathname: "/" };
  g.window ??= { addEventListener() {}, removeEventListener() {}, scrollTo() {}, innerWidth: 1024, innerHeight: 768 };
  // act() refuses a write when it can't read its record of pending writes, so give it storage.
  const hadStorage = "localStorage" in g, mem = new Map<string, string>();
  if (!hadStorage) g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k), key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
  const { act } = await import("../src/ui/kit");
  let finish!: (value: number) => void;
  let secondRan = false;
  const first = act("First title", () => new Promise<number>((resolve) => { finish = resolve; }), { risk: "routine", key: "same-write" });
  await Promise.resolve();
  const second = await act("Changed title", async () => { secondRan = true; return 2; }, { risk: "routine", key: "same-write" });
  ok("an in-flight write rejects a duplicate identity even if its title changes", second === undefined && !secondRan, { second, secondRan });
  finish(1);
  await first;
  if (!hadStorage) delete g.localStorage;
}

// Membership: one chain-derived status, a scoped last-known cache, and the
// Inbox rows built from chain state plus the local note archive.
{
  const ALICE_KEY = "0b60b3ffcc43a607e037c3da3c1ed366261d742288abdf92d53cf80b9e3cf98f";
  const BOB_KEY = "13487106542b1c1472c4af4bf29031ecbad42464a82e38b6f0e18a09bbf54f12";
  const alice = revAddressOf(ALICE_KEY), bob = revAddressOf(BOB_KEY);
  const A = { name: "A", node: "http://n", inbox: "rho:id:a1", group: "rho:id:a2", issue: "rho:id:a3" };
  const B = { name: "B", node: "http://n", inbox: "rho:id:b1", group: "rho:id:b2", issue: "rho:id:b3" };
  const grp = (id: string, o: Partial<Group> = {}): Group => ({
    id, name: o.name ?? id, policy: o.policy ?? "invite",
    admins: o.admins ?? [], members: o.members ?? [], invited: o.invited ?? [], asked: o.asked ?? [],
    deleg: {}, topic: {}, ratings: {}, censures: {},
  });
  const read = (ids: string[], groups: Group[], unreadable: string[] = []): GroupsRead => ({ ids, groups, unreadable });

  addCommunity(A); addCommunity(B);
  setActive(A.group); setKey(ALICE_KEY);

  const sg = grp("s", { admins: ["a"], members: [
    { addr: "a", role: "admin", label: "" }, { addr: "b", role: "member", label: "" },
  ], invited: ["c"], asked: ["c", "e"] });
  ok("admin outranks member, invited, asked and none",
    membershipStatus(sg, "a") === "admin" && membershipStatus(sg, "b") === "member" &&
    membershipStatus(sg, "c") === "invited" && membershipStatus(sg, "e") === "asked" &&
    membershipStatus(sg, "d") === "none");

  const g1 = grp("g1", { name: "G1", members: [{ addr: alice, role: "member", label: "" }] });
  const g2 = grp("g2", { name: "G2", invited: [alice] });
  learnGroups([g1], { community: A, addr: alice }, read(["g1"], [g1]));
  ok("a member is learned", membershipOf("g1")?.status === "member");
  learnGroups([g2], { community: A, addr: alice }, read(["g1", "g2"], [g2]));
  ok("a partial read merges and keeps the other group", membershipOf("g1")?.status === "member" && membershipOf("g2")?.status === "invited");
  learnGroups([grp("g1", { name: "G1" })], { community: A, addr: alice }, read(["g1", "g2"], [grp("g1", { name: "G1" })]));
  ok("leaving deletes the entry", membershipOf("g1") === undefined && membershipOf("g2")?.status === "invited");
  learnGroups([], { community: A, addr: alice }, read(["g2"], [], []));
  ok("a full read prunes groups no longer listed", membershipOf("g1") === undefined);
  learnGroups([g2], { community: A, addr: alice }, read(["g2"], [g2]));
  learnGroups([], { community: A, addr: alice }, read(["g1", "g2"], [], ["g1"]));
  ok("an unreadable group keeps its last-known status", membershipOf("g2")?.status === "invited");

  setActive(B.group);
  learnGroups([], { community: B, addr: alice }, read([], []));
  ok("switching community clears the snapshot", membershipOf("g2") === undefined);
  learnGroups([g2], { community: A, addr: alice }, read(["g2"], [g2]));
  ok("a late read from another community is ignored", membershipOf("g2") === undefined);

  setActive(A.group);
  learnGroups([g2], { community: A, addr: alice }, read(["g2"], [g2]));
  setKey(BOB_KEY);
  learnGroups([], { community: A, addr: bob }, read([], []));
  ok("switching key clears the snapshot", membershipOf("g2") === undefined);
  learnGroups([g2], { community: A, addr: alice }, read(["g2"], [g2]));
  ok("a late read for the old key is ignored", membershipOf("g2") === undefined);

  const valid = { v: 1, at: 123, entries: [{ gid: "g1", name: "G1", policy: "invite", status: "invited", at: 100 }] };
  ok("a valid membership cache is read", readMembershipCache(valid)?.entries.length === 1);
  ok("an old cache version is dropped", readMembershipCache({ ...valid, v: 2 }) === null);
  ok("a bad status is dropped",
    readMembershipCache({ ...valid, entries: [{ ...valid.entries[0], status: "maybe" }] })?.entries.length === 0);
  ok("membership keys are scoped by community and key",
    membershipKey(alice, A.group) !== membershipKey(bob, A.group) &&
    membershipKey(alice, A.group) !== membershipKey(alice, B.group));

  // Inbox invitation rows: chain state first, notes second.
  const note = (gid: string, at = 1, group = "G"): InboxMessage =>
    ({ from: "b", type: "invite", at, fields: { gid, group, body: "hello" } });
  const cachedInvite: MembershipEntry = { gid: "c1", name: "C1", policy: "invite", status: "invited", at: 50 };
  const cachedMember: MembershipEntry = { gid: "c2", name: "C2", policy: "invite", status: "member", at: 50 };
  const cachedAsk: MembershipEntry = { gid: "c3", name: "C3", policy: "invite", status: "asked", at: 50 };

  const pending = read(["g1"], [grp("g1", { name: "G1", invited: ["a"] })]);
  const pendingRows = inviteRows({ read: pending, cached: {}, archive: [], me: "a" });
  ok("a chain invitation needs no note", pendingRows.length === 1 && pendingRows[0].state === "pending" &&
    !!pendingRows[0].group && !pendingRows[0].note);
  const askedRows = inviteRows({ read: read(["g1"], [grp("g1", { name: "G1", asked: ["a"] })]), cached: {}, archive: [], me: "a" });
  ok("a request to join needs no note", askedRows.length === 1 && askedRows[0].state === "asked" && !!askedRows[0].group);

  const member = read(["g1"], [grp("g1", { name: "G1", members: [{ addr: "a", role: "member", label: "" }] })]);
  const memberRows = inviteRows({ read: member, cached: {}, archive: [note("g1")], me: "a" });
  ok("an old note follows the live membership", memberRows.length === 1 && memberRows[0].state === "member" && !!memberRows[0].note);

  const open = read(["g1"], [grp("g1", { policy: "open" })]);
  ok("a note for an open group reads as open",
    inviteRows({ read: open, cached: {}, archive: [note("g1")], me: "a" })[0].state === "open");
  const closed = read(["g1"], [grp("g1", { policy: "invite" })]);
  ok("a note for an invite-only group with no invitation reads as closed",
    inviteRows({ read: closed, cached: {}, archive: [note("g1")], me: "a" })[0].state === "closed");
  ok("a note for a group not in the community reads as missing",
    inviteRows({ read: read([], []), cached: {}, archive: [note("g1")], me: "a" })[0].state === "missing");
  ok("an unreadable group reads as unknown",
    inviteRows({ read: read(["g1"], [], ["g1"]), cached: {}, archive: [note("g1")], me: "a" })[0].state === "unknown");

  const cachedRows = inviteRows({ read: undefined, cached: { c1: cachedInvite }, archive: [], me: "a" });
  ok("the last-known cache can show a pending invitation",
    cachedRows.length === 1 && cachedRows[0].state === "pending" && !cachedRows[0].group && cachedRows[0].lastKnown === 50);
  ok("a cached membership with no note is not listed",
    inviteRows({ read: undefined, cached: { c2: cachedMember }, archive: [], me: "a" }).length === 0);
  const cachedAskRows = inviteRows({ read: undefined, cached: { c3: cachedAsk }, archive: [], me: "a" });
  ok("the last-known cache can show a join request",
    cachedAskRows.length === 1 && cachedAskRows[0].state === "asked" && cachedAskRows[0].lastKnown === 50);
  const dup = inviteRows({ read: pending, cached: {}, archive: [note("g1", 1), note("g1", 2)], me: "a" });
  ok("duplicate notes make one row, newest first",
    dup.length === 1 && dup[0].notes.length === 2 && dup[0].note?.at === 2);
  const forged = inviteRows({ read: closed, cached: {}, archive: [note("g1")], me: "a" });
  ok("a message cannot make a group an invitation", forged[0].state === "closed");
  const lastKnown = inviteRows({ read: read(["c1"], [], ["c1"]), cached: { c1: cachedInvite }, archive: [note("c1")], me: "a" });
  ok("last-known status fills an unreadable group",
    lastKnown[0].state === "pending" && lastKnown[0].lastKnown === 50);

  setKey(null);
  setActive(null);
}

// Arguments.
ok("argument round trip keeps pipes in text", eq(decodeArg(encodeArg("con", "2s", "a | b")), { raw: "con|2s|a | b", side: "con", option: "2s", text: "a | b" }));
ok("non-argument rejected", decodeArg("hello") === null);

// Recorded results (RT-13). Closing a vote records the node's answer and the weights it
// was taken over, so the record can be checked against the weights rather than against a
// tally that keeps moving. Records made before that are a bare winner string.
{
  const frozen = readRecord({ winner: "Alpha", weight: 7, ballots: 3 });
  ok("a frozen record gives back what it was taken over", frozen.winner === "Alpha" && frozen.weight === 7 && frozen.ballots === 3 && frozen.frozen);
  ok("a frozen record with no winner reads as no winner", readRecord({ winner: null }).winner === null);
  const legacy = readRecord("Beta");
  ok("an older bare-string record still reads, and is not claimed as frozen", legacy.winner === "Beta" && !legacy.frozen);
  ok("a value that is neither shape reads as nothing rather than guessing", readRecord([]).winner === null && !readRecord([]).frozen);
}

// Local archive transfer (#2).
{
  const c = {
    name: "C",
    node:
      "https://node.example",
    inbox:
      "rho:id:inbox",
    group:
      "rho:id:group",
    issue:
      "rho:id:issue",
  };

  const m = {
    from:
      "1111bn92xHbttqWHEXqD8PiykFxgeUjizzquT6JRePj2pAoHFAuiK",
    type: "note",
    at: 42,
    fields: {
      subject:
        "Tea",
      body:
        "سلام <script>text</script>",
    },
  };

  const text =
    exportInboxArchive(
      "recipient",
      c,
      [m],
    );

  const bundle =
    JSON.parse(text);

  const rejects = (
    v: unknown,
    addr = "recipient",
    scope = c,
  ) => {
    try {
      parseInboxArchive(
        typeof v ===
            "string"
          ? v
          : JSON.stringify(
            v,
          ),
        addr,
        scope,
      );

      return false;
    } catch {
      return true;
    }
  };

  const errorOf = (
    v: unknown,
    addr = "recipient",
    scope = c,
  ) => {
    try {
      parseInboxArchive(
        typeof v ===
            "string"
          ? v
          : JSON.stringify(
            v,
          ),
        addr,
        scope,
      );

      return "";
    } catch (e) {
      return e instanceof Error
        ? e.message
        : String(e);
    }
  };

  ok(
    "archive round trip preserves Unicode and literal markup",
    eq(
      parseInboxArchive(
        text,
        "recipient",
        c,
      ).messages,
      [m],
    ),
  );

  ok(
    "a keystore file given to the archive import says where keys go",
    /keystore file \(your key\).*I have a key/.test(
      errorOf({ version: 3, id: "x", address: "ab", crypto: { cipher: "aes-128-ctr" } }),
    ),
  );

  ok(
    "empty archive round trip",
    parseInboxArchive(
      exportInboxArchive(
        "recipient",
        c,
        [],
      ),
      "recipient",
      c,
    ).messages.length === 0,
  );

  ok(
    "archive exports only format, scope and messages",
    eq(
      Object.keys(
        bundle,
      ).sort(),
      [
        "community",
        "format",
        "messages",
        "recipient",
        "version",
      ],
    ),
  );

  ok(
    "wrong recipient is refused",
    rejects(
      text,
      "another",
    ),
  );

  for (
    const k of [
      "node",
      "inbox",
      "group",
      "issue",
    ] as const
  ) {
    ok(
      `wrong archive ${k} is refused`,
      rejects(
        text,
        "recipient",
        {
          ...c,
          [k]: "other",
        },
      ),
    );
  }

  ok(
    "invalid JSON is refused",
    rejects("{"),
  );

  const newerMessage =
    errorOf({
      ...bundle,
      version: 2,
    });

  ok(
    "newer archive version says to update rhogov",
    /newer rhogov/i.test(
      newerMessage,
    ) &&
      /update rhogov/i.test(
        newerMessage,
      ),
    newerMessage,
  );

  const oldMessage =
    errorOf({
      ...bundle,
      version: 0,
    });

  ok(
    "older unsupported archive version has a distinct format error",
    /unsupported rhogov inbox format/i.test(
      oldMessage,
    ),
    oldMessage,
  );

  ok(
    "wrong archive format is refused",
    rejects({
      ...bundle,
      format: "other",
    }),
  );

  ok(
    "non-string message fields are refused",
    rejects({
      ...bundle,
      messages: [
        {
          ...m,
          fields: {
            body: {},
          },
        },
      ],
    }),
  );

  ok(
    "invalid sender addresses are refused",
    rejects({
      ...bundle,
      messages: [
        {
          ...m,
          from: "__proto__",
        },
      ],
    }),
  );

  ok(
    "negative timestamps are refused",
    rejects({
      ...bundle,
      messages: [
        {
          ...m,
          at: -1,
        },
      ],
    }),
  );

  ok(
    "fractional timestamps are refused",
    rejects({
      ...bundle,
      messages: [
        {
          ...m,
          at: 0.5,
        },
      ],
    }),
  );

  ok(
    "one invalid message rejects the whole file",
    rejects({
      ...bundle,
      messages: [
        m,
        null,
      ],
    }),
  );

  ok(
    "UTF-8 file byte limit is enforced",
    rejects(
      "😀".repeat(
        ARCHIVE_MAX_BYTES /
          4 +
          1,
      ),
    ),
  );

  const other = {
    ...m,
    at: 43,
  };

  const merged =
    mergeInboxArchive(
      [other],
      [m, m],
    );

  ok(
    "merge keeps existing messages and repeated messages from the file",
    eq(
      merged,
      [
        other,
        m,
        m,
      ],
    ),
  );

  ok(
    "reimport is idempotent",
    eq(
      mergeInboxArchive(
        merged,
        [m, m],
      ),
      merged,
    ),
  );

  ok(
    "existing duplicate count is never reduced",
    mergeInboxArchive(
      [m, m, m],
      [m],
    ).length === 3,
  );

  ok(
    "field ordering does not add a duplicate",
    mergeInboxArchive(
      [m],
      [
        {
          ...m,
          fields: {
            body:
              m.fields.body,
            subject:
              m.fields
                .subject,
          },
        },
      ],
    ).length === 1,
  );

  const proto =
    parseInboxArchive(
      JSON.stringify({
        ...bundle,
        messages: [
          {
            ...m,
            fields:
              JSON.parse(
                '{"__proto__":"literal"}',
              ),
          },
        ],
      }),
      "recipient",
      c,
    );

  ok(
    "special field names remain data",
    Object.getPrototypeOf(
      proto.messages[0]
        .fields,
    ) === null &&
      proto.messages[0]
        .fields
        .__proto__ ===
        "literal",
  );

  const descriptor =
    Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    );

  const memory =
    new Map<
      string,
      string
    >();

  let refuse = false;

  Object.defineProperty(
    globalThis,
    "localStorage",
    {
      configurable: true,
      value: {
        getItem: (
          key: string,
        ) =>
          memory.get(
            key,
          ) ?? null,

        setItem: (
          key: string,
          value: string,
        ) => {
          if (refuse)
            throw new Error(
              "QuotaExceededError",
            );

          memory.set(
            key,
            value,
          );
        },
      },
    },
  );

  try {
    importArchive(
      "recipient",
      c,
      [m],
    );

    ok(
      "import persists in the current address/community only",
      eq(
        archived(
          "recipient",
          c,
        ),
        [m],
      ) &&
        archived(
          "another",
          c,
        ).length === 0 &&
        archived(
          "recipient",
          {
            ...c,
            group: "other",
          },
        ).length === 0,
    );

    ok(
      "transfer reader returns the stored archive",
      eq(
        archiveForTransfer(
          "recipient",
          c,
        ),
        [m],
      ),
    );

    const slot =
      [...memory.keys()][0];

    memory.set(
      slot,
      "{",
    );

    let invalidJSON = "";

    try {
      archiveForTransfer(
        "recipient",
        c,
      );
    } catch (e) {
      invalidJSON =
        e instanceof Error
          ? e.message
          : String(e);
    }

    ok(
      "corrupt stored JSON is refused rather than treated as empty",
      /stored archive is damaged/i.test(
        invalidJSON,
      ) &&
        /report the problem/i.test(
          invalidJSON,
        ) &&
        memory.get(slot) ===
          "{",
      invalidJSON,
    );

    memory.set(
      slot,
      "{}",
    );

    let invalidShape = "";

    try {
      archiveForTransfer(
        "recipient",
        c,
      );
    } catch (e) {
      invalidShape =
        e instanceof Error
          ? e.message
          : String(e);
    }

    ok(
      "non-array stored archive is refused and kept",
      /stored archive is damaged/i.test(
        invalidShape,
      ) &&
        memory.get(slot) ===
          "{}",
      invalidShape,
    );

    const badStored =
      JSON.stringify([
        {
          ...m,
          from: "__proto__",
        },
      ]);

    memory.set(
      slot,
      badStored,
    );

    let invalidMessage = "";

    try {
      archiveForTransfer(
        "recipient",
        c,
      );
    } catch (e) {
      invalidMessage =
        e instanceof Error
          ? e.message
          : String(e);
    }

    ok(
      "legacy or malformed stored messages are refused with recovery advice",
      /older, invalid, or oversized/i.test(
        invalidMessage,
      ) &&
        /update rhogov or report the problem/i.test(
          invalidMessage,
        ) &&
        memory.get(slot) ===
          badStored,
      invalidMessage,
    );

    memory.set(
      slot,
      JSON.stringify(
        [m],
      ),
    );

    refuse = true;

    let threw = false;

    try {
      importArchive(
        "recipient",
        c,
        [other],
      );
    } catch {
      threw = true;
    }

    ok(
      "refused storage write throws and keeps the prior archive",
      threw &&
        eq(
          archived(
            "recipient",
            c,
          ),
          [m],
        ),
    );
  } finally {
    if (descriptor) {
      Object.defineProperty(
        globalThis,
        "localStorage",
        descriptor,
      );
    } else {
      delete (
        globalThis as {
          localStorage?: Storage;
        }
      ).localStorage;
    }
  }
}

// Keystore files (#86): the Web3 Secret Storage v3 test vectors, and a round trip.
{
  const secret = "7a28b5ba57c53603b0b07b56bba752f7784bf506fa95edc395f5cf6c7514fe9d";
  const vector = (kdf: string, kdfparams: object, iv: string, ciphertext: string, mac: string) => ({
    version: 3, id: "3198bc9c-6672-5ab3-d995-4942343ae5b6", address: "008aeeda4d805471df9b2a5b0f38a0c3bcba786b",
    crypto: { cipher: "aes-128-ctr", cipherparams: { iv }, ciphertext, kdf, kdfparams, mac },
  });
  const pbkdf2 = vector("pbkdf2", { c: 262144, dklen: 32, prf: "hmac-sha256", salt: "ae3cd4e7013836a3df6bd7241b12db061dbe2c6785853cce422d148a624ce0bd" },
    "6087dab2f9fdbbfaddc31a909735c1e6", "5318b4d5bcd28de64ee5559e671353e16f075ecae9f99c7a79a38af5f869aa46", "517ead924a9d0dc3124507e3393d175ce3ff7c1e96529c6c555ce9e51205e9b2");
  const scrypt = vector("scrypt", { dklen: 32, n: 262144, p: 8, r: 1, salt: "ab0c7876052600dd703518d6fc3fe8984592145b591fc8fb5c6d43190334ba19" },
    "83dbcc02d8ccb40e466191a123791e0e", "d172bf743a674da9cdad04534d56926ef8358534d458fffccd4e6ad2fbde479c", "2103ac29920d71da29f15d75b4a16dbe95cfd7ff8faea1056c33131d846e3097");
  const fails = async (f: () => Promise<unknown>, re: RegExp) => f().then(() => false, (e) => re.test(String(e?.message)));
  ok("eth address of the vector key", ethAddressOf(secret) === "008aeeda4d805471df9b2a5b0f38a0c3bcba786b");
  ok("keystore: pbkdf2 test vector opens", (await decryptKeystore(pbkdf2, "testpassword")) === secret);
  ok("keystore: scrypt test vector opens", (await decryptKeystore(JSON.stringify(scrypt), "testpassword")) === secret);
  ok("keystore: a wrong password says so", await fails(() => decryptKeystore(pbkdf2, "nope"), /Wrong password/));
  ok("keystore: a file whose address isn't its key's is refused", await fails(() => decryptKeystore({ ...pbkdf2, address: "00".repeat(20) }, "testpassword"), /doesn't match/));
  ok("keystore: not JSON says so", await fails(() => decryptKeystore("0b60b3ff", "x"), /isn't JSON/));
  const alice = "0b60b3ffcc43a607e037c3da3c1ed366261d742288abdf92d53cf80b9e3cf98f";
  const ks = await encryptKeystore(alice, "correct horse", { n: 1024, r: 8, p: 1 });
  ok("keystore: round trip", (await decryptKeystore(JSON.stringify(ks), "correct horse")) === alice);
  ok("keystore: written as v3 scrypt aes-128-ctr", ks.version === 3 && ks.crypto.kdf === "scrypt" && ks.crypto.cipher === "aes-128-ctr" && !JSON.stringify(ks).includes(alice));
  ok("keystore: recognised, a hex key isn't", looksLikeKeystore(JSON.stringify(ks)) && !looksLikeKeystore(alice));
  ok("keystore: geth file name", keystoreFileName(ks, new Date("2026-10-14T09:53:52Z")) === `UTC--2026-10-14T09-53-52.000Z--${ks.address}.json`);
}

// Per-chain state (#89): a chain is a node URL plus its genesis hash.
{
  const A = "aa".repeat(32), B = "bb".repeat(32);
  const node = "http://pg.example:40403";
  const k1 = "0b60b3ffcc43a607e037c3da3c1ed366261d742288abdf92d53cf80b9e3cf98f", k2 = "11".repeat(32);
  setSetupNode(node + "/");
  knownGenesis.value = { [node]: A }; liveGenesis.value = { [node]: A };
  ok("chain id: URL without trailing slash, plus genesis", chainIdOf(node + "/") === `${node}#${A}`);
  ok("no reset while the node serves the known chain", chainReset.value === null);
  const old = { name: "Old", node, chain: A, inbox: "rho:id:i", group: "rho:id:gold", issue: "rho:id:s" };
  const pre = { name: "Pre89", node, inbox: "rho:id:i2", group: "rho:id:gpre", issue: "rho:id:s2" };
  addCommunity(old); addCommunity(pre);
  ok("a community on the known chain is usable", !fromEarlierChain(old) && active.value?.group === "rho:id:gpre");
  setKey(k1, "Ada");
  const addr = myAddr.value;
  ok("main key and name", !!addr && displayName.value === "Ada" && !ownKeyHere.value);

  liveGenesis.value = { [node]: B };
  ok("a new genesis at the same URL is a reset", chainReset.value?.was === A && chainReset.value?.now === B, chainReset.value);
  ok("the old chain's community stays usable until the reset is accepted", !fromEarlierChain(old));
  ok("identity carries over to the reset chain", myAddr.value === addr && displayName.value === "Ada");
  knownGenesis.value = { [node]: B };
  ok("after accepting, the old community is from an earlier chain", fromEarlierChain(old) && earlier.value.some((c) => c.group === "rho:id:gold") && !usable.value.some((c) => c.group === "rho:id:gold"));
  ok("a community marked unknown is earlier too", fromEarlierChain({ ...pre, chain: UNKNOWN_CHAIN }));

  ok("a community added while the node serves a chain is stamped with it", earlier.value.some((c) => c.group === "rho:id:gpre"));
  addCommunity({ name: "New", node, inbox: "rho:id:i3", group: "rho:id:gnew", issue: "rho:id:s3" });
  ok("a community on the new chain is usable and active", active.value?.group === "rho:id:gnew" && !fromEarlierChain(active.value!));
  setKey(k2, "Bea", { here: true });
  ok("a key of this chain's own, with its own name", ownKeyHere.value && myAddr.value !== addr && displayName.value === "Bea");
  liveGenesis.value = { [node]: A }; knownGenesis.value = { [node]: A };
  addCommunity(old);
  ok("the other chain keeps the main key and name", myAddr.value === addr && displayName.value === "Ada" && !ownKeyHere.value);
  setDisplayName("Ada2");
  liveGenesis.value = { [node]: B }; knownGenesis.value = { [node]: B };
  addCommunity({ name: "New", node, chain: B, inbox: "rho:id:i3", group: "rho:id:gnew", issue: "rho:id:s3" });
  ok("renaming on one chain doesn't rename a chain with its own key", displayName.value === "Bea");
  setKey(null);
  ok("removing a chain's own key goes back to the main key and name", !ownKeyHere.value && myAddr.value === addr && displayName.value === "Ada2");
}

// Each write's review rides on its own progress callback: two writes running at
// once each review their own term, and one declining never signs the other's.
{
  const G = new Gov({ name: "R", node: "http://127.0.0.1:1", inbox: "rho:id:i", group: "rho:id:g", issue: "rho:id:s" }, () => "0b60b3ffcc43a607e037c3da3c1ed366261d742288abdf92d53cf80b9e3cf98f");
  const signedTerms: string[] = [];
  (G as unknown as { node: unknown }).node = { deploy: async (term: string) => { signedTerms.push(term); return []; } };
  const seen: Record<string, string[]> = { a: [], b: [] };
  let letA!: (ok: boolean) => void;
  const tickA: Tick = Object.assign(() => {}, { review: (term: string) => { seen.a.push(term); return new Promise<boolean>((r) => { letA = r; }); } });
  const tickB: Tick = Object.assign(() => {}, { review: async (term: string) => { seen.b.push(term); return true; } });
  const a = G.join("ga", "A", tickA).then(() => "signed", (e) => e instanceof ReviewDeclined ? "declined" : String(e));
  await new Promise((r) => setTimeout(r, 0));
  await G.join("gb", "B", tickB); // B is reviewed and signed while A is still waiting for its answer
  letA(false);
  ok("each write reviews its own term", seen.a.length === 1 && seen.a[0].includes('"ga"') && seen.b.length === 1 && seen.b[0].includes('"gb"'), seen);
  ok("a declined review signs nothing, and doesn't stop the other", (await a) === "declined" && signedTerms.length === 1 && signedTerms[0].includes('"gb"'), signedTerms);
  await G.join("gc", "C");
  ok("a write with no review step attached signs without asking", signedTerms.length === 2);
}

// Pending writes: one record per network, signer and action; storage that refuses
// or a record that can't be read never passes for "nothing pending".
{
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const mem = new Map<string, string>();
  let refuseWrite = false, refuseRead = false;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => { if (refuseRead) throw new Error("denied"); return mem.has(k) ? mem.get(k)! : null; },
      setItem: (k: string, v: string) => { if (refuseWrite) throw new Error("quota"); mem.set(k, String(v)); },
      removeItem: (k: string) => { mem.delete(k); },
      key: (i: number) => [...mem.keys()][i] ?? null,
      get length() { return mem.size; },
    },
  });
  try {
    const id = writeId("leave:club"), at = 1;
    const a = { id, title: "Leaving Club", node: "http://a:40403", addr: "1111A", sig: "sigA", at };
    const b = { ...a, node: "http://b:40403", sig: "sigB" };
    const c = { ...a, addr: "1111C", sig: "sigC" };
    keepPending(a); keepPending(b); keepPending(c);
    const sigOf = (n: string, ad: string) => { const p = pendingFor(id, n, ad); return p && p !== "unreadable" ? p.sig : p; };
    ok("the same action pending on two networks and under two keys keeps three records",
      sigOf(a.node, a.addr) === "sigA" && sigOf(b.node, b.addr) === "sigB" && sigOf(c.node, c.addr) === "sigC" && pendingWrites.value.length === 3,
      [sigOf(a.node, a.addr), sigOf(b.node, b.addr), sigOf(c.node, c.addr)]);
    forgetPending(b);
    ok("forgetting one leaves the others", sigOf(b.node, b.addr) === null && sigOf(a.node, a.addr) === "sigA" && sigOf(c.node, c.addr) === "sigC");

    const slotA = [...mem.keys()].find((k) => mem.get(k)!.includes("sigA"))!;
    mem.set(slotA, "{not json");
    const dam = pendingFor(id, a.node, a.addr);
    ok("a record that can't be read blocks its action and is listed", dam !== null && dam !== "unreadable" && dam.damaged === true && pendingWrites.value.length >= 1);
    mem.delete(slotA);

    refuseWrite = true;
    let threw: unknown = null;
    try { keepPending({ ...a, sig: "sigA2" }); } catch (e) { threw = e; }
    ok("storage that refuses the write throws before anything is sent", threw instanceof ReceiptRefused && sigOf(a.node, a.addr) === null);
    refuseWrite = false;
    refuseRead = true;
    ok("storage that refuses the read is not 'nothing pending'", pendingFor(id, a.node, a.addr) === "unreadable");
    refuseRead = false;

    // A record kept before records were scoped (one per action) moves into its slot.
    mem.set("rhogov:pending-write:" + id, JSON.stringify({ id, title: "Old", node: a.node, addr: a.addr, sig: "sigOld", at }));
    ok("an unscoped record is found and moved", sigOf(a.node, a.addr) === "sigOld" && !mem.has("rhogov:pending-write:" + id) && sigOf(a.node, a.addr) === "sigOld");
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
}

// A vote's description (#94): the Markdown subset, and only web links.
ok("md: paragraph with a line break", eq(mdParse("a\nb"), [{ t: "p", c: [{ t: "text", s: "a" }, { t: "br" }, { t: "text", s: "b" }] }]));
ok("md: bullet list", eq(mdParse("- x\n- y"), [{ t: "ul", items: [[{ t: "text", s: "x" }], [{ t: "text", s: "y" }]] }]));
ok("md: numbered list and heading", eq(mdParse("# H\n1. one").map((b) => b.t), ["h", "ol"]));
ok("md: code fence keeps its text", eq(mdParse("```\n**not bold**\n```"), [{ t: "pre", s: "**not bold**" }]));
ok("md: bold, italic, code", eq(mdInline("**b** *i* `c`").map((x) => x.t), ["b", "text", "i", "text", "code"]));
ok("md: link", eq(mdInline("[docs](https://ex.org/a)"), [{ t: "a", href: "https://ex.org/a", c: [{ t: "text", s: "docs" }] }]));
ok("md: bare URL, trailing period left out", eq(mdInline("see https://ex.org/x."), [{ t: "text", s: "see " }, { t: "a", href: "https://ex.org/x", c: [{ t: "text", s: "https://ex.org/x" }] }, { t: "text", s: "." }]));
ok("md: javascript: link stays text", eq(mdInline("[x](javascript:alert(1))").every((x) => x.t === "text"), true));
ok("md: safeHref refuses data:", safeHref("data:text/html,hi") === null && safeHref("http://a.b") === "http://a.b");

console.log(`unit: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
