// Route reserved charter references before requesting an ordinary vote tally.
import type { Gov } from "../chain/gov";
import { aboutIssueId, argsIssueId } from "../chain/council";

/** Preserve exact legacy /1 routing; unknown or malformed later versions fail closed. */
export function needsCharterIssueView(title: string, proposalId = ""): boolean {
  if (title.startsWith("qos/charter-ref/1:") || title.startsWith("qos/success-charter/1:")) return false;
  return title.startsWith("qos/charter-ref/") || title.startsWith("qos/success-charter/") ||
    /^success-charter-[a-f0-9]{64}$/.test(proposalId);
}

export async function loadIssueScreen(
  G: Pick<Gov, "issue" | "group" | "outcome">, gid: string, iid: string,
) {
  const i = await G.issue(iid);
  if (!i) return { kind: "missing" } as const;
  if (needsCharterIssueView(i.title, i.id)) {
    return {
      kind: "charter",
      i, version: i.title.startsWith("qos/charter-ref/2:") ? "v2" : "unsupported",
    } as const;
  }

  const [g, out, about] = await Promise.all([
    G.group(gid), G.outcome(gid, iid), G.issue(aboutIssueId(iid)).catch(() => null),
  ]);
  if (!g) return { kind: "missing" } as const;
  // The sibling issue may have been opened by anyone; only the opener's description counts.
  return { kind: "ordinary", i, g, out, about: about?.by === i.by ? about.title : "" } as const;
}

/** Never read ordinary decision inputs or mount its controls for a reserved charter. */
export async function loadCouncilIssue(G: Pick<Gov, "issue">, iid: string) {
  const i = await G.issue(iid);
  if (!i) return { kind: "missing" } as const;
  if (needsCharterIssueView(i.title, i.id)) return { kind: "charter", i } as const;
  return { kind: "ordinary", i, args: await G.issue(argsIssueId(iid)) } as const;
}
