import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_WIKI_RULE, evaluateWikiMerge, sameMergeRule, type MergeSnapshot, type MergeRule } from "../src/chain/wiki-gates";
const a = "a".repeat(64), b = "b".repeat(64);
const snapshot = (): MergeSnapshot => ({
  candidates: [b, a], eligible: ["alice", "bob"], ballots: { alice: [a], bob: [b] },
  chambers: [{ id: "users", power: 1, outcome: { weights: { alice: 3, bob: 1 }, ballots: { alice: [a], bob: [b] } } }],
  objections: [], asOf: 100, hold: false, complete: true,
});
test("exact 75% boundary, native weights and retained minority", () => {
  const x = snapshot();
  const verdict = evaluateWikiMerge(DEFAULT_WIKI_RULE, x);
  assert.equal(verdict.winner, a); assert.equal(verdict.scores[a], 0.75); assert.deepEqual(verdict.minorities, [b]);
  x.chambers[0].outcome!.weights = { alice: 749, bob: 251 };
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE, x).passed, false);
  x.chambers[0].outcome!.weights = { alice: 751, bob: 249 };
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE, x).winner, a);
});
test("chamber absence is not redistributed; missing native reads fail closed", () => {
  const x = snapshot();
  x.chambers.push({ id: "validators", power: 1, outcome: { weights: {}, ballots: {} } });
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE, x).reason, "chamber quorum missing");
  assert.equal(evaluateWikiMerge({ kind: "supermajority", chamberQuorum: false }, x).scores[a], 0.375);
  x.chambers[1].outcome = null;
  assert.equal(evaluateWikiMerge({ kind: "supermajority", chamberQuorum: false }, x).reason, "unreadable chamber");
});
test("determinism under order permutations; tie cannot pass", () => {
  const x = snapshot();
  x.chambers.push({ id: "dev", power: 3, outcome: { weights: { alice: 1, bob: 3 }, ballots: { alice: [a], bob: [b] } } });
  const first = evaluateWikiMerge(DEFAULT_WIKI_RULE, x);
  x.chambers.reverse(); x.candidates.reverse(); x.eligible.reverse();
  for (const c of x.chambers) c.outcome!.weights = Object.fromEntries(Object.entries(c.outcome!.weights).reverse());
  assert.deepEqual(evaluateWikiMerge(DEFAULT_WIKI_RULE, x), first);
  x.ballots.bob = [a,b]; x.ballots.alice = [a,b];
  for (const c of x.chambers) c.outcome!.ballots = { ...x.ballots };
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE, x).passed, false);
});
test("steward direct ballot overrides supplied verified proxy; multiple options block", () => {
  const x = snapshot(); const rule: MergeRule = { kind: "single-approver", steward: "alice" };
  x.stewardProxy = { alice: "bob" };
  assert.equal(evaluateWikiMerge(rule, x).winner, a);
  delete x.ballots.alice;
  assert.equal(evaluateWikiMerge(rule, x).winner, b);
  x.stewardProxy.alice = "mallory";
  assert.equal(evaluateWikiMerge(rule, x).passed, false);
  x.ballots.alice = [a,b];
  assert.equal(evaluateWikiMerge(rule, x).reason, "multiple qualifying candidates");
  assert.equal(evaluateWikiMerge({kind:"single-approver",steward:"unknown"}, x).reason,"ineligible steward");
});
test("consent requires elapsed explicit time and unambiguous unblocked candidate", () => {
  const x = snapshot(); const rule: MergeRule = { kind: "no-reasoned-objection", deadline: 101 };
  assert.equal(evaluateWikiMerge(rule,x).reason,"consent window open");
  x.asOf = 101;
  assert.equal(evaluateWikiMerge(rule,x).reason,"multiple qualifying candidates");
  x.objections = [{member:"bob",candidate:a,reason:"risk"}];
  assert.equal(evaluateWikiMerge(rule,x).winner,b);
  x.objections.push({member:"alice",candidate:b,reason:"evidence absent"});
  assert.equal(evaluateWikiMerge(rule,x).passed,false);
  assert.equal(evaluateWikiMerge({...rule,deadline:-1},x).reason,"invalid deadline");
});
test("member unanimity and all positive-power chamber consent; objections veto", () => {
  const x=snapshot(); const members:MergeRule={kind:"unanimous",scope:"members"};
  const chambers:MergeRule={kind:"unanimous",scope:"chambers"};
  assert.equal(evaluateWikiMerge(members,x).passed,false);
  x.ballots.bob=[a]; x.chambers[0].outcome!.ballots={...x.ballots};
  assert.equal(evaluateWikiMerge(members,x).winner,a);
  assert.equal(evaluateWikiMerge(chambers,x).winner,a);
  x.objections=[{member:"bob",candidate:a,reason:"block"}];
  assert.equal(evaluateWikiMerge(members,x).passed,false); assert.equal(evaluateWikiMerge(chambers,x).passed,false);
});
test("hold, incomplete and malformed evidence cannot pass", () => {
  const x=snapshot();
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,{...x,hold:true}).reason,"facilitator hold");
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,{...x,complete:false}).reason,"incomplete evidence");
  for(const y of [{...x,candidates:[a,a]}, {...x,candidates:["bad"]}, {...x,eligible:[]}, {...x,asOf:NaN}])
    assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,y).passed,false);
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,{...x,ballots:{mallory:[a]}}).reason,"invalid ballot evidence");
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,{...x,objections:[{member:"bob",candidate:a,reason:" " }]}).reason,"invalid objection evidence");
  for(const chambers of [[], [...x.chambers,...x.chambers], [{...x.chambers[0],power:NaN}], [{...x.chambers[0],power:0}]])
    assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,{...x,chambers}).passed,false);
  x.chambers[0].outcome!.weights={alice:-1};assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,x).reason,"invalid native outcome");
  x.chambers[0].outcome!.weights={alice:1};x.chambers[0].outcome!.ballots={bob:[b]};
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,x).reason,"unbound native weight");
  x.chambers[0].outcome!.ballots={alice:[b]};
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,x).reason,"invalid native outcome");
});
test("unlike policies cannot be silently treated as equivalent",()=>{
  assert.ok(sameMergeRule(DEFAULT_WIKI_RULE,{kind:"supermajority"}));
  assert.ok(!sameMergeRule(DEFAULT_WIKI_RULE,{kind:"supermajority",chamberQuorum:false}));
  assert.ok(!sameMergeRule(DEFAULT_WIKI_RULE,{kind:"unanimous",scope:"members"}));
  assert.ok(sameMergeRule({kind:"single-approver",steward:"alice"},{kind:"single-approver",steward:"alice"}));
  assert.ok(sameMergeRule({kind:"no-reasoned-objection",deadline:10},{kind:"no-reasoned-objection",deadline:10}));
  assert.ok(!sameMergeRule({kind:"unanimous",scope:"chambers"},{kind:"unanimous",scope:"members"}));
});

test("exact decimal arithmetic does not promote near-boundary support rounded for display", () => {
  const x=snapshot();
  x.chambers[0].outcome!.weights={alice:3,bob:1.0000000000000002};
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,x).passed,false);
  x.chambers[0].outcome!.weights={alice:0.3,bob:0.1};
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE,x).winner,a);
});

test("consent needs majority participation; quorum, abstentions and participation are recorded", () => {
  const x = snapshot();
  x.candidates = [a];
  x.ballots = { alice: [a] };
  const rule: MergeRule = { kind: "no-reasoned-objection", deadline: 100 };
  x.asOf = 100;
  assert.equal(evaluateWikiMerge(rule, x).reason, "no-quorum");
  x.ballots.bob = [];
  const verdict = evaluateWikiMerge(rule, x);
  assert.equal(verdict.winner, a);
  assert.deepEqual(verdict.participation, {
    responded: ["alice", "bob"], consented: ["alice"], objected: [],
    abstained: ["bob"], silent: [],
  });
  x.ballots = { alice: [a] };
  x.eligible = ["alice", "bob", "carol"];
  x.ballots.carol = [a];
  assert.equal(evaluateWikiMerge(rule, x).winner, a);
  assert.equal(evaluateWikiMerge({ ...rule, quorum: 0.7 }, x).reason, "no-quorum");
  assert.equal(evaluateWikiMerge({ ...rule, quorum: 0 }, x).reason, "invalid quorum");
});

test("standing objections are recorded against a supermajority winner; withdrawn objections do not block", () => {
  const x = snapshot();
  x.objections = [{ member: "bob", candidate: a, reason: "still concerned" }];
  const verdict = evaluateWikiMerge(DEFAULT_WIKI_RULE, x);
  assert.equal(verdict.winner, a);
  assert.deepEqual(verdict.objections, [{ member: "bob", candidate: a, reason: "still concerned" }]);
  assert.deepEqual(verdict.participation.objected, ["bob"]);
  const consent = evaluateWikiMerge({ kind: "no-reasoned-objection", deadline: 100 }, x);
  assert.equal(consent.winner, b);
  x.objections.push({ member: "alice", candidate: b, reason: "other" });
  assert.equal(evaluateWikiMerge({ kind: "no-reasoned-objection", deadline: 100 }, x).passed, false);
  x.objections[0].withdrawn = true;
  assert.equal(evaluateWikiMerge({ kind: "no-reasoned-objection", deadline: 100 }, x).winner, a);
});

test("supermajority threshold is a parameter fixed with the rule", () => {
  const x = snapshot();
  x.chambers[0].outcome!.weights = { alice: 7, bob: 3 };
  assert.equal(evaluateWikiMerge(DEFAULT_WIKI_RULE, x).passed, false);
  assert.equal(evaluateWikiMerge({ kind: "supermajority", chamberQuorum: true, threshold: 0.7 }, x).winner, a);
  assert.equal(evaluateWikiMerge({ kind: "supermajority", threshold: 0 }, x).reason, "invalid threshold");
  assert.ok(!sameMergeRule(DEFAULT_WIKI_RULE, { kind: "supermajority", threshold: 0.7 }));
});
