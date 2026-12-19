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

const DOCK_SHARE = 0.3;
const DOCK_SHARE_TOLERANCE = 0.03;
const SOURCE = `export function total(items: number[]) {
  return items.reduce((sum, item) => sum + item, 0);
}
`;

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
  return workspacePanes(page).filter({ has: page.getByTestId("terminal-surface") });
}

async function dockShare(page: Page): Promise<number> {
  const editor = await editorPane(page).boundingBox();
  const dock = await terminalDock(page).boundingBox();
  if (!editor || !dock) return Number.NaN;
  return dock.height / (editor.height + dock.height);
}

async function expectDockTakesItsShare(page: Page): Promise<void> {
  await expect.poll(() => dockShare(page)).toBeGreaterThan(DOCK_SHARE - DOCK_SHARE_TOLERANCE);
  await expect.poll(() => dockShare(page)).toBeLessThan(DOCK_SHARE + DOCK_SHARE_TOLERANCE);
}

// The shipped binding is macOS-only, so other platforms run the Command Center row again.
async function runNewTerminalBelowAgain(page: Page): Promise<void> {
  if (process.platform === "darwin") {
    await page.keyboard.press("Meta+J");
    return;
  }
  await runWorkspaceActionFromCommandCenter(page, "New terminal below");
}

test("New terminal below docks terminals in the bottom 30% of the pane", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
  await expandFolder(page, "src");
  await openFileFromExplorer(page, "total.ts");
  await expect(editorPane(page).locator('[data-testid^="workspace-tab-file_"]')).toBeVisible();
  await expect(workspacePanes(page)).toHaveCount(1);

  await runWorkspaceActionFromCommandCenter(page, "New terminal below");

  await expect(terminalDock(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(workspacePanes(page)).toHaveCount(2);
  await expect(terminalTabs(terminalDock(page))).toHaveCount(1);
  await expect(terminalTabs(editorPane(page))).toHaveCount(0);

  const editorBox = await editorPane(page).boundingBox();
  const dockBox = await terminalDock(page).boundingBox();
  if (!editorBox || !dockBox) throw new Error("Split panes are not laid out");
  expect(dockBox.y).toBeGreaterThanOrEqual(editorBox.y + editorBox.height);
  expect(dockBox.x).toBeCloseTo(editorBox.x, 0);
  expect(dockBox.width).toBeCloseTo(editorBox.width, 0);
  await expectDockTakesItsShare(page);
  await page.screenshot({ path: testInfo.outputPath("fork-terminal-below.png") });

  await runNewTerminalBelowAgain(page);

  await expect(terminalTabs(terminalDock(page))).toHaveCount(2, { timeout: 30_000 });
  await expect(terminalTabs(page)).toHaveCount(2);
  await expect(workspacePanes(page)).toHaveCount(2);
  await expect(terminalTabs(terminalDock(page)).last()).toHaveAttribute("aria-selected", "true");
  await expectDockTakesItsShare(page);

  await page.reload();
  await expect(terminalDock(page)).toHaveCount(1, { timeout: 30_000 });
  await expectDockTakesItsShare(page);
});
