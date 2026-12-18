import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { openFileExplorer } from "../support/helpers/file-explorer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";

const DRAG_DISTANCE = 60;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-sidebar-sides-",
    repo: { files: [{ path: "src/index.ts", content: "export const answer = 42;\n" }] },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

function explorerDock(page: Page): Locator {
  return page.getByTestId("workspace-explorer-sidebar").filter({ visible: true });
}

function workspacesSidebar(page: Page): Locator {
  return page.getByTestId("agent-list-panel");
}

function mainPane(page: Page): Locator {
  return page.getByTestId("workspace-pane-main");
}

async function boxOf(locator: Locator): Promise<Box> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error("Element is not laid out");
  return box;
}

async function dragHorizontally(page: Page, handle: Locator, distance: number): Promise<void> {
  const box = await boxOf(handle);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 12 });
  await page.mouse.up();
}

async function openWideWorkspace(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
}

test.describe("Sidebar sides", () => {
  test.skip(
    process.env.EXPO_PUBLIC_PASEO_SIDEBAR_SIDE === "left",
    "The build under test uses the upstream arrangement",
  );

  test("Explorer docks left of the workspace and the Workspaces sidebar right of it", async ({
    page,
  }) => {
    await openWideWorkspace(page);

    const explorer = await boxOf(explorerDock(page));
    const main = await boxOf(mainPane(page));
    const sidebar = await boxOf(workspacesSidebar(page));
    const viewport = page.viewportSize()!;

    expect(explorer.x).toBe(0);
    expect(explorer.x + explorer.width).toBeLessThanOrEqual(main.x + 1);
    expect(main.x + main.width).toBeLessThanOrEqual(sidebar.x + 1);
    expect(sidebar.x + sidebar.width).toBeCloseTo(viewport.width, 0);

    const explorerToggle = await boxOf(page.getByTestId("workspace-explorer-toggle").first());
    expect(explorerToggle.x).toBeGreaterThanOrEqual(main.x);
    expect(explorerToggle.x).toBeLessThan(main.x + main.width / 2);
    const sidebarToggle = await boxOf(page.getByTestId("menu-button").filter({ visible: true }));
    expect(sidebarToggle.x).toBeGreaterThan(sidebar.x + sidebar.width / 2);
  });

  test("each resize handle sits on its dock's inner edge and follows the drag", async ({
    page,
  }) => {
    await openWideWorkspace(page);

    const explorerHandle = page
      .getByTestId("workspace-explorer-sidebar-resize-handle")
      .getByRole("separator");
    const explorerBefore = await boxOf(explorerDock(page));
    const explorerHandleBox = await boxOf(explorerHandle);
    expect(explorerHandleBox.x + explorerHandleBox.width).toBeGreaterThanOrEqual(
      explorerBefore.x + explorerBefore.width,
    );

    await dragHorizontally(page, explorerHandle, DRAG_DISTANCE);
    await expect
      .poll(async () => (await boxOf(explorerDock(page))).width)
      .toBeCloseTo(explorerBefore.width + DRAG_DISTANCE, 0);
    expect((await boxOf(explorerDock(page))).x).toBe(0);

    const sidebarHandle = page.getByTestId("left-sidebar-resize-handle");
    const sidebarBefore = await boxOf(workspacesSidebar(page));
    const sidebarHandleBox = await boxOf(sidebarHandle);
    expect(sidebarHandleBox.x - sidebarBefore.x).toBeLessThanOrEqual(1);

    // The pan activates a few points into the drag, so the sidebar moves slightly less than the
    // pointer does.
    await dragHorizontally(page, sidebarHandle, DRAG_DISTANCE);
    await expect
      .poll(async () => (await boxOf(workspacesSidebar(page))).width)
      .toBeLessThan(sidebarBefore.width - DRAG_DISTANCE / 2);
    const sidebarAfter = await boxOf(workspacesSidebar(page));
    expect(sidebarAfter.width).toBeGreaterThanOrEqual(sidebarBefore.width - DRAG_DISTANCE);
    expect(sidebarAfter.x + sidebarAfter.width).toBeCloseTo(page.viewportSize()!.width, 0);

    await page.reload();
    await expect
      .poll(async () => (await boxOf(explorerDock(page))).width)
      .toBeCloseTo(explorerBefore.width + DRAG_DISTANCE, 0);
    await expect
      .poll(async () => (await boxOf(workspacesSidebar(page))).width)
      .toBeCloseTo(sidebarAfter.width, 0);
  });

  test("collapsing either dock keeps the other on its side and survives a reload", async ({
    page,
  }) => {
    await openWideWorkspace(page);

    await page.getByTestId("menu-button").filter({ visible: true }).click();
    await expect(workspacesSidebar(page)).toBeHidden();
    const main = await boxOf(mainPane(page));
    expect(main.x + main.width).toBeCloseTo(page.viewportSize()!.width, 0);
    const reopen = await boxOf(page.getByTestId("menu-button").filter({ visible: true }));
    expect(reopen.x).toBeGreaterThan(main.x + main.width / 2);

    await page.getByTestId("workspace-explorer-toggle").first().click();
    await expect(explorerDock(page)).toHaveCount(0);
    expect((await boxOf(mainPane(page))).x).toBe(0);

    await page.reload();
    await expect(mainPane(page)).toBeVisible();
    await expect(workspacesSidebar(page)).toBeHidden();
    await expect(explorerDock(page)).toHaveCount(0);

    await page.getByTestId("menu-button").filter({ visible: true }).click();
    await page.getByTestId("workspace-explorer-toggle").first().click();
    const explorer = await boxOf(explorerDock(page));
    const sidebar = await boxOf(workspacesSidebar(page));
    expect(explorer.x).toBe(0);
    expect(sidebar.x + sidebar.width).toBeCloseTo(page.viewportSize()!.width, 0);
  });
});
