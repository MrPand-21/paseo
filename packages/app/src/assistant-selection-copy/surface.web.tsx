import {
  useCallback,
  useRef,
  type ClipboardEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { type StyleProp, type ViewStyle } from "react-native";
import { useTranslation } from "react-i18next";
import { createQuote } from "@/attachments/quote";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useOptionalToast } from "@/contexts/toast-api-context";
import { AddToChatButton } from "@/quote-selection/add-to-chat-button";
import { useAddReplyQuote } from "@/quote-selection/use-add-quote";
import { lastLineRect, useSelectionOffer } from "@/quote-selection/use-selection-button";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { createAssistantSelectionClipboardContent } from "./content.web";

interface AssistantSelectionCopySurfaceProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** The chat a quote of this surface's replies is added to. */
  quoteTarget?: { serverId: string; agentId: string };
}

const DISPLAY_CONTENTS: CSSProperties = { display: "contents" };

export function AssistantSelectionCopySurface({
  children,
  style,
  quoteTarget,
}: AssistantSelectionCopySurfaceProps) {
  const { t } = useTranslation();
  const toast = useOptionalToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const addReplyQuote = useAddReplyQuote(quoteTarget);
  const handleCopy = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const content = createAssistantSelectionClipboardContent(window.getSelection());
    if (!content) {
      return;
    }

    event.preventDefault();
    event.clipboardData.setData("text/plain", content.plainText);
    event.clipboardData.setData("text/html", content.html);
  }, []);

  const readSelection = useCallback(() => {
    const selection = window.getSelection();
    const root = rootRef.current;
    if (!addReplyQuote || !root || !selection || selection.rangeCount !== 1) return null;
    if (selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return null;
    const content = createAssistantSelectionClipboardContent(selection);
    const quote = content ? createQuote({ source: "reply", text: content.plainText }) : null;
    const rect = lastLineRect(range);
    return quote && rect ? { quote, rect } : null;
  }, [addReplyQuote]);
  const { offer, dismiss } = useSelectionOffer(readSelection);

  const addToChat = useCallback(() => {
    if (!offer) return;
    addReplyQuote?.(offer.quote);
    window.getSelection()?.removeAllRanges();
    dismiss();
  }, [addReplyQuote, dismiss, offer]);
  const copySelection = useCallback(() => {
    if (!offer) return;
    void copyToClipboard(offer.quote.text).then(() => toast?.copied());
  }, [offer, t, toast]);

  return (
    <div ref={rootRef} onCopy={handleCopy} style={DISPLAY_CONTENTS}>
      <ContextMenu>
        <ContextMenuTrigger
          contextOnly
          enabled={offer !== null}
          enabledOnMobile={false}
          style={style}
        >
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent align="start" minWidth={180} testID="assistant-selection-context-menu">
          <ContextMenuItem onSelect={addToChat} testID="assistant-selection-add-to-chat">
            {t("quote.addToChat")}
          </ContextMenuItem>
          <ContextMenuItem onSelect={copySelection}>{t("common.actions.copy")}</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {offer ? <AddToChatButton rect={offer.rect} onPress={addToChat} /> : null}
    </div>
  );
}
