import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { ensureExplorerSidebar } from "../support/helpers/workspace-tabs";

const LAYOUT_STORAGE_KEY = "workspace-layout-state";

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-explorer-search-",
    repo: {
      files: [
        { path: "src/total.ts", content: "export const Total = 1;\nexport const total = 2;\n" },
        { path: "docs/guide.md", content: "# Guide\nTotal matters\n" },
        { path: "notes.ts", content: "const note = 1;\n" },
        { path: "README.md", content: "# Readme\n" },
      ],
    },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

function explorerOf(page: Page): Locator {
  return page.getByTestId("workspace-explorer-sidebar").filter({ visible: true });
}

function searchInput(page: Page): Locator {
  return explorerOf(page).getByTestId("explorer-search-input");
}

function summary(page: Page): Locator {
  return explorerOf(page).getByTestId("explorer-search-summary");
}

function match(page: Page, location: string): Locator {
  return explorerOf(page).getByTestId(`explorer-search-match-${location}`);
}

function fileTab(page: Page, filePath: string): Locator {
  return page.getByTestId(`workspace-tab-file_${filePath}`).filter({ visible: true });
}

function sourceEditor(page: Page): Locator {
  return page.getByTestId("file-source-editor").filter({ visible: true });
}

async function openWorkspace(page: Page): Promise<Locator> {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  return ensureExplorerSidebar(page);
}

async function openSearch(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+Shift+F");
  await expect(searchInput(page)).toBeFocused();
}

async function openMatch(page: Page, query: string, location: string): Promise<void> {
  await searchInput(page).fill(query);
  await match(page, location).click();
  await expect(fileTab(page, location.slice(0, location.lastIndexOf(":"))).first()).toBeVisible();
}

async function openAgentDraftTab(page: Page): Promise<void> {
  await page.getByTestId("workspace-pane-main").getByTestId("workspace-new-tab-button").click();
  await page
    .getByTestId("workspace-new-tab-menu")
    .filter({ visible: true })
    .getByRole("menuitem", { name: /^Agent/ })
    .click();
  await expect(
    page.getByTestId("workspace-pane-main").locator('[data-testid^="workspace-tab-draft_"]'),
  ).toHaveAttribute("aria-selected", "true");
}

interface StoredPane {
  id: string;
  tabs: { tabId: string }[];
  tabIds: string[];
  focusedTabId: string | null;
}

type StoredNode =
  | { kind: "pane"; pane: StoredPane }
  | { kind: "group"; group: { children: StoredNode[] } };

interface StoredLayoutState {
  version: number;
  state: { layoutByWorkspace: Record<string, { root: StoredNode }> };
}

function panesOf(node: StoredNode): StoredPane[] {
  return node.kind === "pane" ? [node.pane] : node.group.children.flatMap(panesOf);
}

async function readStoredLayout(page: Page): Promise<StoredLayoutState> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), LAYOUT_STORAGE_KEY);
  if (raw === null) throw new Error("Workspace layout was not persisted");
  return JSON.parse(raw) as StoredLayoutState;
}

function explorerPanes(stored: StoredLayoutState): StoredPane[] {
  return Object.values(stored.state.layoutByWorkspace)
    .flatMap((layout) => panesOf(layout.root))
    .filter((pane) => pane.tabIds.includes("files"));
}

/** What a build before the Search tab saved: no Search tab, version 2, Changes showing. */
function toVersionTwoLayout(stored: StoredLayoutState): StoredLayoutState {
  const copy = structuredClone(stored);
  for (const pane of explorerPanes(copy)) {
    pane.tabs = pane.tabs.filter((tab) => tab.tabId !== "search");
    pane.tabIds = pane.tabIds.filter((tabId) => tabId !== "search");
    pane.focusedTabId = "changes_tree";
  }
  copy.version = 2;
  return copy;
}

test("Files shows first, Search finds text across the repository and opens the hit", async ({
  page,
}) => {
  const explorer = await openWorkspace(page);

  await test.step("Files shows first and Search sits left of Files and Changes", async () => {
    const search = explorer.getByTestId("workspace-tab-search");
    const files = explorer.getByTestId("workspace-tab-files");
    const changes = explorer.getByTestId("workspace-tab-changes_tree");
    await expect(files).toHaveAttribute("aria-selected", "true");
    await expect(explorer.getByTestId("file-explorer-tree-scroll")).toBeVisible();
    const [searchBox, filesBox, changesBox] = await Promise.all([
      search.boundingBox(),
      files.boundingBox(),
      changes.boundingBox(),
    ]);
    expect(searchBox?.x).toBeLessThan(filesBox?.x ?? 0);
    expect(filesBox?.x).toBeLessThan(changesBox?.x ?? 0);
  });

  await test.step("Cmd+Shift+F opens Search with the input focused", async () => {
    await page.keyboard.press("ControlOrMeta+Shift+F");
    await expect(explorer.getByTestId("workspace-tab-search")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(searchInput(page)).toBeFocused();
  });

  await test.step("Cmd+Shift+F returns focus to the input of an open Search tab", async () => {
    await explorer.getByTestId("explorer-search-toggle-word").focus();
    await expect(searchInput(page)).not.toBeFocused();
    await page.keyboard.press("ControlOrMeta+Shift+F");
    await expect(searchInput(page)).toBeFocused();
  });

  await test.step("A plain query lists matches by file with a count", async () => {
    await searchInput(page).fill("total");
    await expect(summary(page)).toContainText("3 matches in 2 files");
    await expect(explorer.getByTestId("explorer-search-file-row")).toHaveCount(2);
    await expect(match(page, "src/total.ts:1")).toBeVisible();
    await expect(match(page, "src/total.ts:2")).toBeVisible();
    await expect(match(page, "docs/guide.md:2")).toBeVisible();
  });

  await test.step("Whole word drops partial hits", async () => {
    await searchInput(page).fill("tot");
    await expect(summary(page)).toContainText("3 matches in 2 files");
    await explorer.getByTestId("explorer-search-toggle-word").click();
    await expect(explorer.getByTestId("explorer-search-message")).toContainText("No results");
    await expect(summary(page)).toHaveCount(0);
    await explorer.getByTestId("explorer-search-toggle-word").click();
  });

  await test.step("A newer query replaces the one still on its way", async () => {
    await searchInput(page).fill("Guide");
    await searchInput(page).fill("Readme");
    await expect(match(page, "README.md:1")).toBeVisible();
    await expect(summary(page)).toContainText("1 match in 1 file");
    await expect(match(page, "docs/guide.md:1")).toHaveCount(0);
  });

  await test.step("Regex and Match case narrow the results", async () => {
    const regex = explorer.getByTestId("explorer-search-toggle-regex");
    const matchCase = explorer.getByTestId("explorer-search-toggle-case");
    await expect(regex).toHaveAttribute("aria-pressed", "false");
    await regex.click();
    await expect(regex).toHaveAttribute("aria-pressed", "true");
    await searchInput(page).fill("^export const T");
    await expect(summary(page)).toContainText("2 matches in 1 file");
    await matchCase.click();
    await expect(matchCase).toHaveAttribute("aria-pressed", "true");
    await expect(summary(page)).toContainText("1 match in 1 file");
    await expect(match(page, "src/total.ts:1")).toBeVisible();
    await expect(match(page, "src/total.ts:2")).toHaveCount(0);
  });

  await test.step("An invalid regex shows an inline message and no results", async () => {
    await searchInput(page).fill("(unclosed");
    const error = explorer.getByTestId("explorer-search-error");
    await expect(error).toContainText("Invalid regular expression");
    await expect(error).toContainText("Unterminated group");
    await expect(error).not.toContainText("(?:");
    await expect(summary(page)).toHaveCount(0);
    await expect(explorer.getByTestId("explorer-search-match-row")).toHaveCount(0);
  });

  await test.step("Clicking a match opens the file at that line", async () => {
    await explorer.getByTestId("explorer-search-toggle-case").click();
    await searchInput(page).fill("^export const t");
    await expect(summary(page)).toContainText("2 matches in 1 file");
    await match(page, "src/total.ts:2").click();
    await expect(fileTab(page, "src/total.ts").first()).toBeVisible();
    await expect(sourceEditor(page).locator(".cm-activeLine")).toContainText(
      "export const total = 2;",
    );
    await explorer.getByTestId("explorer-search-toggle-regex").click();
  });

  await test.step("Current file searches only the open file", async () => {
    await searchInput(page).fill("total");
    await expect(summary(page)).toContainText("3 matches in 2 files");
    await explorer.getByTestId("explorer-search-scope-file").click();
    await expect(summary(page)).toContainText("2 matches in 1 file");
    await expect(match(page, "docs/guide.md:2")).toHaveCount(0);
    await expect(explorer.getByTestId("explorer-search-unsaved")).toHaveCount(0);
  });

  await test.step("Current file asks for a file when none has focus", async () => {
    await openAgentDraftTab(page);
    await expect(explorer.getByTestId("explorer-search-message")).toContainText(
      "Open a file to search it",
    );
    await explorer.getByTestId("explorer-search-scope-repository").click();
    await expect(summary(page)).toContainText("3 matches in 2 files");
  });
});

test("Close all closes every file tab at once and leaves other tabs", async ({ page }) => {
  const explorer = await openWorkspace(page);
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });

  await openAgentDraftTab(page);
  await openSearch(page);
  await openMatch(page, "total", "src/total.ts:2");
  // A hit replaces a focused, unedited file tab, so focus leaves the file before the second hit.
  await page
    .getByTestId("workspace-pane-main")
    .locator('[data-testid^="workspace-tab-draft_"]')
    .click();
  await openMatch(page, "total", "docs/guide.md:2");

  await explorer.getByTestId("workspace-tab-files").click();
  const openFiles = explorer.getByTestId("file-explorer-open-files");
  await expect(openFiles).toBeVisible();
  await expect(openFiles.getByTestId("file-explorer-open-file-row")).toHaveCount(2);
  await openFiles.getByTestId("file-explorer-open-files-header").hover();
  await openFiles.getByTestId("file-explorer-open-files-close-all").click();

  await expect(openFiles).toHaveCount(0);
  await expect(page.getByTestId("workspace-tab-file_src/total.ts")).toHaveCount(0);
  await expect(page.getByTestId("workspace-tab-file_docs/guide.md")).toHaveCount(0);
  await expect(
    page.getByTestId("workspace-pane-main").locator('[data-testid^="workspace-tab-draft_"]'),
  ).toHaveCount(1);
  expect(dialogs).toEqual([]);
});

test("Close all asks once before it drops an unsaved edit, and Search says it skips the edit", async ({
  page,
}) => {
  const explorer = await openWorkspace(page);
  const notesPath = path.join(workspace.repoPath, "notes.ts");
  await writeFile(notesPath, "const note = 1;\n", "utf8");

  await openSearch(page);
  await openMatch(page, "const note", "notes.ts:1");

  await test.step("An edit that cannot be saved stays in the editor", async () => {
    await sourceEditor(page).locator(".cm-content").fill("const local = 2;\n");
    await writeFile(notesPath, "const external = 3;\n", "utf8");
    await expect(page.getByTestId("file-conflict-alert")).toBeVisible();
    await expect(page.getByTestId("workspace-tab-modified-file_notes.ts")).toBeVisible();
  });

  await test.step("Current file searches the saved file and says so", async () => {
    await searchInput(page).fill("const");
    await explorer.getByTestId("explorer-search-scope-file").click();
    await expect(explorer.getByTestId("explorer-search-unsaved")).toContainText(
      "Unsaved edits are not searched",
    );
    await expect(
      explorer
        .getByTestId("explorer-search-match-row")
        .filter({ has: page.getByTestId("explorer-search-match-notes.ts:1") }),
    ).toContainText("const external = 3;");
    await explorer.getByTestId("explorer-search-scope-repository").click();
    await expect(explorer.getByTestId("explorer-search-unsaved")).toHaveCount(0);
  });

  await test.step("A second file opens beside the edited one", async () => {
    await openMatch(page, "total", "src/total.ts:2");
    await expect(fileTab(page, "notes.ts").first()).toBeVisible();
  });

  const dialogs: string[] = [];
  let answer: "dismiss" | "accept" = "dismiss";
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void (answer === "accept" ? dialog.accept() : dialog.dismiss());
  });
  await explorer.getByTestId("workspace-tab-files").click();
  const openFiles = explorer.getByTestId("file-explorer-open-files");
  const closeAll = openFiles.getByTestId("file-explorer-open-files-close-all");

  await test.step("Cancel keeps every file open", async () => {
    await openFiles.getByTestId("file-explorer-open-files-header").hover();
    await closeAll.click();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toContain("unsaved");
    await expect(fileTab(page, "notes.ts").first()).toBeVisible();
    await expect(fileTab(page, "src/total.ts").first()).toBeVisible();
    await expect(page.getByTestId("workspace-tab-modified-file_notes.ts")).toBeVisible();
  });

  await test.step("Close asks once and closes them all", async () => {
    answer = "accept";
    await openFiles.getByTestId("file-explorer-open-files-header").hover();
    await closeAll.click();
    await expect(openFiles).toHaveCount(0);
    await expect(page.getByTestId("workspace-tab-file_notes.ts")).toHaveCount(0);
    await expect(page.getByTestId("workspace-tab-file_src/total.ts")).toHaveCount(0);
    expect(dialogs).toHaveLength(2);
  });
});

test("Focus mode moved to Cmd+Alt+F and Cmd+Shift+F no longer enters it", async ({ page }) => {
  await openWorkspace(page);
  const exitFocusMode = page.getByRole("button", { name: "Exit focus mode" });

  await openSearch(page);
  await expect(exitFocusMode).toHaveCount(0);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+Alt+F");
  await expect(exitFocusMode).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Alt+F");
  await expect(exitFocusMode).toHaveCount(0);
});

test("A layout saved before Search gets the tab once and then keeps the user's choice", async ({
  page,
}) => {
  const explorer = await openWorkspace(page);
  const tab = (id: string) => explorer.getByTestId(`workspace-tab-${id}`);
  await expect(tab("files")).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => explorerPanes(await readStoredLayout(page)).length).toBe(1);
  const current = await readStoredLayout(page);
  expect(current.version).toBe(3);

  await test.step("The old layout loads with Search in front and Files showing", async () => {
    await page.addInitScript(
      ({ key, value }) => {
        if (sessionStorage.getItem("seeded-version-two-layout")) return;
        sessionStorage.setItem("seeded-version-two-layout", "1");
        localStorage.setItem(key, value);
      },
      { key: LAYOUT_STORAGE_KEY, value: JSON.stringify(toVersionTwoLayout(current)) },
    );
    await page.reload();
    await ensureExplorerSidebar(page);
    await expect(tab("search")).toHaveCount(1);
    await expect(tab("files")).toHaveAttribute("aria-selected", "true");
    const [searchBox, filesBox] = await Promise.all([
      tab("search").boundingBox(),
      tab("files").boundingBox(),
    ]);
    expect(searchBox?.x).toBeLessThan(filesBox?.x ?? 0);
    await expect.poll(async () => (await readStoredLayout(page)).version).toBe(3);
  });

  await test.step("A later reload keeps the tab the user picked", async () => {
    await tab("changes_tree").click();
    await expect(tab("changes_tree")).toHaveAttribute("aria-selected", "true");
    await expect
      .poll(async () => explorerPanes(await readStoredLayout(page))[0]?.focusedTabId)
      .toBe("changes_tree");
    await page.reload();
    await ensureExplorerSidebar(page);
    await expect(tab("changes_tree")).toHaveAttribute("aria-selected", "true");
    await expect(tab("search")).toHaveCount(1);
  });

  await test.step("A Search tab the user closed stays closed", async () => {
    await tab("search").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close", exact: true }).click();
    await expect(tab("search")).toHaveCount(0);
    await expect
      .poll(async () => explorerPanes(await readStoredLayout(page))[0]?.tabIds.includes("search"))
      .toBe(false);
    await page.reload();
    await ensureExplorerSidebar(page);
    await expect(tab("files")).toBeVisible();
    await expect(tab("search")).toHaveCount(0);
  });
});
