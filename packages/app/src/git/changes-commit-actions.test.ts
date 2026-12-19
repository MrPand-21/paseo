import { describe, expect, it } from "vitest";
import { isGitActionBlocked, splitChangesCommitActions } from "./changes-commit-actions";
import type { GitAction, GitActionId, GitActions } from "./policy";

function action(id: GitActionId, overrides: Partial<GitAction> = {}): GitAction {
  return {
    id,
    label: id,
    pendingLabel: `${id}...`,
    successLabel: `${id} done`,
    disabled: false,
    status: "idle",
    startsGroup: false,
    handler: () => undefined,
    ...overrides,
  };
}

function ids(actions: GitAction[]): GitActionId[] {
  return actions.map((item) => item.id);
}

// The policy keeps the remote actions and the feature actions in `secondary`, and repeats the
// promoted one as `primary`. Commit and a promoted Archive exist only as `primary`.
const SECONDARY: GitActionId[] = [
  "pull",
  "push",
  "pull-and-push",
  "pr",
  "merge-branch",
  "merge-from-base",
  "archive-workspace",
];

function gitActions(primary: GitAction | null, secondary = SECONDARY): GitActions {
  return { primary, secondary: secondary.map((id) => action(id)), menu: [] };
}

describe("splitChangesCommitActions", () => {
  it("gives Commit, Pull and Push their own slots and keeps every other action in the menu", () => {
    const split = splitChangesCommitActions(gitActions(action("commit")));

    expect(split.commit?.id).toBe("commit");
    expect(split.pull?.id).toBe("pull");
    expect(split.push?.id).toBe("push");
    expect(ids(split.more)).toEqual([
      "pull-and-push",
      "pr",
      "merge-branch",
      "merge-from-base",
      "archive-workspace",
    ]);
  });

  it("has no Commit while there is nothing to commit, and lists a promoted Push once", () => {
    const split = splitChangesCommitActions(gitActions(action("push")));

    expect(split.commit).toBeNull();
    expect(split.push?.id).toBe("push");
    expect(ids(split.more)).not.toContain("push");
  });

  it("puts a promoted action that has no button first in the menu, once", () => {
    const split = splitChangesCommitActions(gitActions(action("pr")));

    expect(ids(split.more)).toEqual([
      "pr",
      "pull-and-push",
      "merge-branch",
      "merge-from-base",
      "archive-workspace",
    ]);
  });

  it("keeps a promoted Archive, which the policy drops from its secondary list", () => {
    const split = splitChangesCommitActions(
      gitActions(action("archive-workspace"), ["pull", "push", "pull-and-push"]),
    );

    expect(ids(split.more)).toEqual(["archive-workspace", "pull-and-push"]);
  });

  it("offers nothing outside a git workspace", () => {
    expect(splitChangesCommitActions({ primary: null, secondary: [], menu: [] })).toEqual({
      commit: null,
      pull: null,
      push: null,
      more: [],
    });
  });
});

describe("isGitActionBlocked", () => {
  it("blocks a missing, disabled or unavailable action and allows the rest", () => {
    expect(isGitActionBlocked(null)).toBe(true);
    expect(isGitActionBlocked(action("commit", { disabled: true }))).toBe(true);
    expect(isGitActionBlocked(action("push", { unavailableMessage: "Nothing to push" }))).toBe(
      true,
    );
    expect(isGitActionBlocked(action("push"))).toBe(false);
  });
});
