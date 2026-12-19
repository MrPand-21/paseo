import type { Locator, Page } from "@playwright/test";
import { buildHostWorkspaceRoute } from "@/utils/host-routes";
import { expect, test } from "../support/fixtures";
import { runWorkspaceActionFromCommandCenter } from "../support/helpers/command-center-workspace-actions";
import {
  expandFolder,
  expectFileTabOpen,
  openFileExplorer,
  openFileFromExplorer,
} from "../support/helpers/file-explorer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { expectAppRoute } from "../support/helpers/route-assertions";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { switchWorkspaceViaSidebar } from "../support/helpers/workspace-ui";

const TOTAL = "src/total.ts";
const STYLES = "src/styles.css";

let workspace: SeededWorkspace;
let otherWorkspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-nav-history-",
    repo: {
      files: [
        { path: TOTAL, content: "export const total = 1;\n" },
        { path: STYLES, content: "body {}\n" },
      ],
    },
  });
  otherWorkspace = await seedWorkspace({
    repoPrefix: "fork-nav-history-other-",
    repo: { files: [{ path: "notes.md", content: "# Notes\n" }] },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
  await otherWorkspace?.cleanup();
});

function mainPane(page: Page): Locator {
  return page.getByTestId("workspace-pane-main").filter({ visible: true });
}

function fileTab(page: Page, filePath: string): Locator {
  return mainPane(page).getByTestId(`workspace-tab-file_${filePath}`);
}

function draftTab(page: Page): Locator {
  return mainPane(page).locator('[data-testid^="workspace-tab-draft_"]');
}

function backButton(page: Page): Locator {
  return page.getByTestId("workspace-navigation-back").filter({ visible: true });
}

function forwardButton(page: Page): Locator {
  return page.getByTestId("workspace-navigation-forward").filter({ visible: true });
}

async function expectActive(tab: Locator): Promise<void> {
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

async function openAgentDraftTab(page: Page): Promise<void> {
  await mainPane(page).getByTestId("workspace-new-tab-button").click();
  await page
    .getByTestId("workspace-new-tab-menu")
    .filter({ visible: true })
    .getByRole("menuitem", { name: /^Agent/ })
    .click();
  await expectActive(draftTab(page));
}

async function closeTab(page: Page, tab: Locator): Promise<void> {
  await tab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close", exact: true }).click();
  await expect(tab).toHaveCount(0);
}

// The shipped bindings are macOS-only, so other platforms run the Command Center rows.
async function goBackWithKeys(page: Page): Promise<void> {
  if (process.platform === "darwin") {
    await page.keyboard.press("Control+Minus");
    return;
  }
  await runWorkspaceActionFromCommandCenter(page, "Go back");
}

async function goForwardWithKeys(page: Page): Promise<void> {
  if (process.platform === "darwin") {
    await page.keyboard.press("Control+Shift+Minus");
    return;
  }
  await runWorkspaceActionFromCommandCenter(page, "Go forward");
}

async function openTwoFilesThenAnAgent(page: Page): Promise<void> {
  await openFileExplorer(page);
  await expandFolder(page, "src");
  await openFileFromExplorer(page, "total.ts");
  await expectActive(fileTab(page, TOTAL));
  await openFileFromExplorer(page, "styles.css");
  await expectActive(fileTab(page, STYLES));
  await openAgentDraftTab(page);
}

test("Go back and Go forward step through the tabs visited in a workspace", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await expect(backButton(page)).toBeVisible();
  await expect(backButton(page)).toBeDisabled();
  await expect(forwardButton(page)).toBeDisabled();

  await openTwoFilesThenAnAgent(page);
  await expect(backButton(page)).toBeEnabled();
  await expect(forwardButton(page)).toBeDisabled();

  await test.step("The buttons show their shortcuts", async () => {
    await backButton(page).hover();
    const tooltip = page.getByTestId("workspace-navigation-back-tooltip");
    await expect(tooltip).toContainText("Go back");
    if (process.platform === "darwin") {
      await expect(tooltip).toContainText("⌃");
    }
    await page.screenshot({ path: testInfo.outputPath("fork-navigation-history.png") });
    await page.screenshot({
      path: testInfo.outputPath("fork-navigation-history-header.png"),
      clip: { x: 900, y: 0, width: 600, height: 120 },
    });
    await page.mouse.move(0, 0);
  });

  await test.step("The buttons step back to the first file and forward to the second", async () => {
    await backButton(page).click();
    await expectActive(fileTab(page, STYLES));
    await backButton(page).click();
    await expectActive(fileTab(page, TOTAL));
    await expect(forwardButton(page)).toBeEnabled();

    await forwardButton(page).click();
    await expectActive(fileTab(page, STYLES));
    await expect(fileTab(page, TOTAL)).toHaveAttribute("aria-selected", "false");
  });

  await test.step("Going back to a closed file opens it again", async () => {
    await closeTab(page, fileTab(page, TOTAL));
    await expectActive(fileTab(page, STYLES));

    await backButton(page).click();
    await expectFileTabOpen(page, TOTAL);
    await expectActive(fileTab(page, TOTAL));
    await expect(fileTab(page, STYLES)).toBeVisible();
  });

  await test.step("Each button is disabled at its end of the history", async () => {
    await forwardButton(page).click();
    await expectActive(fileTab(page, STYLES));
    await forwardButton(page).click();
    await expectActive(draftTab(page));
    await expect(forwardButton(page)).toBeDisabled();
    await expect(backButton(page)).toBeEnabled();

    await backButton(page).click();
    await backButton(page).click();
    await expectActive(fileTab(page, TOTAL));
    await expect(backButton(page)).toBeDisabled();
    await expect(forwardButton(page)).toBeEnabled();
  });

  await test.step("The shortcuts step the same history", async () => {
    await goForwardWithKeys(page);
    await expectActive(fileTab(page, STYLES));
    await goForwardWithKeys(page);
    await expectActive(draftTab(page));
    await goBackWithKeys(page);
    await expectActive(fileTab(page, STYLES));
    await goBackWithKeys(page);
    await expectActive(fileTab(page, TOTAL));
  });

  await test.step("The Command Center rows step the same history", async () => {
    await runWorkspaceActionFromCommandCenter(page, "Go forward");
    await expectActive(fileTab(page, STYLES));
    await runWorkspaceActionFromCommandCenter(page, "Go back");
    await expectActive(fileTab(page, TOTAL));
  });

  await test.step("Moving somewhere new drops the forward entries", async () => {
    await expect(forwardButton(page)).toBeEnabled();
    await draftTab(page).click();
    await expectActive(draftTab(page));
    await expect(forwardButton(page)).toBeDisabled();

    await backButton(page).click();
    await expectActive(fileTab(page, TOTAL));
  });

  await test.step("A phone-width layout has neither button", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(backButton(page)).toHaveCount(0);
    await expect(forwardButton(page)).toHaveCount(0);
  });
});

test("Go back returns to the tab left behind in another workspace", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  const serverId = getServerId();
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
  await expandFolder(page, "src");
  await openFileFromExplorer(page, "total.ts");
  await expectActive(fileTab(page, TOTAL));

  await switchWorkspaceViaSidebar({ page, serverId, workspaceId: otherWorkspace.workspaceId });
  await expect(fileTab(page, TOTAL)).toHaveCount(0);
  await openAgentDraftTab(page);

  await goBackWithKeys(page);
  await expectAppRoute(page, buildHostWorkspaceRoute(serverId, workspace.workspaceId));
  await expectActive(fileTab(page, TOTAL));
  await expect(forwardButton(page)).toBeEnabled();

  await forwardButton(page).click();
  await expectAppRoute(page, buildHostWorkspaceRoute(serverId, otherWorkspace.workspaceId));
  await expectActive(draftTab(page));
  await expect(forwardButton(page)).toBeDisabled();
});
