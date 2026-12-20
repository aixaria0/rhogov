import assert from "node:assert/strict";
import { test } from "node:test";
import { consentStatus, readConsentPolicy, readCombinedConsentPolicy, argumentTiming } from "../src/chain/council-consent";
import { Gov, toIssue } from "../src/chain/gov";
import { channelText, installCouncilIssueProgram } from "../src/chain/rgov-core.js";
test("closed consent preserves reasons, abstention and silence independently of commitment", () => {
  const reason = 'Risk: 10% "rollback"';
  const i = toIssue("decision", { by:"a", status:"closed", mode:"approval", voters:{ a:true,b:true,c:true }, consent:{
    proposal:"A", until:20, roll:{ a:true,b:true,c:true }, history:[{author:"a",kind:"object",reason:channelText.encode(reason),height:15},{author:"b",kind:"abstain",reason:"",height:16}],
    responses:{a:"object",b:"abstain"}, standing:{a:channelText.encode(reason)}, closed:true,outcome:"objection-outstanding",
  }})!;
  assert.ok(i.consent);
  assert.equal(i.consent.standing.a,reason);
  assert.equal(i.consent.history[0].reason,reason);
  assert.equal(consentStatus(i.consent,"b"),"abstain");
  assert.equal(consentStatus(i.consent,"c"),"silent");
  assert.equal(consentStatus(i.consent,"d"),"outside-roll");
  assert.equal(i.commitments,undefined);
  assert.deepEqual(i.ballots,{});
});
test("installer exposes consent without replacing approval", () => {
  const source = installCouncilIssueProgram();
  assert.match(source, /Issue\/5/);
  assert.match(source, /"consentSupported"/);
  assert.match(source, /"cast"/);
  assert.match(source, /"consent record is separate"/);
  assert.match(source, /"objection-outstanding"/);
  assert.match(source, /"safe-enough-to-try"/);
});

test("versioned policy and effective electorate survive decoding; unknown is not legacy", () => {
  const policy = {version:"consent-policy/1",rollPolicy:"open",reobject:true};
  const consent = {
    proposal:"A",until:20,roll:{a:true,b:true},openingRoll:{a:true},
    policy,rollHistory:[{author:"a",kind:"enroll",member:"b",height:5,seq:1}],
    history:[{author:"b",kind:"object",reason:"one",height:6},{author:"b",kind:"resolve",reason:"ok",height:7},{author:"b",kind:"object",reason:"two",height:8}],
    responses:{b:"object"},standing:{b:"two"},closed:true,outcome:"objection-outstanding",responded:1,eligible:2
  };
  const project = (c: typeof consent) => toIssue("decision",{by:"a",status:"closed",mode:"approval",voters:{a:true},consent:c})!.consent!;
  const r = project(consent);
  assert.deepEqual(r.policy,policy);
  assert.deepEqual(r.openingRoll,["a"]);
  assert.deepEqual(r.roll,["a","b"]);
  assert.deepEqual(r.rollHistory,consent.rollHistory);
  assert.equal(r.responded,1);
  assert.equal(r.eligible,2);
  assert.equal(consentStatus(r,"b"),"object");
  assert.equal(consentStatus(r,"c"),"outside-roll");
  assert.equal(project({...consent,policy:{...policy,version:"future"}}).policy,null);
  const {policy: omitted,...legacy} = consent;
  assert.equal(toIssue("legacy",{consent:legacy})!.consent!.policy,undefined);
  assert.equal(readConsentPolicy({...policy,extra:true}),null);
  assert.equal(readConsentPolicy({...policy,reobject:"true"}),null);
  assert.equal(readConsentPolicy({...policy,rollPolicy:"unknown"}),null);
});

test("snapshot metadata and native index timing survive client projection", () => {
  const base = { proposal:"A",until:20,roll:{a:true},history:[],responses:{},standing:{},closed:false,outcome:"pending" };
  const argsAt = { boardId:"decision.args",status:"recorded",count:1,hash:"ab".repeat(32),opener:"a",codec:"rhogov-args-at/1" };
  const r=toIssue("decision",{consent:{...base,freezeArgs:false,argsAt}})!.consent!;
  assert.equal(r.freezeArgs,false);
  assert.deepEqual(r.argsAt,argsAt);
  assert.equal(argumentTiming(r,"decision.args",0),"opening");
  assert.equal(argumentTiming(r,"decision.args",1),"later");
  assert.equal(argumentTiming(r,"other.args",1),"unknown");
  const legacy=toIssue("decision",{consent:base})!.consent!;
  assert.equal(legacy.freezeArgs,undefined);
  assert.equal(argumentTiming(legacy,"decision.args",1),"unknown");
  const invalid=toIssue("decision",{consent:{...base,argsAt:{...argsAt,hash:"broken"}}})!.consent!;
  assert.equal(invalid.argsAt,undefined);
});

test("combined policy projection rejects unknown fields and mismatched lock flag", () => {
  const policy = {version:"consent-policy/1",rollPolicy:"open",reobject:true,freezeArgs:true};
  const base = {proposal:"A",until:20,roll:{a:true},history:[],responses:{},standing:{},closed:false,outcome:"pending"};
  assert.deepEqual(readCombinedConsentPolicy(policy),policy);
  assert.equal(readCombinedConsentPolicy({...policy,extra:true}),null);
  assert.equal(readCombinedConsentPolicy({...policy,freezeArgs:"true"}),null);
  assert.deepEqual(toIssue("d",{consent:{...base,policy,freezeArgs:true}})!.consent!.policy,policy);
  assert.equal(toIssue("d",{consent:{...base,policy,freezeArgs:false}})!.consent!.policy,null);
  assert.equal(toIssue("d",{consent:{...base,policy}})!.consent!.policy,null);
});

test("single-write budget is capability scoped, selected before signing, without retry", async () => {
  for (const [cap, expected] of [["consentCombinedPolicySupported",3_000_000],["consentPolicySupported",2_000_000],["consentArgsPolicySupported",2_000_000],["legacy",1_000_000]] as const) {
    const g = new Gov({name:"fixture",node:"http://127.0.0.1:40403",issue:"rho:id:issue",group:"rho:id:group",inbox:"rho:id:inbox"},()=>"fixture-key");
    const budgets: number[] = [];
    g.node.explore = async term => [cap !== "legacy" && term.includes('"' + cap + '"')];
    g.node.deploy = async (_term,_key,opts={}) => { budgets.push(opts.phloLimit ?? 1_000_000); return []; };
    await g.addOption("decision","Argument");
    await g.createGroup("group","Group","open");
    await g.finishCouncilConsent("decision");
    assert.deepEqual(budgets,[expected,1_000_000,cap === "legacy" ? 2_000_000 : expected]);
    g.node.deploy = async (_term,_key,opts={}) => { budgets.push(opts.phloLimit ?? 1_000_000); throw new Error("resource exhausted"); };
    await assert.rejects(g.addOption("decision","Another argument"),/resource exhausted/);
    assert.equal(budgets.length,4);
    assert.equal(budgets[3],expected);
  }
});
