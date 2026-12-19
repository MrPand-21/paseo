import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Quote } from "@/attachments/types";
import { QUOTE_MAX_CHARS } from "@/attachments/quote";
import { resolveFocusedChatTarget } from "@/composer/focused-chat-target";
import { useOptionalToast } from "@/contexts/toast-api-context";
import { buildDraftStoreKey } from "@/stores/draft-keys";
import { useDraftStore } from "@/stores/draft-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { revealWorkspaceTab } from "@/workspace-tabs/navigation";
import { useOptionalWorkspaceRef } from "@/workspace/context";

function useNotifyCut() {
  const { t } = useTranslation();
  const toast = useOptionalToast();
  return useCallback(
    (quote: Quote) => {
      if (quote.omittedChars) {
        toast?.show(t("quote.cut", { characters: QUOTE_MAX_CHARS.toLocaleString() }));
      }
    },
    [t, toast],
  );
}

/** Adds a quote of a reply to the chat the reply is in. Null where there is no such chat. */
export function useAddReplyQuote(
  target: { serverId: string; agentId: string } | undefined,
): ((quote: Quote) => void) | null {
  const notifyCut = useNotifyCut();
  const serverId = target?.serverId;
  const agentId = target?.agentId;
  return useMemo(() => {
    if (!serverId || !agentId) return null;
    const draftKey = buildDraftStoreKey({ serverId, agentId });
    return (quote: Quote) => {
      void useDraftStore.getState().attachQuote({ draftKey, quote });
      notifyCut(quote);
    };
  }, [agentId, notifyCut, serverId]);
}

/**
 * Adds a quote of code to the chat the user is looking at in this workspace, as adding a file
 * does. Null when the workspace shows no chat.
 */
export function useAddCodeQuote(): ((quote: Quote) => void) | null {
  const notifyCut = useNotifyCut();
  const workspace = useOptionalWorkspaceRef();
  const layout = useWorkspaceLayoutStore((state) =>
    workspace ? state.layoutByWorkspace[workspace.key] : undefined,
  );
  const focusedChat = useMemo(
    () => (workspace ? resolveFocusedChatTarget({ serverId: workspace.serverId, layout }) : null),
    [layout, workspace],
  );
  return useMemo(() => {
    if (!workspace || !focusedChat) return null;
    return (quote: Quote) => {
      void useDraftStore
        .getState()
        .attachQuote({ draftKey: focusedChat.draftKey, quote })
        .then(() => revealWorkspaceTab(workspace.key, focusedChat.tabId));
      notifyCut(quote);
    };
  }, [focusedChat, notifyCut, workspace]);
}
