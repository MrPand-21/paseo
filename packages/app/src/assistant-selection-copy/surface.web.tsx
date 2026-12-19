import {
  useCallback,
  useRef,
  type ClipboardEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { type StyleProp, type ViewStyle } from "react-native";
import { createQuote } from "@/attachments/quote";
import { QuoteSelectionMenu } from "@/quote-selection/selection-menu";
import { useAddReplyQuote } from "@/quote-selection/use-add-quote";
import { lastLineRect } from "@/quote-selection/use-selection-button";
import { createAssistantSelectionClipboardContent } from "./content.web";

interface AssistantSelectionCopySurfaceProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** The chat a quote of this surface's replies is added to. */
  quoteTarget?: { serverId: string; agentId: string };
}

const DISPLAY_CONTENTS: CSSProperties = { display: "contents" };

function clearPageSelection() {
  window.getSelection()?.removeAllRanges();
}

export function AssistantSelectionCopySurface({
  children,
  style,
  quoteTarget,
}: AssistantSelectionCopySurfaceProps) {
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
    if (!root || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return null;
    const content = createAssistantSelectionClipboardContent(selection);
    const quote = content ? createQuote({ source: "reply", text: content.plainText }) : null;
    const rect = lastLineRect(range);
    return content && quote && rect ? { quote, text: content.plainText, rect } : null;
  }, []);

  return (
    <div ref={rootRef} onCopy={handleCopy} style={DISPLAY_CONTENTS}>
      <QuoteSelectionMenu
        read={readSelection}
        addQuote={addReplyQuote}
        clearSelection={clearPageSelection}
        style={style}
        testID="assistant-selection"
      >
        {children}
      </QuoteSelectionMenu>
    </div>
  );
}
