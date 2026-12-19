import { useCallback, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { useTranslation } from "react-i18next";
import { useActionHandler } from "@/actions";
import type { Quote } from "@/attachments/types";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useOptionalToast } from "@/contexts/toast-api-context";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { AddToChatButton } from "./add-to-chat-button";
import { useSelectionOffer, type SelectionRect } from "./use-selection-button";

export const ADD_TO_CHAT_ACTION = "paseo/quote.add-to-chat";

export interface QuoteOffer {
  quote: Quote;
  /** The whole selection, which the quote may have cut. */
  text: string;
  /** The end of the selection, in viewport coordinates. */
  rect: SelectionRect;
}

/** Cut and Paste for a surface whose selection can be edited. */
export interface SelectionEditing {
  cut: () => void;
  paste: () => void;
}

/**
 * Adds a surface's selection to the chat: from a button beside it, from the right-click menu, or
 * with the shortcut. The menu opens only over a selection; with none, the browser's own menu
 * stays. With no chat to add to (`addQuote` null) the surface is left as it is.
 */
export function QuoteSelectionMenu({
  read,
  addQuote,
  clearSelection,
  editing,
  style,
  testID,
  children,
}: {
  read: () => QuoteOffer | null;
  addQuote: ((quote: Quote) => void) | null;
  clearSelection: () => void;
  editing?: SelectionEditing;
  style?: StyleProp<ViewStyle>;
  testID: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const toast = useOptionalToast();
  const readOffer = useCallback(() => (addQuote ? read() : null), [addQuote, read]);
  const { offer, menuOffer, dismiss } = useSelectionOffer(readOffer);

  const add = useCallback(
    (target: QuoteOffer | null) => {
      if (!target || !addQuote) return false;
      addQuote(target.quote);
      clearSelection();
      dismiss();
      return true;
    },
    [addQuote, clearSelection, dismiss],
  );
  const addOffered = useCallback(() => void add(offer), [add, offer]);
  const addFromMenu = useCallback(() => void add(menuOffer), [add, menuOffer]);
  const copyFromMenu = useCallback(() => {
    if (!menuOffer) return;
    void copyToClipboard(menuOffer.text).then(() => toast?.copied());
  }, [menuOffer, toast]);
  useActionHandler(ADD_TO_CHAT_ACTION, () => (add(readOffer()) ? undefined : { handled: false }), {
    enabled: () => readOffer() !== null,
  });

  return (
    <ContextMenu>
      <ContextMenuTrigger
        contextOnly
        enabled={menuOffer !== null}
        enabledOnMobile={false}
        style={style}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent align="start" minWidth={180} testID={`${testID}-context-menu`}>
        <ContextMenuItem onSelect={addFromMenu} testID={`${testID}-add-to-chat`}>
          {t("quote.addToChat")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        {editing ? (
          <ContextMenuItem onSelect={editing.cut} testID={`${testID}-cut`}>
            {t("common.actions.cut")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem onSelect={copyFromMenu} testID={`${testID}-copy`}>
          {t("common.actions.copy")}
        </ContextMenuItem>
        {editing ? (
          <ContextMenuItem onSelect={editing.paste} testID={`${testID}-paste`}>
            {t("common.actions.paste")}
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
      {offer ? <AddToChatButton rect={offer.rect} onPress={addOffered} /> : null}
    </ContextMenu>
  );
}
