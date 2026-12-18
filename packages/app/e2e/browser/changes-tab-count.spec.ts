import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { openFileExplorer } from "../support/helpers/file-explorer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { ensureExplorerSidebar } from "../support/helpers/workspace-tabs";

const FILES = ["src/one.ts", "src/two.ts", "docs/guide.md"];

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "changes-tab-count-",
    repo: { files: FILES.map((file) => ({ path: file, content: "original\n" })) },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

async function modify(files: string[]): Promise<void> {
  await Promise.all(
    files.map((file) => writeFile(path.join(workspace.repoPath, file), "changed\n")),
  );
}

async function changesTab(page: Page) {
  const explorer = await ensureExplorerSidebar(page);
  return explorer.getByTestId("workspace-tab-changes_tree");
}

test("Changes tab counts files with uncommitted changes while Files is selected", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);

  const tab = await changesTab(page);
  const count = tab.getByTestId("workspace-tab-count");
  await expect(tab).toHaveAttribute("aria-selected", "false");
  await expect(count).toHaveCount(0);

  await modify(FILES.slice(0, 2));
  await expect(count).toHaveText("2", { timeout: 30_000 });

  await modify(FILES.slice(2));
  await expect(count).toHaveText("3", { timeout: 30_000 });
  await expect(tab).toHaveAttribute("aria-selected", "false");
  await page.screenshot({ path: testInfo.outputPath("changes-tab-count.png") });

  execFileSync("git", ["checkout", "--", "."], { cwd: workspace.repoPath });
  await expect(count).toHaveCount(0, { timeout: 30_000 });
});
