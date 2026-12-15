import assert from "node:assert/strict";
import { test } from "node:test";
import { consentStatus, argumentTiming } from "../src/chain/council-consent";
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
