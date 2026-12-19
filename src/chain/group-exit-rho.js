import { installGroupProgram } from "./rgov-core.js";
import { replaceOnce } from "./council-workflows-rho.js";

const EXIT = String.raw`contract dropDelegate(@rows, @leaver, @kept, ret) = {
    match rows {
      [(from, to) ...rest] => {
        match from == leaver or to == leaver {
          true => { dropDelegate!(rest, leaver, kept, *ret) }
          false => { dropDelegate!(rest, leaver, kept.set(from, to), *ret) }
        }
      }
      _ => { ret!(kept) }
    }
  } |

  contract dropTopicDelegate(@topics, @leaver, @kept, ret) = {
    match topics {
      [(issue, rows) ...rest] => {
        new filtered in {
          dropDelegate!(rows.toList(), leaver, {}, *filtered) |
          for (@updated <- filtered) {
            match updated == {} {
              true => { dropTopicDelegate!(rest, leaver, kept, *ret) }
              false => { dropTopicDelegate!(rest, leaver, kept.set(issue, updated), *ret) }
            }
          }
        }
      }
      _ => { ret!(kept) }
    }
  } |

  contract finishGroupExit(@me, @gid, @g, ret) = {
    new standing, topics in {
      dropDelegate!(g.getOrElse("deleg", {}).toList(), me, {}, *standing) |
      dropTopicDelegate!(g.getOrElse("topic", {}).toList(), me, {}, *topics) |
      for (@deleg <- standing; @topic <- topics) {
        ret!((g.set("members", g.get("members").delete(me)).set("admins", g.get("admins").delete(me))
                .set("adminReady", g.getOrElse("adminReady", {}).delete(me)).set("invited", g.getOrElse("invited", {}).delete(me))
                .set("deleg", deleg).set("topic", topic), ("left", gid, me)))
      }
    }
  } |

  contract leaveCouncilGroup(@me, @gid, @next, @g, ret) = {
    let @admins <- g.get("admins") in {
      let @members <- g.get("members") in {
        match next {
          Nil => {
            match admins.contains(me) and admins.delete(me) == {} and members.delete(me) != {} {
              true => { ret!((g, ("gov-error", "last admin", gid))) }
              false => { finishGroupExit!(me, gid, g, *ret) }
            }
          }
          candidate /\ String => {
            match admins.contains(me) and candidate != me and members.contains(candidate)
              and g.getOrElse("adminReady", {}).contains(candidate) {
              true => {
                finishGroupExit!(me, gid, g.set("admins", admins.set(candidate, true))
                  .set("members", members.set(candidate, members.get(candidate).set("role", "admin")))
                  .set("adminReady", g.get("adminReady").delete(candidate)), *ret)
              }
              false => { ret!((g, ("gov-error", "successor has not opted in", gid))) }
            }
          }
          _ => { ret!((g, ("gov-error", "bad successor", gid))) }
        }
      }
    }
  } |

  `;

export function installGroupExitProgram() {
  let source = installGroupProgram();
  source = replaceOnce(source, '("version", "Group/4")', '("version", "Group/5")');
  source = replaceOnce(source, "new state, ownerCh,", "new state, ownerCh, dropDelegate, dropTopicDelegate, finishGroupExit, leaveCouncilGroup,");
  source = replaceOnce(source, "contract doSelf(@me, @verb, @args, ret)", EXIT + "contract doSelf(@me, @verb, @args, ret)");
  const first = source.indexOf('        ["leave", [gid]]');
  const last = source.indexOf('        // Own row only, by construction', first);
  if (first < 0 || last < 0) throw new Error("Missing Group exit hooks");
  source = source.slice(0, first) + String.raw`        ["decline", [gid /\ String]] => {
          match s.getOrElse(gid, Nil) {
            Nil => { state!(s) | ret!(("gov-error", "no such group", gid)) }
            g => {
              let @updated <- s.set(gid, g.set("invited", g.getOrElse("invited", {}).delete(me))) in {
                let @ask <- "~asks:" ++ gid in {
                  match s.getOrElse(ask, Nil) {
                    Nil => { state!(updated) | ret!(("declined", gid, me)) }
                    request => {
                      match request.get("admins").contains(me) {
                        true => { state!(updated) | ret!(("declined", gid, me)) }
                        false => { state!(updated.set(ask, request.set("members", request.get("members").delete(me)))) | ret!(("declined", gid, me)) }
                      }
                    }
                  }
                }
              }
            }
          }
        }

        ["adminReady", [gid /\ String, ready]] => {
          match s.getOrElse(gid, Nil) {
            Nil => { state!(s) | ret!(("gov-error", "no such group", gid)) }
            g => {
              let @willing <- g.getOrElse("adminReady", {}) in {
                match [g.get("members").contains(me), ready] {
                  [true, true] => { state!(s.set(gid, g.set("adminReady", willing.set(me, true)))) | ret!(("admin-ready", gid, me)) }
                  [true, false] => { state!(s.set(gid, g.set("adminReady", willing.delete(me)))) | ret!(("admin-unready", gid, me)) }
                  _ => { state!(s) | ret!(("gov-error", "not a member", me)) }
                }
              }
            }
          }
        }

        ["leave", [gid /\ String]] => { leaveCouncilGroupFromState!(me, gid, Nil, s, *ret) }
        ["leave", [gid /\ String, next /\ String]] => { leaveCouncilGroupFromState!(me, gid, next, s, *ret) }

` + source.slice(last);
  source = replaceOnce(source, "finishGroupExit, leaveCouncilGroup,", "finishGroupExit, leaveCouncilGroup, leaveCouncilGroupFromState,");
  source = replaceOnce(source, "contract doSelf(@me, @verb, @args, ret)", `contract leaveCouncilGroupFromState(@me, @gid, @next, @s, ret) = {
    match s.getOrElse(gid, Nil) {
      Nil => { state!(s) | ret!(("gov-error", "no such group", gid)) }
      g => {
        new answer in {
          leaveCouncilGroup!(me, gid, next, g, *answer) |
          for (@(updated, result) <- answer) { state!(s.set(gid, updated)) | ret!(result) }
        }
      }
    }
  } |

  contract doSelf(@me, @verb, @args, ret)`);
  const delegating = `        ["delegate", [gid, to, issueId]] => {
          match s.getOrElse(gid, Nil) {
            Nil => { state!(s) | ret!(("gov-error", "no such group", gid)) }
            g => {
              match issueId {`;
  source = replaceOnce(source, delegating, delegating.replace("match issueId {", `match [g.get("members").contains(me) and g.get("members").contains(to), issueId] {
                [false, _] => { state!(s) | ret!(("gov-error", "delegation needs two current members", gid)) }`));
  source = replaceOnce(source, '                Nil => { state!(s.set(gid, g.set("deleg", g.getOrElse("deleg", {}).set(me, to))))',
    '                [true, Nil] => { state!(s.set(gid, g.set("deleg", g.getOrElse("deleg", {}).set(me, to))))');
  source = replaceOnce(source, '                _   => {\n                  let @topic <- g.getOrElse("topic", {}) in {\n                    state!(s.set(gid, g.set("topic", topic.set(issueId, topic.getOrElse(issueId, {}).set(me, to)))))',
    '                [true, _] => {\n                  let @topic <- g.getOrElse("topic", {}) in {\n                    state!(s.set(gid, g.set("topic", topic.set(issueId, topic.getOrElse(issueId, {}).set(me, to)))))');
  return replaceOnce(source, '        ["groupOf", [gid]]', '        ["exitSupported", []] => { ret!(true) }\n        ["groupOf", [gid]]');
}
