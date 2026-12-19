import { installIssueProgram } from "./rgov-core.js";
import { CONSENT } from "./council-consent-rho.js";

// This is the Council extension of the vendored Issue/4 installer. Keep the
// upstream contract byte-for-byte reproducible and fail closed if an extension
// point changes when the vendor is refreshed.
export function replaceOnce(source, marker, replacement) {
  const at = source.indexOf(marker);
  if (at < 0 || source.indexOf(marker, at + marker.length) >= 0) {
    throw new Error("Missing or ambiguous Council contract hook: " + marker);
  }
  return source.slice(0, at) + replacement + source.slice(at + marker.length);
}

const sealedActive = i => i + '.getOrElse("sealed", {}).getOrElse("closed", true) == false';
const votingBlocked = i => "(" + sealedActive(i) + ") or " + i + '.getOrElse("consent", {}) != {}';

const COMMITMENTS = String.raw`contract pickCouncilAction(@actions, @index, ret) = {
    match actions {
      [action /\ String ...rest] => {
        match index == 0 {
          true => { ret!(action) }
          false => { pickCouncilAction!(rest, index - 1, *ret) }
        }
      }
      _ => { ret!(Nil) }
    }
  } |

  contract councilCommitment(@me, @iid, @verb, @args, @i, ret) = {
    let @grants <- i.getOrElse("commitments", {}) in {
      match [verb, args] {
        ["offer", [index /\ Int, token /\ String, executor /\ String]] => {
          match [i.get("status") == "closed" and i.get("voters").contains(me),
                 index >= 0 and index < 64 and token.length() == 32 and executor.length() >= 24 and executor.length() <= 64,
                 grants.contains(token) == false and grants.keys().toList().length() < 128] {
            [true, true, true] => {
              match i.get("results").getOrElse(i.get("by"), Nil) {
                {"phase": "decided", "actions": actions, ..._} => {
                  new found in {
                    pickCouncilAction!(actions, index, *found) |
                    for (@action <- found) {
                      match action {
                        Nil => { ret!((i, ("gov-error", "no such Council action", iid))) }
                        _ => {
                          ret!((i.set("commitments", grants.set(token, {"index": index, "action": action,
                            "member": me, "executor": executor, "status": "active"})), ("commitment-offered", iid, token)))
                        }
                      }
                    }
                  }
                }
                _ => { ret!((i, ("gov-error", "no Council decision of record", iid))) }
              }
            }
            _ => { ret!((i, ("gov-error", "commitment needs a decision participant, a new token and a scoped action", iid))) }
          }
        }
        [op /\ String, [token /\ String]] => {
          let @grant <- grants.getOrElse(token, {}) in {
            match [op, grant.getOrElse("status", "missing"), grant.getOrElse("member", Nil) == me,
                   grant.getOrElse("executor", Nil) == me and i.get("status") == "closed"] {
              ["withdraw", "active", true, _] => {
                ret!((i.set("commitments", grants.set(token, grant.set("status", "withdrawn"))), ("commitment-withdrawn", iid, token)))
              }
              ["use", "active", _, true] => {
                ret!((i.set("commitments", grants.set(token, grant.set("status", "used"))), ("commitment-used", iid, token)))
              }
              _ => { ret!((i, ("gov-error", "no active commitment for this signer and operation", iid))) }
            }
          }
        }
        _ => { ret!((i, ("gov-error", "bad commitment action", iid))) }
      }
    }
  } |

  `;

const SEALED = String.raw`contract councilSeal(@me, @iid, @action, @args, @i, ret) = {
    new b in {
      sealBlock!(*b) |
      for (@height, @timestamp, @shard <- b) {
        let @r <- i.getOrElse("sealed", {}) in {
          match [action, args] {
            ["start", [nonce /\ String, commitBlocks /\ Int, revealBlocks /\ Int]] => {
              match [
                i.get("by") == me and i.get("status") == "open",
                r == {} and nonce.length() == 32 and commitBlocks >= 1 and commitBlocks <= 100
                  and revealBlocks >= 1 and revealBlocks <= 100,
                (i.get("mode") == "estimate" and i.get("ballots") == {})
                  or (i.get("mode") == "args" and i.get("options") == [] and i.get("ballots") == {})
              ] {
                [true, true, true] => {
                  ret!((i.set("sealed", {
                    "nonce": nonce, "commitUntil": height + commitBlocks,
                    "revealUntil": height + commitBlocks + revealBlocks,
                    "commits": {}, "reveals": {}, "withdrawn": {}, "closed": false
                  }), ("sealed-started", iid)))
                }
                _ => { ret!((i, ("gov-error", "only the opener can seal an empty Council issue", iid))) }
              }
            }
            ["commit", [digest /\ String]] => {
              match [
                r.getOrElse("closed", true) == false and height < r.getOrElse("commitUntil", 0),
                i.get("voters").contains(me) and digest.length() == 64,
                r.getOrElse("commits", {}).contains(me)
              ] {
                [true, true, false] => {
                  ret!((i.set("sealed", r.set("commits", r.get("commits").set(me, digest))), ("sealed-committed", iid, me)))
                }
                _ => { ret!((i, ("gov-error", "sealed commit is closed, ineligible or already made", iid))) }
              }
            }
            ["withdraw", []] => {
              match [
                r.getOrElse("closed", true) == false and height < r.getOrElse("revealUntil", 0),
                r.getOrElse("commits", {}).contains(me) and r.getOrElse("reveals", {}).contains(me) == false,
                r.getOrElse("withdrawn", {}).contains(me)
              ] {
                [true, true, false] => {
                  ret!((i.set("sealed", r.set("withdrawn", r.get("withdrawn").set(me, true))), ("sealed-withdrawn", iid, me)))
                }
                _ => { ret!((i, ("gov-error", "no unpublished sealed commitment to withdraw", iid))) }
              }
            }
            ["reveal", [nonce /\ String, payload /\ String]] => {
              match [
                r.getOrElse("closed", true) == false and height >= r.getOrElse("commitUntil", 0)
                  and height < r.getOrElse("revealUntil", 0),
                r.getOrElse("commits", {}).contains(me) and r.getOrElse("withdrawn", {}).contains(me) == false
                  and r.getOrElse("reveals", {}).contains(me) == false,
                nonce.length() == 32 and payload.length() > 0 and payload.length() <= 2048
              ] {
                [true, true, true] => {
                  new digest in {
                    sealHash!(("rhogov-sealed/1|" ++ iid ++ "|" ++ r.get("nonce") ++ "|" ++ me ++ "|" ++ nonce ++ "|" ++ payload).toUtf8Bytes(), *digest) |
                    for (@h <- digest) {
                      match h.bytesToHex() == r.get("commits").get(me) {
                        true => {
                          ret!((i.set("sealed", r.set("reveals", r.get("reveals").set(me, payload))), ("sealed-revealed", iid, me)))
                        }
                        false => { ret!((i, ("gov-error", "sealed reveal does not match the commitment", iid))) }
                      }
                    }
                  }
                }
                _ => { ret!((i, ("gov-error", "sealed reveal is early, late, withdrawn or ineligible", iid))) }
              }
            }
            ["finish", []] => {
              match r.getOrElse("closed", true) == false and height >= r.getOrElse("revealUntil", 0) {
                true => { ret!((i.set("sealed", r.set("closed", true)), ("sealed-finished", iid))) }
                false => { ret!((i, ("gov-error", "sealed round is still active or already closed", iid))) }
              }
            }
            _ => { ret!((i, ("gov-error", "bad sealed action", iid))) }
          }
        }
      }
    }
  } |

  `;

export function installCouncilIssueProgram() {
  let source = installIssueProgram();
  source = replaceOnce(source, '("version", "Issue/4")', '("version", "Issue/7")');
  source = replaceOnce(source, "new state, ownerIdx, ownerCh,", "new state, ownerIdx, ownerCh, councilSeal, councilCommitment, councilConsent, pickCouncilAction, sealHash(`rho:crypto:sha256Hash`), sealBlock(`rho:block:data`),");
  source = replaceOnce(source, "contract doSelf(@me, @verb, @args, ret)", SEALED + COMMITMENTS + CONSENT + "contract doSelf(@me, @verb, @args, ret)");
  source = replaceOnce(source, '        ["open", [iid, gid, title, mode, options, voters]] => {', String.raw`        ["consent", [iid /\ String, op, args]] => {
          match s.getOrElse(iid, Nil) {
            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }
            i => {
              new answer in {
                councilConsent!(me, iid, op, args, i, *answer) |
                for (@(updated, result) <- answer) { state!(s.set(iid, updated)) | ownerIdx!(idx) | ret!(result) }
              }
            }
          }
        }

        ["commitment", [iid /\ String, op, args]] => {
          match s.getOrElse(iid, Nil) {
            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }
            i => {
              new answer in {
                councilCommitment!(me, iid, op, args, i, *answer) |
                for (@(updated, result) <- answer) { state!(s.set(iid, updated)) | ownerIdx!(idx) | ret!(result) }
              }
            }
          }
        }

        ["sealed", [iid /\ String, action, args]] => {
          match s.getOrElse(iid, Nil) {
            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }
            i => {
              new answer in {
                councilSeal!(me, iid, action, args, i, *answer) |
                for (@(updated, result) <- answer) { state!(s.set(iid, updated)) | ownerIdx!(idx) | ret!(result) }
              }
            }
          }
        }

        ["open", [iid, gid, title, mode, options, voters]] => {`);
  source = replaceOnce(source, '        ["ballotsOf", [iid]]', '        ["sealedSupported", []] => { ret!(true) }\n        ["commitmentsSupported", []] => { ret!(true) }\n        ["consentSupported", []] => { ret!(true) }\n        ["ballotsOf", [iid]]');
  const propose = `        ["propose", [iid, result]] => {
          match s.getOrElse(iid, Nil) {
            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }
            i => {
              match i.getOrElse("by", Nil) == me {
                false => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "not the opener", iid)) }
                true  => {`;
  source = replaceOnce(source, propose, `        ["propose", [iid, result]] => {
          match s.getOrElse(iid, Nil) {
            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }
            i => {
              match [i.getOrElse("by", Nil) == me, i.get("status"), i.get("results").getOrElse(me, Nil), i.getOrElse("consent", {}) == {}] {
                [_, _, _, false] => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "consent record is separate", iid)) }
                [false, _, _, _] => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "not the opener", iid)) }
                [true, "closed", {"phase": "decided", ..._}, _] => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "closed", iid)) }
                _ => {`);
  source = replaceOnce(source, 'i.getOrElse("by", Nil) == me, i.getOrElse("status", "open") == "closed"',
    'i.getOrElse("by", Nil) == me, i.getOrElse("status", "open") == "closed" or (' + votingBlocked("i") + ')');
  source = replaceOnce(source, 'match i.getOrElse("status", "open") == "open" {',
    'match i.getOrElse("status", "open") == "open" and (' + votingBlocked("i") + ') == false {');
  source = replaceOnce(source, 'match i2.getOrElse("status", "open") == "open" {',
    'match i2.getOrElse("status", "open") == "open" and (' + votingBlocked("i2") + ') == false {');
  source = replaceOnce(source, 'match [i.getOrElse("status", "open") == "open",',
    'match [i.getOrElse("status", "open") == "open" and (' + votingBlocked("i") + ') == false,');
  for (const verb of ["lock", "close"]) {
    const prefix = '        ["' + verb + '", [iid]] => {\n'
      + '          match s.getOrElse(iid, Nil) {\n'
      + '            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }\n'
      + '            i => {\n'
      + '              match i.getOrElse("by", Nil) == me';
    const activeIssue = verb === "lock" ? ' and i.get("status") != "closed"' : "";
    source = replaceOnce(source, prefix, prefix + ' and (' + votingBlocked("i") + ') == false' + activeIssue);
  }
  const enroll = '        ["enroll", [iid, addr]] => {\n          match s.getOrElse(iid, Nil) {\n            Nil => { state!(s) | ownerIdx!(idx) | ret!(("gov-error", "no such issue", iid)) }\n            i => {\n              match i.getOrElse("by", Nil) == me';
  source = replaceOnce(source, enroll, enroll + ' and i.getOrElse("consent", {}) == {}');
  return source;
}
