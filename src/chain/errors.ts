// errors.ts — what a failed chain read actually means.
//
// RNode.request() turns a non-2xx answer into an Error whose message is the
// node's own body. The status code is not kept, so the words are the evidence.
// Two of those words look alike to a user but are opposites:
//
//   - the node did not answer at all (network, timeout) — it may have moved;
//   - the node answered and refused the read (memory pressure) — it is there,
//     the community's contracts are untouched, and retrying is the whole fix.
//
// Treating the second as the first is how a throttled playground looked like a
// reset network or a wrong community address (rhogov#122).

export type ChainFailure = "unreachable" | "busy" | "contracts";

// The words RNode.request() uses when the request never reached the node.
const UNREACHABLE = /can't reach the node|failed to fetch|no answer in|\bnetwork\b/i;

// rholo's admission refusal, verbatim from the 503 body:
//   resource state throttled: headroom below the throttle floor (528 MiB
//   available); new deploy and explore work is refused while the node is throttled
// Older builds say "critical floor"; the status code is matched too, for a node
// that ever answers with the code but not the sentence.
const BUSY = /\bresource state (?:throttled|critical|unavailable)\b|\bthrottled\b|\b(?:throttle|critical) floor\b|\bheadroom below\b|\bHTTP (?:429|503)\b/i;

/** Classify the message on a failed read. `contracts` is the residual case, not a guess. */
export function chainFailure(error: string): ChainFailure {
  // A node's own refusal proves it answered, so it outranks the broad
  // "network" word that any proxy or platform error text might contain.
  if (BUSY.test(error)) return "busy";
  if (UNREACHABLE.test(error)) return "unreachable";
  return "contracts";
}
