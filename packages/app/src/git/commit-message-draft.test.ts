import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient as appQueryClient } from "@/data/query-client";
import {
  __resetCheckoutGitActionsStoreForTests,
  useCheckoutGitActionsStore,
} from "@/git/actions-store";
import {
  selectCommitMessageDraft,
  setCommitMessageDraft,
  takeCommitMessageDraft,
  useCommitMessageDraftStore,
} from "@/git/commit-message-draft";
import { useSessionStore } from "@/stores/session-store";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));

const serverId = "server-1";
const cwd = "/tmp/repo";
const target = { serverId, cwd };

function draft(of = target): string {
  return selectCommitMessageDraft(of)(useCommitMessageDraftStore.getState());
}

function connectClient(checkoutCommit: (...args: unknown[]) => Promise<unknown>) {
  const commit = vi.fn(checkoutCommit);
  useSessionStore.setState((state) => ({
    ...state,
    sessions: {
      ...state.sessions,
      [serverId]: {
        client: { checkoutCommit: commit },
      } as unknown as (typeof state.sessions)[string],
    },
  }));
  return commit;
}

function reset() {
  __resetCheckoutGitActionsStoreForTests();
  appQueryClient.clear();
  useCommitMessageDraftStore.setState({ drafts: {} });
  useSessionStore.setState((state) => ({ ...state, sessions: {} }));
}

describe("commit message draft", () => {
  beforeEach(reset);
  afterEach(reset);

  it("keeps one draft per workspace", () => {
    setCommitMessageDraft(target, "Fix the total");
    setCommitMessageDraft({ serverId, cwd: "/tmp/other" }, "Other work");

    expect(draft()).toBe("Fix the total");
    expect(draft({ serverId, cwd: "/tmp/other" })).toBe("Other work");
    expect(draft({ serverId: "server-2", cwd })).toBe("");
  });

  it("takes a trimmed message, and none for a blank draft", () => {
    setCommitMessageDraft(target, "  Fix the total\n");
    expect(takeCommitMessageDraft(target).message).toBe("Fix the total");

    setCommitMessageDraft(target, "  \n ");
    expect(takeCommitMessageDraft(target).message).toBeUndefined();
  });

  it("does not clear a draft that was edited after it was taken", () => {
    setCommitMessageDraft(target, "Fix the total");
    const taken = takeCommitMessageDraft(target);
    setCommitMessageDraft(target, "Fix the total and the tax");

    taken.clear();

    expect(draft()).toBe("Fix the total and the tax");
  });
});

describe("Commit action with a draft", () => {
  beforeEach(reset);
  afterEach(reset);

  it("commits all changes with the typed message and clears it", async () => {
    const checkoutCommit = connectClient(async () => ({ error: null }));
    setCommitMessageDraft(target, "Fix the total");

    await useCheckoutGitActionsStore.getState().commit(target);

    expect(checkoutCommit).toHaveBeenCalledWith(cwd, { addAll: true, message: "Fix the total" });
    expect(draft()).toBe("");
  });

  it("sends no message for an empty draft, which leaves the message to the daemon", async () => {
    const checkoutCommit = connectClient(async () => ({ error: null }));

    await useCheckoutGitActionsStore.getState().commit(target);

    expect(checkoutCommit).toHaveBeenCalledWith(cwd, { addAll: true, message: undefined });
  });

  it("keeps the typed message when the commit fails", async () => {
    connectClient(async () => ({ error: { message: "nothing to commit" } }));
    setCommitMessageDraft(target, "Fix the total");

    await expect(useCheckoutGitActionsStore.getState().commit(target)).rejects.toThrow(
      "nothing to commit",
    );

    expect(draft()).toBe("Fix the total");
  });
});
