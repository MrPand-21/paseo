import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { runWorkspaceActionFromCommandCenter } from "../support/helpers/command-center-workspace-actions";
import {
  expandFolder,
  openFileExplorer,
  openFileFromExplorer,
} from "../support/helpers/file-explorer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { getTerminalBufferText, waitForTerminalAttached } from "../support/helpers/terminal-perf";

const DOCK_SHARE = 0.3;
const DOCK_SHARE_TOLERANCE = 0.03;
const SOURCE = `export function total(items: number[]) {
  return items.reduce((sum, item) => sum + item, 0);
}
`;

interface SavedPane {
  id: string;
  hidden?: boolean;
}

type SavedNode =
  | { kind: "pane"; pane: SavedPane }
  | { kind: "group"; group: { children: SavedNode[] } };

interface SavedLayout {
  root: SavedNode;
  focusedPaneId: string | null;
}

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-terminal-below-",
    repo: { files: [{ path: "src/total.ts", content: SOURCE }] },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

function workspacePanes(page: Page): Locator {
  return page.locator('[data-testid^="workspace-pane-"]').filter({ visible: true });
}

function terminalTabs(scope: Page | Locator): Locator {
  return scope.locator('[data-testid^="workspace-tab-terminal_"]').filter({ visible: true });
}

function editorPane(page: Page): Locator {
  return page.getByTestId("workspace-pane-main");
}

function terminalDock(page: Page): Locator {
  return workspacePanes(page).filter({
    has: page.getByTestId("terminal-surface").filter({ visible: true }),
  });
}

async function dockShare(page: Page): Promise<number> {
  const editor = await editorPane(page).boundingBox();
  const dock = await terminalDock(page).boundingBox();
  if (!editor || !dock) return Number.NaN;
  return dock.height / (editor.height + dock.height);
}

async function expectDockShare(page: Page, share: number): Promise<void> {
  await expect.poll(() => dockShare(page)).toBeGreaterThan(share - DOCK_SHARE_TOLERANCE);
  await expect.poll(() => dockShare(page)).toBeLessThan(share + DOCK_SHARE_TOLERANCE);
}

async function paneHeight(pane: Locator): Promise<number> {
  return (await pane.boundingBox())?.height ?? Number.NaN;
}

// The shipped binding is macOS-only, so other platforms run the Command Center row instead.
async function toggleTerminal(page: Page): Promise<void> {
  if (process.platform === "darwin") {
    await page.keyboard.press("Meta+J");
    return;
  }
  await runWorkspaceActionFromCommandCenter(page, "Toggle terminal");
}

/** Types a command into whatever has the keyboard. Only its output holds `marker` unbroken. */
async function printMarker(page: Page, marker: string): Promise<void> {
  await page.keyboard.type(`echo ${marker.slice(0, 4)}""${marker.slice(4)}`);
  await page.keyboard.press("Enter");
  await expect.poll(() => getTerminalBufferText(page), { timeout: 30_000 }).toContain(marker);
}

function collectSavedPanes(node: SavedNode): SavedPane[] {
  return node.kind === "pane" ? [node.pane] : node.group.children.flatMap(collectSavedPanes);
}

/** What the app saved for the seeded workspace: where the focus is and which panes are hidden. */
async function readSavedLayout(
  page: Page,
): Promise<{ focusedPaneId: string | null; hiddenPaneIds: string[] } | null> {
  const layouts = await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("workspace-layout-state") ?? "null");
    return (saved?.state?.layoutByWorkspace ?? {}) as Record<string, unknown>;
  });
  const key = Object.keys(layouts).find((candidate) => candidate.includes(workspace.workspaceId));
  const layout = key ? (layouts[key] as SavedLayout) : null;
  if (!layout) return null;
  return {
    focusedPaneId: layout.focusedPaneId,
    hiddenPaneIds: collectSavedPanes(layout.root)
      .filter((pane) => pane.hidden === true && pane.id !== "explorer")
      .map((pane) => pane.id),
  };
}

async function dragDockTaller(page: Page, pixels: number): Promise<void> {
  const handle = await page.getByTestId("workspace-split-resize-handle").boundingBox();
  if (!handle) throw new Error("The dock has no resize handle");
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - pixels, { steps: 10 });
  await page.mouse.up();
}

test("Toggle terminal shows and hides a terminal dock in the bottom 30% of the pane", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
  await expandFolder(page, "src");
  await openFileFromExplorer(page, "total.ts");
  await expect(editorPane(page).locator('[data-testid^="workspace-tab-file_"]')).toBeVisible();
  await expect(workspacePanes(page)).toHaveCount(1);
  const fullHeight = await paneHeight(editorPane(page));

  // No dock yet: the pane is split and a terminal opens in the bottom 30% with the focus.
  await runWorkspaceActionFromCommandCenter(page, "Toggle terminal");

  await expect(terminalDock(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(workspacePanes(page)).toHaveCount(2);
  await expect(terminalTabs(terminalDock(page))).toHaveCount(1);
  await expect(terminalTabs(editorPane(page))).toHaveCount(0);
  const terminalTabId = await terminalTabs(page).getAttribute("data-testid");
  if (!terminalTabId) throw new Error("The dock's terminal tab has no test id");

  const editorBox = await editorPane(page).boundingBox();
  const dockBox = await terminalDock(page).boundingBox();
  if (!editorBox || !dockBox) throw new Error("Split panes are not laid out");
  expect(dockBox.y).toBeGreaterThanOrEqual(editorBox.y + editorBox.height);
  expect(dockBox.x).toBeCloseTo(editorBox.x, 0);
  expect(dockBox.width).toBeCloseTo(editorBox.width, 0);
  await expectDockShare(page, DOCK_SHARE);

  await waitForTerminalAttached(page);
  await printMarker(page, "dock-opened");
  await page.screenshot({ path: testInfo.outputPath("fork-terminal-dock-shown.png") });

  // Dock on screen: it is put away, and the pane above takes the height and the focus.
  await toggleTerminal(page);

  await expect(workspacePanes(page)).toHaveCount(1);
  await expect(terminalDock(page)).toHaveCount(0);
  await expect(terminalTabs(page)).toHaveCount(0);
  await expect.poll(() => paneHeight(editorPane(page))).toBeCloseTo(fullHeight, 0);
  await expect.poll(() => readSavedLayout(page)).toMatchObject({ focusedPaneId: "main" });
  expect((await readSavedLayout(page))?.hiddenPaneIds).toHaveLength(1);
  await page.screenshot({ path: testInfo.outputPath("fork-terminal-dock-hidden.png") });

  // Dock put away: it comes back with the same terminal, its output, its height and the focus.
  await toggleTerminal(page);

  await expect(terminalDock(page)).toHaveCount(1);
  await expect(workspacePanes(page)).toHaveCount(2);
  await expect(terminalTabs(page)).toHaveCount(1);
  await expect(terminalTabs(terminalDock(page))).toHaveAttribute("data-testid", terminalTabId);
  await expectDockShare(page, DOCK_SHARE);
  expect(await getTerminalBufferText(page)).toContain("dock-opened");
  await printMarker(page, "dock-reshown");
  expect((await readSavedLayout(page))?.hiddenPaneIds).toHaveLength(0);

  // A height the user dragged to is the height the dock comes back with.
  await dragDockTaller(page, 135);
  await expect.poll(() => dockShare(page)).toBeGreaterThan(DOCK_SHARE + 0.1);
  const draggedShare = await dockShare(page);
  await toggleTerminal(page);
  await expect(workspacePanes(page)).toHaveCount(1);
  await toggleTerminal(page);
  await expect(terminalDock(page)).toHaveCount(1);
  await expectDockShare(page, draggedShare);

  // A reload keeps a shown dock shown at its height.
  await page.reload();
  await expect(terminalDock(page)).toHaveCount(1, { timeout: 30_000 });
  await expectDockShare(page, draggedShare);

  // A reload keeps a hidden dock hidden, with its terminal and output still there to show.
  await toggleTerminal(page);
  await expect(workspacePanes(page)).toHaveCount(1);
  await expect.poll(async () => (await readSavedLayout(page))?.hiddenPaneIds).toHaveLength(1);
  await page.reload();
  await expect(editorPane(page).locator('[data-testid^="workspace-tab-file_"]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(workspacePanes(page)).toHaveCount(1);
  await expect(terminalDock(page)).toHaveCount(0);

  await toggleTerminal(page);
  await expect(terminalDock(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(terminalTabs(page)).toHaveCount(1);
  await expect(terminalTabs(terminalDock(page))).toHaveAttribute("data-testid", terminalTabId);
  await expectDockShare(page, draggedShare);
  await expect
    .poll(() => getTerminalBufferText(page), { timeout: 30_000 })
    .toContain("dock-reshown");

  // Closing the dock's last terminal removes the dock, so the next toggle starts a new one.
  page.once("dialog", (dialog) => dialog.accept());
  await runWorkspaceActionFromCommandCenter(page, "Close current tab");
  await expect(workspacePanes(page)).toHaveCount(1);
  await expect(terminalTabs(page)).toHaveCount(0);
  expect((await readSavedLayout(page))?.hiddenPaneIds).toHaveLength(0);

  await toggleTerminal(page);
  await expect(terminalDock(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(terminalTabs(terminalDock(page))).toHaveCount(1);
  await expect(terminalTabs(page)).not.toHaveAttribute("data-testid", terminalTabId);
  await expectDockShare(page, DOCK_SHARE);
});
