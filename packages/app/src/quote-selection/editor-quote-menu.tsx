import { useCallback, useMemo, type ReactNode, type RefObject } from "react";
import type { EditorView } from "@codemirror/view";
import { createQuote } from "@/attachments/quote";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { QuoteSelectionMenu, type SelectionEditing } from "./selection-menu";
import { useAddCodeQuote } from "./use-add-quote";

const FILL = { flex: 1, minHeight: 0, minWidth: 0 } as const;

/**
 * The range the page's selection covers in the editor, or null when the selection is elsewhere or
 * empty. It is read from the page and not from the editor's state: the state keeps its selection
 * after the editor loses focus, and lags a right-click that selects a word.
 */
function selectedRange(view: EditorView): { from: number; to: number } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) {
    return null;
  }
  const { contentDOM } = view;
  if (!contentDOM.contains(selection.anchorNode) || !contentDOM.contains(selection.focusNode)) {
    return null;
  }
  const anchor = view.posAtDOM(selection.anchorNode, selection.anchorOffset);
  const focus = view.posAtDOM(selection.focusNode, selection.focusOffset);
  return anchor === focus ? null : { from: Math.min(anchor, focus), to: Math.max(anchor, focus) };
}

function replaceSelection(view: EditorView, text: string) {
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    userEvent: text ? "input.paste" : "delete.cut",
    scrollIntoView: true,
  });
  view.focus();
}

/**
 * Adds the selection of a source view to the chat. An editable view also gets Cut and Paste, which
 * the browser's menu would have offered.
 */
export function EditorQuoteMenu({
  editor,
  path,
  editable,
  children,
}: {
  editor: RefObject<EditorView | null>;
  path: string;
  editable: boolean;
  children: ReactNode;
}) {
  const addCodeQuote = useAddCodeQuote();
  const read = useCallback(() => {
    const view = editor.current;
    const range = view ? selectedRange(view) : null;
    if (!view || !range) return null;
    const { doc } = view.state;
    const text = view.state.sliceDoc(range.from, range.to);
    // A selection that runs to the start of the next line does not cover that line.
    const lastPosition = doc.lineAt(range.to).from === range.to ? range.to - 1 : range.to;
    const quote = createQuote({
      source: "code",
      path,
      text,
      startLine: doc.lineAt(range.from).number,
      endLine: doc.lineAt(lastPosition).number,
    });
    const end = view.coordsAtPos(range.to, -1);
    if (!quote || !end) return null;
    return {
      quote,
      text,
      rect: { left: end.left, right: end.right, top: end.top, bottom: end.bottom },
    };
  }, [editor, path]);
  const clearSelection = useCallback(() => {
    const view = editor.current;
    if (view) view.dispatch({ selection: { anchor: view.state.selection.main.to } });
  }, [editor]);
  const editing = useMemo<SelectionEditing | undefined>(() => {
    if (!editable) return undefined;
    return {
      cut: () => {
        const view = editor.current;
        if (!view || view.state.selection.main.empty) return;
        const { from, to } = view.state.selection.main;
        void copyToClipboard(view.state.sliceDoc(from, to));
        replaceSelection(view, "");
      },
      paste: async () => {
        const text = await navigator.clipboard.readText().catch(() => "");
        if (editor.current && text) replaceSelection(editor.current, text);
      },
    };
  }, [editable, editor]);

  return (
    <QuoteSelectionMenu
      read={read}
      addQuote={addCodeQuote}
      clearSelection={clearSelection}
      editing={editing}
      style={FILL}
      testID="editor-selection"
    >
      {children}
    </QuoteSelectionMenu>
  );
}
