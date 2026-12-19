import { useCallback, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { EditorView } from "@codemirror/view";
import { createQuote } from "@/attachments/quote";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useOptionalToast } from "@/contexts/toast-api-context";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { AddToChatButton } from "./add-to-chat-button";
import { useAddCodeQuote } from "./use-add-quote";
import { useSelectionOffer } from "./use-selection-button";

const FILL = { flex: 1, minHeight: 0, minWidth: 0 } as const;

/**
 * Adds the editor's selection to the chat, from a button beside it or from the right-click menu.
 * The menu opens only over a selection; with none, the browser's own menu stays.
 */
export function EditorQuoteMenu({
  editor,
  path,
  children,
}: {
  editor: RefObject<EditorView | null>;
  path: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const toast = useOptionalToast();
  const addCodeQuote = useAddCodeQuote();
  const readSelection = useCallback(() => {
    const view = editor.current;
    if (!addCodeQuote || !view) return null;
    const { from, to } = view.state.selection.main;
    if (from === to) return null;
    const { doc } = view.state;
    const text = view.state.sliceDoc(from, to);
    // A selection that runs to the start of the next line does not cover that line.
    const lastPosition = doc.lineAt(to).from === to ? to - 1 : to;
    const quote = createQuote({
      source: "code",
      path,
      text,
      startLine: doc.lineAt(from).number,
      endLine: doc.lineAt(lastPosition).number,
    });
    const caret = view.coordsAtPos(to);
    if (!quote || !caret) return null;
    return {
      quote,
      text,
      rect: { left: caret.left, right: caret.right, top: caret.top, bottom: caret.bottom },
    };
  }, [addCodeQuote, editor, path]);
  const { offer, dismiss } = useSelectionOffer(readSelection);

  const addToChat = useCallback(() => {
    if (!offer) return;
    addCodeQuote?.(offer.quote);
    dismiss();
  }, [addCodeQuote, dismiss, offer]);
  const copySelection = useCallback(() => {
    if (!offer) return;
    void copyToClipboard(offer.text).then(() => toast?.copied());
  }, [offer, toast]);

  return (
    <ContextMenu>
      <ContextMenuTrigger contextOnly enabled={offer !== null} enabledOnMobile={false} style={FILL}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent align="start" minWidth={180} testID="editor-selection-context-menu">
        <ContextMenuItem onSelect={addToChat} testID="editor-selection-add-to-chat">
          {t("quote.addToChat")}
        </ContextMenuItem>
        <ContextMenuItem onSelect={copySelection}>{t("common.actions.copy")}</ContextMenuItem>
      </ContextMenuContent>
      {offer ? <AddToChatButton rect={offer.rect} onPress={addToChat} /> : null}
    </ContextMenu>
  );
}
