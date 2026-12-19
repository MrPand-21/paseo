import { create } from "zustand";
import { normalizeWorkspacePath } from "@/utils/workspace-identity";

interface CommitMessageTarget {
  serverId: string;
  cwd: string;
}

interface CommitMessageDraftState {
  drafts: Record<string, string>;
}

function draftKey({ serverId, cwd }: CommitMessageTarget): string {
  return `${serverId}::${normalizeWorkspacePath(cwd) ?? cwd}`;
}

/**
 * The commit message typed in the Changes pane, per workspace. The Commit action reads it when it
 * runs, so every way of committing (the pane's button, the Command Center, the compact menu) sends
 * the same message. It lives outside the pane so it survives the pane unmounting.
 */
export const useCommitMessageDraftStore = create<CommitMessageDraftState>()(() => ({
  drafts: {},
}));

export function selectCommitMessageDraft(
  target: CommitMessageTarget,
): (state: CommitMessageDraftState) => string {
  const key = draftKey(target);
  return (state) => state.drafts[key] ?? "";
}

export function setCommitMessageDraft(target: CommitMessageTarget, text: string): void {
  const key = draftKey(target);
  useCommitMessageDraftStore.setState((state) => {
    if ((state.drafts[key] ?? "") === text) return state;
    const drafts = { ...state.drafts };
    if (text) {
      drafts[key] = text;
    } else {
      delete drafts[key];
    }
    return { drafts };
  });
}

/**
 * The message for a commit that is about to run. `message` is undefined for an empty draft, which
 * leaves the message to the daemon. `clear` drops the draft once the commit lands, unless it was
 * edited in the meantime.
 */
export function takeCommitMessageDraft(target: CommitMessageTarget): {
  message: string | undefined;
  clear: () => void;
} {
  const select = selectCommitMessageDraft(target);
  const taken = select(useCommitMessageDraftStore.getState());
  return {
    message: taken.trim() || undefined,
    clear: () => {
      if (select(useCommitMessageDraftStore.getState()) === taken) {
        setCommitMessageDraft(target, "");
      }
    },
  };
}
