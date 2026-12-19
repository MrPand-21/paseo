import {
  actionsWithoutPrimary,
  type GitAction,
  type GitActionId,
  type GitActions,
} from "@/git/policy";

const BUTTON_ACTION_IDS = new Set<GitActionId>(["commit", "pull", "push"]);

export interface ChangesCommitActions {
  /** Present only while the workspace has something to commit. */
  commit: GitAction | null;
  pull: GitAction | null;
  push: GitAction | null;
  /** Every other action the policy offers, the promoted one first. */
  more: GitAction[];
}

/**
 * Lays the policy's actions out for the Changes pane: Commit, Pull and Push get their own
 * buttons and the rest go in one menu. Nothing the policy offers is dropped.
 */
export function splitChangesCommitActions(gitActions: GitActions): ChangesCommitActions {
  const all = [
    ...(gitActions.primary ? [gitActions.primary] : []),
    ...actionsWithoutPrimary(gitActions),
  ];
  const find = (id: GitActionId) => all.find((action) => action.id === id) ?? null;
  return {
    commit: find("commit"),
    pull: find("pull"),
    push: find("push"),
    more: all.filter((action) => !BUTTON_ACTION_IDS.has(action.id)),
  };
}

/** The action cannot run now: it is missing, busy, or the policy says why it is unavailable. */
export function isGitActionBlocked(action: GitAction | null): boolean {
  return !action || action.disabled || Boolean(action.unavailableMessage);
}
