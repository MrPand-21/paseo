import React from "react";
import { cleanup, render } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CoreRegistriesProvider } from "@/core-actions/testing";
import { findShortcutPlatform } from "@/pane-find";
import { createPaneFocusContextValue, PaneFocusProvider } from "@/panels/pane-context";
import { i18n } from "@/i18n/i18next";
import { FileHandle } from "../../file/handle";
import { InMemoryFileSession } from "../../file/testing";
import { FileEditorModel } from "../editor/model";
import type { EditorVisualTheme } from "../editor/extensions.web";
import { FileEditorView } from "../editor/view.web";
import { FileSourceView } from "../readonly/view.web";

const SCREENSHOT_DIR = (import.meta as { env?: Record<string, string | undefined> }).env
  ?.VITE_FIND_LINE_SCREENSHOT_DIR;

const LINES = 340;
const CONTENT = Array.from({ length: LINES }, (_, index) => `line ${index + 1}`).join("\n");

const THEME: EditorVisualTheme = {
  colorScheme: "light",
  background: "#ffffff",
  foreground: "#111111",
  cursor: "#111111",
  foregroundMuted: "#666666",
  border: "#dddddd",
  selection: "#cfe3ff",
  monoFont: "monospace",
  codeFontSize: 13,
  syntax: {} as EditorVisualTheme["syntax"],
};

const PANE_FOCUS = createPaneFocusContextValue({ isWorkspaceFocused: true, isPaneFocused: true });
const FRAME = { display: "flex", width: 640, height: 400 } as const;
const LOCATION = { path: "source.txt" };
const NOOP = () => {};

async function editorModel(): Promise<FileEditorModel> {
  const session = new InMemoryFileSession();
  session.put("source.txt", CONTENT);
  const handle = new FileHandle(session, { cwd: "/repo", path: "source.txt" }, "/repo/source.txt");
  handle.setObserving(true);
  const model = new FileEditorModel({ file: handle.file });
  model.open();
  await expect.poll(() => model.getSnapshot().status).toBe("clean");
  return model;
}

type ViewKind = "editable" | "read-only";

async function mountView(kind: ViewKind) {
  const view =
    kind === "editable" ? (
      <FileEditorView
        model={await editorModel()}
        filename="source.txt"
        location={LOCATION}
        navigationRevision={0}
        vimEnabled={false}
        theme={THEME}
        onCursorChange={NOOP}
        onVimModeChange={NOOP}
        onReady={NOOP}
      />
    ) : (
      <FileSourceView
        content={CONTENT}
        filename="source.txt"
        location={LOCATION}
        navigationRevision={0}
        presentation="plain"
        theme={THEME}
      />
    );
  render(
    <CoreRegistriesProvider>
      <I18nextProvider i18n={i18n}>
        <PaneFocusProvider value={PANE_FOCUS}>
          <div style={FRAME}>{view}</div>
        </PaneFocusProvider>
      </I18nextProvider>
    </CoreRegistriesProvider>,
  );
  await expect.element(page.getByTestId("file-source-editor")).toBeVisible();
}

function editor(): EditorView {
  const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!);
  if (!view) throw new Error("No editor mounted");
  return view;
}

function cursor() {
  const view = editor();
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from + 1 };
}

function openFind() {
  const mac = findShortcutPlatform().isMac;
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "f", metaKey: mac, ctrlKey: !mac, bubbles: true }),
  );
}

const findInput = () => page.getByRole("textbox", { name: "Find in pane" });
const status = () => page.getByRole("status", { name: "Find matches" });

/** How far the line's centre sits from the editor's visible centre, in line heights. */
function centerOffset(lineNumber: number): number {
  const view = editor();
  const scroller = view.scrollDOM.getBoundingClientRect();
  const row = [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].find(
    (element) => element.textContent === `line ${lineNumber}`,
  );
  if (!row) return Number.POSITIVE_INFINITY;
  const box = row.getBoundingClientRect();
  const find = document.querySelector<HTMLElement>('[aria-label="Find"]')?.getBoundingClientRect();
  const visibleTop = find ? find.bottom : scroller.top;
  const visibleCenter = (visibleTop + scroller.bottom) / 2;
  return Math.abs(box.top + box.height / 2 - visibleCenter) / box.height;
}

beforeEach(() => {
  document.body.style.margin = "0";
});
afterEach(cleanup);

describe.each<ViewKind>(["editable", "read-only"])("go to line in the %s file view", (kind) => {
  beforeEach(async () => {
    await mountView(kind);
    openFind();
    await expect.element(findInput()).toBeVisible();
  });

  it("jumps live to the typed line, centers it, flashes it and shows the hint", async () => {
    await findInput().fill(":12");
    await expect.element(status()).toHaveTextContent("Go to line 12 of 340");
    expect(cursor()).toEqual({ line: 12, column: 1 });
    await expect
      .poll(() => document.querySelector(".paseo-line-flash")?.textContent)
      .toBe("line 12");
    if (SCREENSHOT_DIR) await page.screenshot({ path: `${SCREENSHOT_DIR}/${kind}-line-12.png` });

    await findInput().fill(":200");
    await expect.element(status()).toHaveTextContent("Go to line 200 of 340");
    expect(cursor()).toEqual({ line: 200, column: 1 });
    await expect.poll(() => centerOffset(200)).toBeLessThan(1.5);
    if (SCREENSHOT_DIR) await page.screenshot({ path: `${SCREENSHOT_DIR}/${kind}-line-200.png` });
  });

  it("fades the highlight out", async () => {
    await findInput().fill(":30");
    await expect.poll(() => document.querySelector(".paseo-line-flash")).not.toBeNull();
    await expect
      .poll(() => document.querySelector(".paseo-line-flash"), { timeout: 3000 })
      .toBeNull();
  });

  it("places the cursor at the column of :line:column", async () => {
    await findInput().fill(":12:5");
    expect(cursor()).toEqual({ line: 12, column: 5 });
    await findInput().fill(":12:99");
    expect(cursor()).toEqual({ line: 12, column: "line 12".length + 1 });
  });

  it("clamps past the end and shows the valid range", async () => {
    await findInput().fill(":999");
    await expect.element(status()).toHaveTextContent("Out of range (1–340)");
    expect(cursor().line).toBe(340);
    await findInput().fill(":0");
    await expect.element(status()).toHaveTextContent("Out of range (1–340)");
    expect(cursor().line).toBe(1);
    if (SCREENSHOT_DIR)
      await page.screenshot({ path: `${SCREENSHOT_DIR}/${kind}-out-of-range.png` });
  });

  it("confirms with Enter: cursor stays, bar closes, editor takes focus", async () => {
    await findInput().fill(":50");
    await userEvent.keyboard("{Enter}");
    await expect.element(findInput()).not.toBeInTheDocument();
    expect(cursor()).toEqual({ line: 50, column: 1 });
    expect(editor().hasFocus).toBe(true);
    expect(document.querySelector(".paseo-line-flash")?.textContent).toBe("line 50");
  });

  it("leaves the view where it jumped on Escape", async () => {
    await findInput().fill(":77");
    await userEvent.keyboard("{Escape}");
    await expect.element(findInput()).not.toBeInTheDocument();
    expect(cursor().line).toBe(77);
    expect(centerOffset(77)).toBeLessThan(1.5);
  });

  it("leaves normal search alone for every other query", async () => {
    await findInput().fill("line 340");
    await expect.element(status()).toHaveTextContent("1 of 1");
    await findInput().fill("line 30");
    await expect.element(status()).toHaveTextContent("1 of 11");
    await userEvent.keyboard("{Enter}");
    await expect.element(status()).toHaveTextContent("2 of 11");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await expect.element(status()).toHaveTextContent("1 of 11");
    await findInput().fill(":x");
    await expect.element(status()).toHaveTextContent("No matches");
  });

  it("drops line mode when the query stops being a line", async () => {
    await findInput().fill(":12");
    await findInput().fill("line 5");
    await expect.element(status()).toHaveTextContent(/of 11$/);
    await expect.element(findInput()).toHaveValue("line 5");
  });
});
