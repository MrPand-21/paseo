import { readUpstreamState } from "@/git/policy";
import type { CheckoutStatusPayload } from "@/git/use-status-query";

/** What the Changes pane's one primary button does, in the order the repo needs it. */
export type SmartCommitState =
  | { kind: "commit" }
  | { kind: "push"; ahead: number }
  | { kind: "sync"; ahead: number; behind: number }
  | { kind: "pull"; behind: number }
  | { kind: "up-to-date" };

export interface SmartCommitInput {
  hasUncommittedChanges: boolean;
  ahead: number;
  behind: number;
}

export function resolveSmartCommitState(input: SmartCommitInput): SmartCommitState {
  const { hasUncommittedChanges, ahead, behind } = input;
  if (hasUncommittedChanges) return { kind: "commit" };
  if (ahead > 0 && behind > 0) return { kind: "sync", ahead, behind };
  if (ahead > 0) return { kind: "push", ahead };
  if (behind > 0) return { kind: "pull", behind };
  return { kind: "up-to-date" };
}

type SyncCountsStatus = Pick<
  CheckoutStatusPayload,
  | "isDirty"
  | "aheadBehind"
  | "aheadOfOrigin"
  | "behindOfOrigin"
  | "upstreamState"
  | "isPaseoOwnedWorktree"
>;

/**
 * Counts the commits the button would send and receive, the way the git policy decides whether
 * Push and Pull are available: against the upstream when the branch has one, against the base
 * branch for a first push.
 */
export function readSmartCommitInput(status: SyncCountsStatus): SmartCommitInput {
  const hasUncommittedChanges = Boolean(status.isDirty);
  const aheadOfBase = status.aheadBehind?.ahead ?? 0;
  switch (readUpstreamState(status)) {
    case "tracked":
      return {
        hasUncommittedChanges,
        ahead: status.aheadOfOrigin ?? 0,
        behind: status.behindOfOrigin ?? 0,
      };
    case "none":
      return { hasUncommittedChanges, ahead: aheadOfBase, behind: 0 };
    case "gone":
    case "unknown":
      return {
        hasUncommittedChanges,
        ahead: status.isPaseoOwnedWorktree ? aheadOfBase : 0,
        behind: 0,
      };
  }
}
