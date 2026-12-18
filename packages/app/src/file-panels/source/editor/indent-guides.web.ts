import { getIndentUnit } from "@codemirror/language";
import { RangeSetBuilder, countColumn, type EditorState, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const BLANK = /^\s*$/;

function indentColumns(text: string, tabSize: number): number {
  const indentEnd = text.search(/\S/);
  return countColumn(text, tabSize, indentEnd === -1 ? text.length : indentEnd);
}

function nearestCodeIndent(doc: Text, from: number, step: 1 | -1, tabSize: number): number {
  for (let number = from; number >= 1 && number <= doc.lines; number += step) {
    const text = doc.line(number).text;
    if (!BLANK.test(text)) return indentColumns(text, tabSize);
  }
  return 0;
}

/** Columns of indentation a line's guides span. A blank line carries the guides of the block around it. */
export function guideColumns(doc: Text, lineNumber: number, tabSize: number): number {
  const text = doc.line(lineNumber).text;
  if (!BLANK.test(text)) return indentColumns(text, tabSize);
  return Math.min(
    nearestCodeIndent(doc, lineNumber - 1, -1, tabSize),
    nearestCodeIndent(doc, lineNumber + 1, 1, tabSize),
  );
}

function buildGuides(view: EditorView): DecorationSet {
  const state: EditorState = view.state;
  const unit = getIndentUnit(state);
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      const levels = Math.floor(guideColumns(state.doc, line.number, state.tabSize) / unit);
      if (levels > 0) {
        builder.add(
          line.from,
          line.from,
          Decoration.line({
            class: "cm-indentGuides",
            attributes: { style: `--cm-guide-unit:${unit}ch;--cm-guide-width:${levels * unit}ch` },
          }),
        );
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const guidePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildGuides(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildGuides(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export function indentGuides(color: string) {
  return [
    guidePlugin,
    EditorView.theme({
      ".cm-indentGuides": {
        backgroundImage: `repeating-linear-gradient(to right, ${color} 0 1px, transparent 1px var(--cm-guide-unit))`,
        backgroundSize: "var(--cm-guide-width) 100%",
        backgroundRepeat: "no-repeat",
        backgroundOrigin: "content-box",
      },
    }),
  ];
}
