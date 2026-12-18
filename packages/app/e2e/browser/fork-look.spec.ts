import { test } from "../support/fixtures";
import {
  expandFolder,
  openFileExplorer,
  openFileFromExplorer,
} from "../support/helpers/file-explorer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";

const SOURCE = `export function total(items: number[]) {
  let sum = 0;
  for (const item of items) {
    if (item > 0) {

      sum += item;
    }
  }
  return sum;
}
`;

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-look-",
    repo: {
      files: [
        { path: "src/total.ts", content: SOURCE },
        { path: "docs/guide.md", content: "# Guide\n" },
        { path: "package.json", content: "{}\n" },
      ],
    },
  });
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

test("fork look: editor and explorer", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
  await expandFolder(page, "src");
  await openFileFromExplorer(page, "total.ts");
  await page.locator(".cm-indentGuides").first().waitFor();
  await page.screenshot({ path: testInfo.outputPath("fork-look.png") });
});
