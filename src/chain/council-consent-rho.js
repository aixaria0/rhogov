// Contract extension: a consent round freezes its option and electorate.
// A participant's latest response is separate from the append-only history.
// No response, including explicit abstention, creates a personal commitment.
export const CONSENT = String.raw`contract councilConsent(@me, @iid, @verb, @args, @i, ret) = {
    new b in {
      sealBlock!(*b) |
      for (@height, @timestamp, @shard <- b) {
        let @r <- i.getOrElse("consent", {}) in {
          match [verb, args] {
            ["start", [index /\ Int, blocks /\ Int]] => {
              match [i.get("by") == me and i.get("status") == "open",
                     i.get("mode") == "approval" and i.get("ballots") == {} and i.get("guests") == {} and r == {},
                     i.get("voters") != {} and i.get("voters").keys().toList().length() <= 128 and index >= 0 and index < 64 and blocks >= 1 and blocks <= 100,
                     i.get("results").getOrElse(me, Nil) == Nil or i.get("results").getOrElse(me, Nil) == {"phase": "deliberate"} or i.get("results").getOrElse(me, Nil) == {"phase": "vote"} or i.get("results").getOrElse(me, Nil) == {"phase": "deliberate", "hold": true}] {
                [true, true, true, true] => {
                  new found in {
                    pickCouncilAction!(i.get("options"), index, *found) |
                    for (@proposal <- found) {
                      match proposal {
                        Nil => { ret!((i, ("gov-error", "no such consent proposal", iid))) }
                        _ => {
                          ret!((i.set("consent", {"proposal": proposal, "until": height + blocks,
                            "roll": i.get("voters"), "history": [], "responses": {}, "standing": {}, "closed": false,
                            "outcome": "pending"}), ("consent-started", iid)))
                        }
                      }
                    }
                  }
                }
                _ => { ret!((i, ("gov-error", "consent needs the opener, a proposal and an empty approval instrument", iid))) }
              }
            }
            [op /\ String, [reason /\ String]] => {
              let @standing <- r.getOrElse("standing", {}) in {
                let @history <- r.getOrElse("history", []) in {
                  match [r.getOrElse("closed", true) == false and height < r.getOrElse("until", 0),
                         r.getOrElse("roll", {}).contains(me),
                         history.length() < 512 and reason.length() <= 2048] {
                    [true, true, true] => {
                      let @entry <- {"author": me, "kind": op, "reason": reason, "height": height} in {
                        match [op, standing.contains(me), reason.length() > 0, r.get("responses").getOrElse(me, "silent") == "silent" or r.get("responses").getOrElse(me, "silent") == "abstain", r.get("responses").getOrElse(me, "silent") == "silent"] {
                          ["object", false, true, true, _] => {
                            ret!((i.set("consent", r.set("standing", standing.set(me, reason))
                              .set("history", history ++ [entry]).set("responses", r.get("responses").set(me, op))),
                              ("consent-response", iid, me)))
                          }
                          ["resolve", true, true, _, _] => {
                            ret!((i.set("consent", r.set("standing", standing.delete(me))
                              .set("history", history ++ [entry]).set("responses", r.get("responses").set(me, op))),
                              ("consent-response", iid, me)))
                          }
                          ["withdraw", true, _, _, _] => {
                            ret!((i.set("consent", r.set("standing", standing.delete(me))
                              .set("history", history ++ [entry]).set("responses", r.get("responses").set(me, op))),
                              ("consent-response", iid, me)))
                          }
                          ["abstain", false, false, _, true] => {
                            ret!((i.set("consent", r.set("history", history ++ [entry])
                              .set("responses", r.get("responses").set(me, op))), ("consent-response", iid, me)))
                          }
                          _ => { ret!((i, ("gov-error", "invalid consent response or outstanding objection", iid))) }
                        }
                      }
                    }
                    _ => { ret!((i, ("gov-error", "consent window closed, ineligible or response limit", iid))) }
                  }
                }
              }
            }
            ["finish", []] => {
              match r.getOrElse("closed", true) == false and height >= r.getOrElse("until", 0) {
                true => {
                  match r.get("standing") == {} {
                    true => {
                      ret!((i.set("consent", r.set("closed", true).set("outcome", "safe-enough-to-try"))
                        .set("status", "closed"), ("consent-finished", iid, "safe-enough-to-try")))
                    }
                    false => {
                      ret!((i.set("consent", r.set("closed", true).set("outcome", "objection-outstanding"))
                        .set("status", "closed"), ("consent-finished", iid, "objection-outstanding")))
                    }
                  }
                }
                false => { ret!((i, ("gov-error", "consent window still open or already closed", iid))) }
              }
            }
            _ => { ret!((i, ("gov-error", "bad consent action", iid))) }
          }
        }
      }
    }
  } |

  `;
