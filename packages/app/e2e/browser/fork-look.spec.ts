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
        { path: "src/total.test.ts", content: "export {};\n" },
        { path: "src/global.d.ts", content: "export {};\n" },
        { path: "src/components/button.tsx", content: "export {};\n" },
        { path: "src/styles.css", content: "body {}\n" },
        { path: "docs/guide.md", content: "# Guide\n" },
        { path: "node_modules/left-pad/index.js", content: "module.exports = {};\n" },
        { path: ".github/workflows/ci.yml", content: "on: push\n" },
        { path: "scripts/train.py", content: "print(1)\n" },
        { path: "tests/total.spec.tsx", content: "export {};\n" },
        { path: "notes/todo.txt", content: "todo\n" },
        { path: "package.json", content: "{}\n" },
        { path: "tsconfig.json", content: "{}\n" },
        { path: "data.json", content: "{}\n" },
        { path: "Dockerfile", content: "FROM scratch\n" },
        { path: "Makefile", content: "all:\n" },
        { path: "README.md", content: "# Readme\n" },
        { path: "LICENSE", content: "MIT\n" },
        { path: ".gitignore", content: "dist\n" },
        { path: "index.php", content: "<?php\n" },
        { path: "unknown.qqq", content: "?\n" },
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
