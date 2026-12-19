import assert from "node:assert/strict";
import { test } from "node:test";
import { consentStatus, readConsentPolicy } from "../src/chain/council-consent";
import { toIssue } from "../src/chain/gov";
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
