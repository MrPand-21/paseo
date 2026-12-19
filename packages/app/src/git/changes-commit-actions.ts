import type { SmartCommitState } from "@/git/smart-commit-state";
import {
  actionsWithoutPrimary,
  type GitAction,
  type GitActionId,
  type GitActions,
} from "@/git/policy";

export interface ChangesCommitActions {
  /** Present only while the workspace has something to commit. */
  commit: GitAction | null;
  pull: GitAction | null;
  push: GitAction | null;
  /** Pull, then push. */
  sync: GitAction | null;
  /** Every action but Commit, the promoted one first. Pull, Push and Sync sit in the menu. */
  more: GitAction[];
}

/**
 * Lays the policy's actions out for the Changes pane: one smart button runs one of them and the
 * menu holds every action but Commit. Nothing the policy offers is dropped.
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
    sync: find("pull-and-push"),
    more: all.filter((action) => action.id !== "commit"),
  };
}

/**
 * The policy action the smart button runs. Null when there is nothing to do. A running action
 * keeps the button until it ends, because the state moves under it: a sync is only ahead once its
 * pull has landed.
 */
export function smartCommitAction(
  state: SmartCommitState,
  actions: ChangesCommitActions,
): GitAction | null {
  const running = [actions.commit, actions.pull, actions.push, actions.sync].find(
    (action) => action?.status === "pending",
  );
  if (running) return running;
  switch (state.kind) {
    case "commit":
      return actions.commit;
    case "push":
      return actions.push;
    case "pull":
      return actions.pull;
    case "sync":
      return actions.sync;
    case "up-to-date":
      return null;
  }
}

/** The action cannot run now: it is missing, busy, or the policy says why it is unavailable. */
export function isGitActionBlocked(action: GitAction | null): boolean {
  return !action || action.disabled || Boolean(action.unavailableMessage);
}
