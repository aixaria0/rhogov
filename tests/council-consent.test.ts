import assert from "node:assert/strict";
import { test } from "node:test";
import { consentStatus } from "../src/chain/council-consent";
import { toIssue } from "../src/chain/gov";
import { installCouncilIssueProgram } from "../src/chain/council-workflows-rho.js";
import { channelText } from "../src/chain/rgov-core.js";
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
  assert.match(source, /Issue\/7/);
  assert.match(source, /"consentSupported"/);
  assert.match(source, /"cast"/);
  assert.match(source, /"consent record is separate"/);
  assert.match(source, /"objection-outstanding"/);
  assert.match(source, /"safe-enough-to-try"/);
});
