// Run against a fresh loopback Rholo node with the public localnet fixtures.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Gov, GovError } from "../src/chain/gov";
import type { InstallJournal } from "../src/chain/community-install";
import { chamberBallots } from "../src/chain/council";
import { revAddressOf } from "../src/chain/keys";
import { RNode } from "../src/chain/node";
import { sealedDigest } from "../src/chain/sealed-council";

const node = "http://127.0.0.1:40403";
const keys = await readFile(process.env.RHOGOV_FIXTURE_KEYS ?? "quantum-os/scripts/localnet/pk.txt", "utf8");
const fixture = (name: string) => {
  const key = keys.match(new RegExp(`^${name}=([0-9a-f]{64})$`, "m"))?.[1];
  assert.ok(key, `Missing localnet fixture for ${name}`);
  return key;
};
const aliceKey = fixture("alice"), bobKey = fixture("bob"), carolKey = fixture("carol");
const a = revAddressOf(aliceKey), b = revAddressOf(bobKey), c = revAddressOf(carolKey);
// D-1 nodes bind deploy signatures to the chain's genesis, so carry it into every write.
const genesis = await new RNode(node).genesis();
assert.ok(genesis, "The fixture node has no block-zero genesis.");
const installProgress: InstallJournal[] = [];
const refs = await Gov.install(node, aliceKey, undefined, {
  genesis,
  save: entry => { installProgress.push(structuredClone(entry)); },
});
assert.deepEqual(installProgress.map(entry => [!!entry.first, !!entry.initial, !!entry.second]), [
  [true, false, false], [true, true, false], [true, true, true],
]);
assert.notEqual(installProgress[2].first, installProgress[2].second, "Each install stage needs its own receipt.");
assert.equal(installProgress[2].initial?.inbox, refs.inbox);
assert.equal(installProgress[2].initial?.group, refs.group);
assert.match(refs.issue, /^rho:id:[a-z0-9]+$/);
console.log("PASS: two-step D-1 installation, distinct receipts, and all three contract references");
const community = { name: "Sealed Council fixtures", node, chain: genesis, ...refs };
const alice = new Gov(community, () => aliceKey);
const bob = new Gov(community, () => bobKey);
const carol = new Gov(community, () => carolKey);
assert.ok(await alice.supportsSealedRounds());

const weights = "council-fixture.weights", args = "fixture.args";
const r = "aa".repeat(16), n = "ab".repeat(16);
const estimate = JSON.stringify(["council-fixture.users=70", "council-fixture.builders=30"]);
const revealText = 'con|Option A|Preserve a "public point" and 10%';
await alice.openIssue(weights, "council-fixture", "Weights", "estimate", ["council-fixture.users", "council-fixture.builders"], [a, b, c]);
await alice.openIssue(args, "council-fixture", "Arguments", "args", [], [a, b, c]);
await alice.sealedRound(weights, "start", [r, 12, 12]);
await alice.sealedRound(args, "start", [r, 12, 12]);
await bob.sealedRound(weights, "commit", [sealedDigest(weights, r, b, n, estimate)]);
await bob.sealedRound(args, "commit", [sealedDigest(args, r, b, n, revealText)]);
await carol.sealedRound(args, "commit", [sealedDigest(args, r, c, n, "An unpublished point")]);
await carol.sealedRound(args, "withdraw", []);
await assert.rejects(alice.addOption(args, "Early plaintext"), /frozen during the sealed round/i);
assert.deepEqual((await alice.issue(weights))?.ballots, {});
assert.deepEqual((await alice.issue(args))?.options, []);

async function untilHeight(height: number) {
  // Idle loopback blocks are paced at ~2 seconds. The previous 50-second
  // total bound could expire while the node was still progressing normally.
  const started = Date.now();
  let lastProgress = started;
  let highest = -1;
  while (true) {
    const current = (await alice.node.status()).latestBlockNumber;
    assert.ok(typeof current === "number" && Number.isSafeInteger(current) && current >= 0,
      "Localnet did not report a valid block height");
    if (current >= height) {
      console.log("HEIGHT_REACHED", JSON.stringify({ target: height, current, elapsedMs: Date.now() - started }));
      return;
    }
    if (current > highest) {
      highest = current;
      lastProgress = Date.now();
    }
    const now = Date.now();
    assert.ok(now - lastProgress < 20_000,
      `Localnet stalled: highest=${highest}, target=${height}, no progress for ${now - lastProgress}ms`);
    assert.ok(now - started < 180_000,
      `Localnet deadline not reached: highest=${highest}, target=${height}, elapsed=${now - started}ms`);
    await delay(500);
  }
}
const wr = (await alice.issue(weights))!.sealed!, ar = (await alice.issue(args))!.sealed!;
await untilHeight(ar.commitUntil);
await assert.rejects(bob.sealedRound(weights, "reveal", [n, "[]"]), /does not match/);
await bob.sealedRound(weights, "reveal", [n, estimate]);
await bob.sealedRound(args, "reveal", [n, revealText]);
await assert.rejects(carol.sealedRound(args, "reveal", [n, "An unpublished point"]), /withdrawn|ineligible/);
await untilHeight(ar.revealUntil);
await carol.sealedRound(weights, "finish", []);
await carol.sealedRound(args, "finish", []);
assert.equal((await alice.issue(weights))?.sealed?.commitUntil, wr.commitUntil);
assert.deepEqual((await alice.issue(weights))?.ballots[b], JSON.parse(estimate));
assert.deepEqual((await alice.issue(args))?.options, [revealText]);
console.log("PASS: native Council phases verify commitments, withdrawal and late closure");

const decision = "fixture.decision";
const action = "Publish the minutes";
const token = (suffix: string) => suffix.repeat(16);
assert.ok(await alice.supportsCouncilCommitments());
await alice.openIssue(decision, "council-fixture", "Decision", "approval", ["Option A"], [a, b]);
await assert.rejects(bob.offerCouncilCommitment(decision, 0, token("01"), a), /commitment needs/);
await alice.proposeTerm(decision, '{"phase": "decided", "winner": "Option A", "actions": ["Publish the minutes"]}');
await alice.close(decision);
const priorResult = (await alice.issue(decision))!.results;
await assert.rejects(alice.propose(decision, "Changed after closure"), /closed/);
await assert.rejects(carol.offerCouncilCommitment(decision, 0, token("01"), a), /commitment needs/);
await assert.rejects(bob.offerCouncilCommitment(decision, 1, token("01"), a), /no such Council action/);

// rho-weave#3 models both withdrawal observations. Drive those paths through
// the same Issue write that the Council uses to claim a commitment.
await bob.offerCouncilCommitment(decision, 0, token("01"), a);
await bob.handleCouncilCommitment(decision, "withdraw", token("01"));
assert.equal((await alice.issue(decision))!.commitments?.find(c => c.token === token("01"))?.status, "withdrawn");
await assert.rejects(alice.handleCouncilCommitment(decision, "use", token("01")), /no active commitment/);

await bob.offerCouncilCommitment(decision, 0, token("02"), a);
const stale = (await alice.issue(decision))!.commitments?.find(c => c.token === token("02"));
assert.equal(stale?.status, "active");
await assert.rejects(carol.handleCouncilCommitment(decision, "use", token("02")), /no active commitment/);
await assert.rejects(alice.handleCouncilCommitment(decision, "withdraw", token("02")), /no active commitment/);
await bob.handleCouncilCommitment(decision, "withdraw", token("02"));
await assert.rejects(alice.handleCouncilCommitment(decision, "use", stale!.token), /no active commitment/);

await bob.offerCouncilCommitment(decision, 0, token("03"), a);
await alice.handleCouncilCommitment(decision, "use", token("03"));
await assert.rejects(alice.handleCouncilCommitment(decision, "use", token("03")), /no active commitment/);
await assert.rejects(bob.handleCouncilCommitment(decision, "withdraw", token("03")), /no active commitment/);
const final = (await alice.issue(decision))!;
assert.deepEqual(final.results, priorResult);
assert.ok(final.commitments?.some(c => c.token === token("03") && c.member === b && c.executor === a && c.status === "used" && c.action === action));
assert.deepEqual((await alice.issue(args))?.options, [revealText]);
console.log("PASS: commitment use rechecks the signed withdrawal at write time and preserves dissent and the decision");

const gid = "council-fixture.users";
assert.ok(await alice.supportsVoluntaryExit());
await alice.createGroup(gid, "Fixture users", "invite");
// One ordinary read immediately after creation localizes the D-1 read-budget
// failure without replacing the original post-decline assertion.
try {
  const created = await alice.group(gid);
  console.log("DIAG: fresh Group/5 read", created ? "present" : "absent");
} catch (error) {
  console.log("DIAG: fresh Group/5 read failed:", (error as Error).message);
}
await bob.askToJoin(gid, "Bob");
await alice.invite(gid, b);
await carol.declineInvitation(gid);
console.log("DIAG: reading Group/5 after invitation and decline");
assert.deepEqual((await alice.group(gid))?.invited, [b]);
await bob.declineInvitation(gid);
assert.deepEqual((await alice.group(gid))?.invited, []);
assert.deepEqual((await alice.group(gid))?.asked, []);
await assert.rejects(bob.join(gid, "Bob"), /invite-only/);
await alice.invite(gid, b);
await bob.join(gid, "Bob");
await bob.delegate(gid, a, null);
await bob.delegate(gid, a, decision);
await alice.delegate(gid, b, null);
await alice.delegate(gid, b, decision);
const signedBallots = { [a]: ["Option A"], [b]: ["Option A"] };
await bob.leave(gid);
await assert.rejects(bob.delegate(gid, a, decision), /two current members/);
const afterExit = (await alice.group(gid))!;
assert.deepEqual(afterExit.deleg, {});
assert.deepEqual(afterExit.topic, {});
assert.deepEqual(chamberBallots(afterExit, signedBallots), { [a]: ["Option A"] });
await alice.invite(gid, b);
await bob.join(gid, "Bob");
const rejoined = (await new Gov(community, () => bobKey).group(gid))!;
assert.deepEqual(rejoined.deleg, {});
assert.deepEqual(rejoined.topic, {});
await assert.rejects(alice.leave(gid), /only admin/);
await assert.rejects(alice.leaveWithSuccessor(gid, b), /has not opted in/);
await bob.setAdminReady(gid, true);
await bob.setAdminReady(gid, false);
await assert.rejects(alice.leaveWithSuccessor(gid, b), /has not opted in/);
await bob.setAdminReady(gid, true);
await alice.leaveWithSuccessor(gid, b);
assert.deepEqual((await bob.group(gid))?.admins, [b]);
assert.deepEqual((await alice.issue(decision))?.results, priorResult);
assert.deepEqual((await alice.issue(args))?.options, [revealText]);
console.log("PASS: voluntary exit removes live delegations, survives rejoin, and hands off only to a willing successor");

assert.ok(await alice.supportsCouncilConsent());
assert.ok(await alice.supportsConsentArgsPolicy());
assert.ok(await alice.supportsConsentPolicy());
assert.ok(await alice.supportsConsentCombinedPolicy());
// Exercise the actual client-selected budget. The prior independent 2M/3M
// experiment is retained in CI history; this run must not override signing.
console.log("ISSUE_BUDGET_MODE", JSON.stringify({client:3_000_000,diagnostic:null}));
for (const client of [alice,bob,carol]) {
  const original = client.node.deploy.bind(client.node);
  client.node.deploy = async (term, key, opts = {}) => {
    let signature: string | undefined;
    const clientLimit = opts.phloLimit ?? 1_000_000;
    assert.equal(clientLimit,3_000_000,"combined Issue/5 client write budget");
    const signedLimit = clientLimit;
    let out;
    try {
      out = await original(term,key,{...opts,onSubmitted:sig=>{signature=sig;opts.onSubmitted?.(sig);}});
    } catch (error) {
      console.log("ISSUE_DEPLOY_FAILED", JSON.stringify({clientLimit,signedLimit,diagnostic:false,signature:signature ?? null,error:String(error)}));
      throw error;
    }
    if (signature) {
      const st = await (await fetch(node+"/api/v1/deploy-status/"+signature)).json();
      const ok = st.ProcessedWithSuccess ?? st.processedWithSuccess;
      const hash = ok?.block?.blockHash;
      assert.match(hash ?? "",/^[a-f0-9]{64}$/i);
      const block = await (await fetch(node+"/api/block/"+hash)).json();
      const deploy = block.deploys?.find((d: {sig: string})=>d.sig===signature);
      assert.ok(deploy,"missing exact deploy cost in block");
      assert.equal(deploy.phloLimit,signedLimit);
      assert.ok(Number.isSafeInteger(deploy.cost) && deploy.cost > 0 && deploy.cost <= signedLimit);
      console.log("ISSUE_COST",JSON.stringify({result:out[0],cost:deploy.cost,clientLimit,signedLimit,diagnostic:false,block:hash,signature}));
    }
    return out;
  };
}

const objectionIssue = "fixture.consent.objection";
await alice.openIssue(objectionIssue, "council-fixture", "Consent proposal", "approval", ["Option A", "Option B"], [a,b,c]);
await assert.rejects(bob.startCouncilConsent(objectionIssue, 0, 30), /consent needs/);
const board = objectionIssue + ".args";
await alice.openIssue(board, "council-fixture", "Arguments", "args", [], [a,b,c]);
await bob.addOption(board, "Early argument");
await alice.startCouncilConsent(objectionIssue, 0, 30, undefined, true);
await assert.rejects(bob.addOption(board, "Late argument"), /arguments are frozen by consent/i);
const frozenBoard = await alice.issue(board);
assert.equal(frozenBoard?.status, "locked");
assert.deepEqual(frozenBoard?.options, ["Early argument"]);
const why = 'No "rollback" evidence; 10% risk';
await bob.respondCouncilConsent(objectionIssue, "object", why);
await carol.respondCouncilConsent(objectionIssue, "abstain", "");
await assert.rejects(alice.respondCouncilConsent(objectionIssue, "withdraw", ""), /invalid consent response/);
await assert.rejects(alice.proposeTerm(objectionIssue, '{"phase":"decided","winner":"Option A"}'), /frozen for consent/i);
await assert.rejects(alice.cast(objectionIssue, ["Option A"]), /frozen for consent/i);
await assert.rejects(alice.setRoll(objectionIssue, [a]), /frozen for consent/i);
await assert.rejects(alice.close(objectionIssue), /frozen for consent/i);
await assert.rejects(bob.addOption(objectionIssue, "Late option"), /frozen for consent/i);
const active = (await alice.issue(objectionIssue))!.consent!;
assert.equal(active.freezeArgs,true);
assert.equal(active.argsAt?.count,1);
assert.match(active.argsAt?.hash ?? "",/^[a-f0-9]{64}$/);
assert.equal(active.standing[b],why);
assert.equal(active.responses[c],"abstain");
assert.equal(active.responses[a],undefined);
await untilHeight(active.until);
await carol.finishCouncilConsent(objectionIssue);
const blocked = (await alice.issue(objectionIssue))!;
assert.equal(blocked.status,"closed");
assert.equal(blocked.consent?.outcome,"objection-outstanding");
assert.equal(blocked.consent?.standing[b],why);
assert.deepEqual(blocked.consent?.history,active.history);
assert.deepEqual(blocked.consent?.argsAt,active.argsAt);
assert.equal((await alice.issue(board))?.status,"open");
await bob.addOption(board,"After finish");
assert.equal(blocked.commitments,undefined);
assert.deepEqual(blocked.ballots,{});
await assert.rejects(bob.respondCouncilConsent(objectionIssue,"withdraw",""),/window closed/);

const resolvedIssue = "fixture.consent.resolved";
await alice.openIssue(resolvedIssue,"council-fixture","Second proposal","approval",["Option A"],[a,b,c]);
const openBoard = resolvedIssue + ".args";
await bob.openIssue(openBoard,"council-fixture","Open arguments","args",["Before"],[a,b,c]);
const beforeDeniedDecision = await alice.issue(resolvedIssue);
const beforeDeniedBoard = await alice.issue(openBoard);
await assert.rejects(alice.startCouncilConsent(resolvedIssue,0,40,undefined,true),
  error => error instanceof GovError &&
    error.message === "Check the arguments board owner, group and status, and finish any active sealed round first.");
assert.deepEqual(await alice.issue(resolvedIssue),beforeDeniedDecision);
assert.deepEqual(await alice.issue(openBoard),beforeDeniedBoard);
await alice.startCouncilConsent(resolvedIssue,0,40);
const atOpen=(await alice.issue(resolvedIssue))?.consent?.argsAt;
assert.equal(atOpen?.count,1);
assert.equal(atOpen?.opener,b);
await carol.addOption(openBoard,"During consent");
assert.deepEqual((await alice.issue(openBoard))?.publicOptions,["Before","During consent"]);
assert.deepEqual((await alice.issue(resolvedIssue))?.consent?.argsAt,atOpen);
await bob.respondCouncilConsent(resolvedIssue,"object","Need a rollback");
await bob.respondCouncilConsent(resolvedIssue,"resolve","Rollback verified");
await carol.respondCouncilConsent(resolvedIssue,"object","Need a witness");
await carol.respondCouncilConsent(resolvedIssue,"withdraw","Witness available");
const resolvedRound = (await alice.issue(resolvedIssue))!.consent!;
await untilHeight(resolvedRound.until);
await alice.finishCouncilConsent(resolvedIssue);
const resolved = (await alice.issue(resolvedIssue))!;
assert.equal(resolved.consent?.outcome,"safe-enough-to-try");
assert.deepEqual(Object.keys(resolved.consent!.standing),[]);
assert.deepEqual(resolved.consent?.history.map(x=>x.kind),["object","resolve","object","withdraw"]);
assert.equal(resolved.commitments,undefined);
assert.equal(resolved.consent?.freezeArgs,false);
assert.deepEqual(resolved.consent?.argsAt,atOpen);
assert.equal((await alice.issue(openBoard))?.status,"open");
console.log("PASS: native consent records preserve objections across closure, distinguish silence and abstention, and do not grant personal commitments");

const openIssue = "fixture.consent.open-policy";
const policy = {version:"consent-policy/1",rollPolicy:"open",reobject:true,freezeArgs:true} as const;
const combinedBoard = openIssue + ".args";
await alice.openIssue(combinedBoard,"council-fixture","Combined arguments","args",["Before combined"],[a,b,c]);
await alice.openIssue(openIssue,"council-fixture","Open policy","approval",["Option A"],[a]);
await assert.rejects(bob.startCouncilConsentCombined(openIssue,0,60,policy),/consent needs/);
await alice.startCouncilConsentCombined(openIssue,0,60,policy);
const opened = (await alice.issue(openIssue))!.consent!;
assert.deepEqual(opened.policy,policy);
assert.deepEqual(opened.openingRoll,[a]);
assert.deepEqual(opened.roll,[a]);
assert.equal(opened.freezeArgs,true);
assert.equal(opened.argsAt?.count,1);
assert.match(opened.argsAt?.hash ?? "",/^[a-f0-9]{64}$/);
assert.equal((await alice.issue(combinedBoard))?.status,"locked");
await assert.rejects(bob.addOption(combinedBoard,"While locked"),/arguments are frozen by consent/i);
await assert.rejects(bob.enrollCouncilConsent(openIssue,b),/unauthorized|capacity/);
await assert.rejects(bob.respondCouncilConsent(openIssue,"object","before admission"),/ineligible/);
await alice.enrollCouncilConsent(openIssue,b);
await assert.rejects(alice.enrollCouncilConsent(openIssue,b),/unauthorized|capacity/);
await assert.rejects(alice.setRoll(openIssue,[b]),/frozen for consent/i);
await bob.respondCouncilConsent(openIssue,"abstain","");
// Regression: if this exact write fails, prove the board and decision
// are unchanged, then propagate the failure. No retry or accepted failure.
const beforeFirstConcern = await alice.issue(openIssue);
const boardBeforeFirstConcern = await alice.issue(combinedBoard);
try {
  await bob.respondCouncilConsent(openIssue,"object","First concern");
} catch (error) {
  assert.deepEqual(await alice.issue(openIssue),beforeFirstConcern);
  assert.deepEqual(await alice.issue(combinedBoard),boardBeforeFirstConcern);
  console.log("PASS: failed first objection leaves decision and board unchanged (write still failed)");
  throw error;
}
await bob.respondCouncilConsent(openIssue,"resolve","Resolved");
await bob.respondCouncilConsent(openIssue,"object","New concern");
await assert.rejects(bob.respondCouncilConsent(openIssue,"object","Overwrite"),/invalid consent response/);
const before = (await alice.issue(openIssue))!;
assert.deepEqual(before.voters,[a]);
assert.deepEqual(before.consent!.openingRoll,[a]);
assert.deepEqual([...before.consent!.roll].sort(),[a,b].sort());
assert.equal(before.consent!.rollHistory?.length,1);
assert.deepEqual(before.consent!.rollHistory?.map(({author,kind,member,seq})=>({author,kind,member,seq})),[{author:a,kind:"enroll",member:b,seq:1}]);
assert.deepEqual(before.consent!.history.map(x=>x.kind),["abstain","object","resolve","object"]);
assert.equal(before.consent!.standing[b],"New concern");
await untilHeight(before.consent!.until);
await carol.finishCouncilConsent(openIssue);
const after = (await alice.issue(openIssue))!.consent!;
assert.equal(after.outcome,"objection-outstanding");
assert.equal(after.responded,1);
assert.equal(after.eligible,2);
assert.deepEqual(after.policy,policy);
assert.deepEqual(after.openingRoll,before.consent!.openingRoll);
assert.deepEqual(after.rollHistory,before.consent!.rollHistory);
assert.deepEqual(after.history,before.consent!.history);
assert.deepEqual(after.argsAt,opened.argsAt);
assert.equal((await alice.issue(combinedBoard))?.status,"open");
await bob.addOption(combinedBoard,"After combined finish");
assert.deepEqual((await alice.issue(combinedBoard))?.publicOptions,["Before combined","After combined finish"]);
assert.deepEqual((await alice.issue(openIssue))?.consent?.argsAt,opened.argsAt);
await assert.rejects(alice.enrollCouncilConsent(openIssue,c),/unauthorized|closed|capacity/);
console.log("PASS: combined typed client preserves explicit policy, admission, re-objection, snapshot and matching lock release at native closure");
