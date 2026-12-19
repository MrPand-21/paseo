import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import {
  expandFolder,
  expectFileTabOpen,
  openFileExplorer,
  openFileFromExplorer,
} from "../support/helpers/file-explorer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-open-files-",
    repo: {
      files: [
        { path: "src/total.ts", content: "export const total = 1;\n" },
        { path: "src/styles.css", content: "body {}\n" },
        { path: "docs/guide.md", content: "# Guide\n" },
        { path: "package.json", content: "{}\n" },
        { path: "README.md", content: "# Readme\n" },
      ],
    },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

function openFilesSection(page: Page): Locator {
  return page.getByTestId("file-explorer-open-files").filter({ visible: true });
}

function openFileRow(page: Page, filePath: string): Locator {
  return openFilesSection(page).getByTestId(`file-explorer-open-file-${filePath}`);
}

function fileTab(page: Page, filePath: string): Locator {
  return page.getByTestId("workspace-pane-main").getByTestId(`workspace-tab-file_${filePath}`);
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

async function closeFromOpenFiles(page: Page, filePath: string): Promise<void> {
  await openFileRow(page, filePath).hover();
  await openFilesSection(page).getByTestId(`file-explorer-open-file-close-${filePath}`).click();
}

test("Open files lists the workspace's file tabs, reveals and closes them", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
  await expect(openFilesSection(page)).toHaveCount(0);

  await test.step("Files opened from the tree are listed in tab order", async () => {
    await expandFolder(page, "src");
    await openFileFromExplorer(page, "total.ts");
    await expectFileTabOpen(page, "src/total.ts");
    // A tree selection reuses an unmodified file tab, so the second file needs another tab active.
    await openAgentDraftTab(page);
    await openFileFromExplorer(page, "styles.css");
    await expectFileTabOpen(page, "src/styles.css");
    await expect(fileTab(page, "src/total.ts")).toBeVisible();

    await expect(openFilesSection(page).getByRole("button", { name: "Open files" })).toBeVisible();
    await expect(openFilesSection(page).getByTestId("file-explorer-open-file-row")).toHaveText([
      "total.ts",
      "styles.css",
    ]);
    await expect(openFileRow(page, "src/styles.css")).toHaveAttribute("aria-selected", "true");
    await expect(openFileRow(page, "src/total.ts")).toHaveAttribute("aria-selected", "false");
    await page.screenshot({ path: testInfo.outputPath("fork-open-files.png") });
  });

  await test.step("Pressing a row makes its tab the active one", async () => {
    await openFileRow(page, "src/total.ts").click();
    await expect(fileTab(page, "src/total.ts")).toHaveAttribute("aria-selected", "true");
    await expect(fileTab(page, "src/styles.css")).toHaveAttribute("aria-selected", "false");
    await expect(openFileRow(page, "src/total.ts")).toHaveAttribute("aria-selected", "true");
    await expect(openFileRow(page, "src/styles.css")).toHaveAttribute("aria-selected", "false");
  });

  await test.step("The header collapses and expands the list", async () => {
    const header = openFilesSection(page).getByTestId("file-explorer-open-files-header");
    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(openFileRow(page, "src/total.ts")).toHaveCount(0);
    await header.click();
    await expect(openFileRow(page, "src/total.ts")).toBeVisible();
  });

  await test.step("Closing a row closes its tab", async () => {
    await closeFromOpenFiles(page, "src/styles.css");
    await expect(openFileRow(page, "src/styles.css")).toHaveCount(0);
    await expect(fileTab(page, "src/styles.css")).toHaveCount(0);
    await expect(openFileRow(page, "src/total.ts")).toBeVisible();
  });

  await test.step("The section goes away with the last open file", async () => {
    await closeFromOpenFiles(page, "src/total.ts");
    await expect(fileTab(page, "src/total.ts")).toHaveCount(0);
    await expect(openFilesSection(page)).toHaveCount(0);
  });
});
