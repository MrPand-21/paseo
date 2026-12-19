import { describe, expect, it } from "vitest";
import {
  readSmartCommitInput,
  resolveSmartCommitState,
  type SmartCommitInput,
} from "./smart-commit-state";

const CLEAN: SmartCommitInput = { hasUncommittedChanges: false, ahead: 0, behind: 0 };

describe("resolveSmartCommitState", () => {
  it("commits first, whatever the branch has ahead or behind", () => {
    expect(resolveSmartCommitState({ hasUncommittedChanges: true, ahead: 2, behind: 3 })).toEqual({
      kind: "commit",
    });
  });

  it("pushes when only commits are ahead", () => {
    expect(resolveSmartCommitState({ ...CLEAN, ahead: 2 })).toEqual({ kind: "push", ahead: 2 });
  });

  it("syncs when ahead and behind", () => {
    expect(resolveSmartCommitState({ ...CLEAN, ahead: 2, behind: 1 })).toEqual({
      kind: "sync",
      ahead: 2,
      behind: 1,
    });
  });

  it("pulls when only behind", () => {
    expect(resolveSmartCommitState({ ...CLEAN, behind: 4 })).toEqual({ kind: "pull", behind: 4 });
  });

  it("is up to date with nothing to do", () => {
    expect(resolveSmartCommitState(CLEAN)).toEqual({ kind: "up-to-date" });
  });
});

describe("readSmartCommitInput", () => {
  const status = {
    isDirty: false,
    aheadBehind: { ahead: 5, behind: 0 },
    aheadOfOrigin: 2,
    behindOfOrigin: 1,
    upstreamState: "tracked",
    isPaseoOwnedWorktree: false,
  } as const;

  it("counts against the upstream when the branch tracks one", () => {
    expect(readSmartCommitInput(status)).toEqual({
      hasUncommittedChanges: false,
      ahead: 2,
      behind: 1,
    });
  });

  it("counts a first push against the base branch", () => {
    expect(
      readSmartCommitInput({
        ...status,
        upstreamState: "none",
        aheadOfOrigin: null,
        behindOfOrigin: null,
      }),
    ).toEqual({ hasUncommittedChanges: false, ahead: 5, behind: 0 });
  });

  it("counts nothing for a deleted upstream, except in a Paseo worktree", () => {
    const gone = {
      ...status,
      upstreamState: "gone" as const,
      aheadOfOrigin: null,
      behindOfOrigin: null,
    };
    expect(readSmartCommitInput(gone).ahead).toBe(0);
    expect(readSmartCommitInput({ ...gone, isPaseoOwnedWorktree: true }).ahead).toBe(5);
  });

  it("reports uncommitted changes", () => {
    expect(readSmartCommitInput({ ...status, isDirty: true }).hasUncommittedChanges).toBe(true);
  });
});
