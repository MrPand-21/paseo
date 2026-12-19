import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { ensureExplorerSidebar } from "../support/helpers/workspace-tabs";

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-explorer-search-",
    repo: {
      files: [
        { path: "src/total.ts", content: "export const Total = 1;\nexport const total = 2;\n" },
        { path: "docs/guide.md", content: "# Guide\nTotal matters\n" },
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

test("Search opens Files first, searches the repository and jumps to the line, and Close all clears file tabs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  const explorer = await ensureExplorerSidebar(page);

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

  await test.step("A plain query lists matches by file with a count", async () => {
    await searchInput(page).fill("total");
    await expect(summary(page)).toContainText("3 matches in 2 files");
    await expect(explorer.getByTestId("explorer-search-file-row")).toHaveCount(2);
    await expect(explorer.getByTestId("explorer-search-match-src/total.ts:1")).toBeVisible();
    await expect(explorer.getByTestId("explorer-search-match-src/total.ts:2")).toBeVisible();
    await expect(explorer.getByTestId("explorer-search-match-docs/guide.md:2")).toBeVisible();
  });

  await test.step("Regex and Match case narrow the results", async () => {
    await explorer.getByTestId("explorer-search-toggle-regex").click();
    await searchInput(page).fill("^export const T");
    await expect(summary(page)).toContainText("2 matches in 1 files");
    await explorer.getByTestId("explorer-search-toggle-case").click();
    await expect(explorer.getByTestId("explorer-search-toggle-case")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(summary(page)).toContainText("1 matches in 1 files");
    await expect(explorer.getByTestId("explorer-search-match-src/total.ts:1")).toBeVisible();
    await expect(explorer.getByTestId("explorer-search-match-src/total.ts:2")).toHaveCount(0);
  });

  await test.step("An invalid regex shows an inline message", async () => {
    await searchInput(page).fill("(unclosed");
    await expect(explorer.getByTestId("explorer-search-error")).toContainText(
      "Invalid regular expression",
    );
  });

  await test.step("Clicking a match opens the file at that line", async () => {
    await explorer.getByTestId("explorer-search-toggle-case").click();
    await searchInput(page).fill("^export const t");
    await expect(summary(page)).toContainText("2 matches in 1 files");
    await explorer.getByTestId("explorer-search-match-src/total.ts:2").click();
    await expect(page.getByTestId("workspace-tab-file_src/total.ts").first()).toBeVisible();
    await expect(
      page.getByTestId("file-source-editor").filter({ visible: true }).locator(".cm-activeLine"),
    ).toContainText("export const total = 2;");
  });

  await test.step("Current file searches only the open file", async () => {
    await explorer.getByTestId("explorer-search-scope-file").click();
    await searchInput(page).fill("total");
    await expect(summary(page)).toContainText("matches in 1 files");
    await expect(explorer.getByTestId("explorer-search-match-docs/guide.md:2")).toHaveCount(0);
    await explorer.getByTestId("explorer-search-scope-repository").click();
  });

  await test.step("Close all closes the file tabs and leaves other tabs", async () => {
    await openAgentDraftTab(page);
    await explorer.getByTestId("explorer-search-match-src/total.ts:2").click();
    await expect(page.getByTestId("workspace-tab-file_src/total.ts").first()).toBeVisible();
    await explorer.getByTestId("workspace-tab-files").click();
    const openFiles = explorer.getByTestId("file-explorer-open-files");
    await expect(openFiles).toBeVisible();
    await openFiles.getByTestId("file-explorer-open-files-close-all").click();
    await expect(openFiles).toHaveCount(0);
    await expect(page.getByTestId("workspace-tab-file_src/total.ts")).toHaveCount(0);
    await expect(
      page.getByTestId("workspace-pane-main").locator('[data-testid^="workspace-tab-draft_"]'),
    ).toHaveCount(1);
  });
});
