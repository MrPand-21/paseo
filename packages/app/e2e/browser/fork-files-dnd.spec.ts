import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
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

const MID_DRAG_SCREENSHOT = "fork-files-dnd-mid-drag.png";
const ONE_MEBIBYTE = 1024 * 1024;

let workspace: SeededWorkspace;

test.beforeEach(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-files-dnd-",
    repo: {
      files: [
        { path: "src/total.ts", content: "export const total = 1;\n" },
        { path: "src/nested/deep.ts", content: "export const deep = true;\n" },
        { path: "docs/guide.md", content: "# Guide\n" },
        { path: "docs/README.md", content: "# Docs readme\n" },
        { path: "package.json", content: "{}\n" },
        { path: "README.md", content: "# Root readme\n" },
      ],
    },
  });
});

test.afterEach(async () => {
  await workspace?.cleanup();
});

function onDisk(relativePath: string): string {
  return path.join(workspace.workspaceDirectory, relativePath);
}

function tree(page: Page): Locator {
  return page.getByTestId("file-explorer-tree-scroll");
}

function treeRow(page: Page, name: string): Locator {
  return tree(page).getByText(name, { exact: true }).first();
}

/** The names of the tree's rows, top to bottom. A folder's children follow it. */
function treeRowNames(page: Page): Locator {
  return tree(page).getByTestId(/^file-explorer-row-\d+-name$/);
}

function dropHighlight(page: Page): Locator {
  return page.getByTestId("file-tree-drop-highlight");
}

function toast(page: Page): Locator {
  return page.getByTestId("app-toast-message");
}

async function openTree(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openFileExplorer(page);
  // Leave .git out of the row lists below.
  await expect(treeRow(page, ".git")).toBeVisible();
  await page.getByTestId("files-hidden-toggle").click();
  await expect(treeRowNames(page)).toHaveText(["docs", "src", "package.json", "README.md"]);
}

/** Presses on `source` and carries it over `target` without letting go. */
async function dragOver(page: Page, source: Locator, target: Locator): Promise<void> {
  await source.hover();
  await page.mouse.down();
  // The browser dispatches dragover only from the second move over the target.
  await target.hover();
  await target.hover();
}

async function dragAndDrop(page: Page, source: Locator, target: Locator): Promise<void> {
  await dragOver(page, source, target);
  await page.mouse.up();
}

interface OutsideFile {
  name: string;
  bytes: number[];
}

/** Drops files the way a drag from the operating system's file manager delivers them. */
async function dropFromOutside(page: Page, target: Locator, files: OutsideFile[]): Promise<void> {
  const dataTransfer = await page.evaluateHandle((entries) => {
    const transfer = new DataTransfer();
    for (const entry of entries) {
      transfer.items.add(new File([new Uint8Array(entry.bytes)], entry.name));
    }
    return transfer;
  }, files);
  await target.dispatchEvent("dragenter", { dataTransfer });
  await target.dispatchEvent("dragover", { dataTransfer });
  await expect(dropHighlight(page)).toBeVisible();
  await target.dispatchEvent("drop", { dataTransfer });
  await expect(dropHighlight(page)).toHaveCount(0);
}

function textBytes(value: string): number[] {
  return Array.from(Buffer.from(value, "utf8"));
}

test("a file dragged onto a folder moves there and its open tab follows", async ({
  page,
}, testInfo) => {
  await openTree(page);
  await expandFolder(page, "src");
  await expect(treeRowNames(page)).toHaveText([
    "docs",
    "src",
    "nested",
    "total.ts",
    "package.json",
    "README.md",
  ]);
  await openFileFromExplorer(page, "total.ts");
  await expectFileTabOpen(page, "src/total.ts");
  await expect(page.getByTestId("workspace-pane-main")).toContainText("export const total = 1;");

  await test.step("the folder under the pointer is highlighted during the drag", async () => {
    await dragOver(page, treeRow(page, "total.ts"), treeRow(page, "docs"));
    await expect(dropHighlight(page)).toBeVisible();
    const highlight = await dropHighlight(page).boundingBox();
    const docsRow = await page.getByTestId("file-explorer-row-0").boundingBox();
    expect(highlight?.y).toBeCloseTo(docsRow?.y ?? Number.NaN, 0);
    expect(highlight?.height).toBeCloseTo(docsRow?.height ?? Number.NaN, 0);
    await page.screenshot({ path: testInfo.outputPath(MID_DRAG_SCREENSHOT) });
  });

  await test.step("letting go moves the file", async () => {
    await page.mouse.up();
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "guide.md",
      "README.md",
      "total.ts",
      "src",
      "nested",
      "package.json",
      "README.md",
    ]);
    await expect(dropHighlight(page)).toHaveCount(0);
    expect(await readFile(onDisk("docs/total.ts"), "utf8")).toBe("export const total = 1;\n");
    expect(existsSync(onDisk("src/total.ts"))).toBe(false);
  });

  await test.step("the open tab now shows the file at its new path", async () => {
    const openFiles = page.getByTestId("file-explorer-open-files").filter({ visible: true });
    await expect(openFiles.getByTestId("file-explorer-open-file-docs/total.ts")).toBeVisible();
    await expect(openFiles.getByTestId("file-explorer-open-file-src/total.ts")).toHaveCount(0);
    await expect(page.getByTestId("workspace-pane-main")).toContainText("export const total = 1;");
  });

  await test.step("a nested file dragged onto the empty area moves to the root", async () => {
    await dragAndDrop(page, treeRow(page, "guide.md"), page.getByTestId("files-empty-area"));
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "README.md",
      "total.ts",
      "src",
      "nested",
      "guide.md",
      "package.json",
      "README.md",
    ]);
    expect(await readFile(onDisk("guide.md"), "utf8")).toBe("# Guide\n");
    expect(existsSync(onDisk("docs/guide.md"))).toBe(false);
  });
});

test("files dropped from outside are written into the folder they land on", async ({ page }) => {
  const everyByte = Array.from({ length: 256 }, (_, index) => index);
  await openTree(page);

  await test.step("onto a folder", async () => {
    await dropFromOutside(page, treeRow(page, "docs"), [
      { name: "pixel.bin", bytes: everyByte },
      { name: "notes.txt", bytes: textBytes("from outside\n") },
    ]);
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "guide.md",
      "notes.txt",
      "pixel.bin",
      "README.md",
      "src",
      "package.json",
      "README.md",
    ]);
    expect(Array.from(await readFile(onDisk("docs/pixel.bin")))).toEqual(everyByte);
    expect(await readFile(onDisk("docs/notes.txt"), "utf8")).toBe("from outside\n");
  });

  await test.step("onto the empty area, for the workspace root", async () => {
    await dropFromOutside(page, page.getByTestId("files-empty-area"), [
      { name: "CHANGELOG.md", bytes: textBytes("# Changes\n") },
    ]);
    await expect(treeRow(page, "CHANGELOG.md")).toBeVisible();
    expect(await readFile(onDisk("CHANGELOG.md"), "utf8")).toBe("# Changes\n");
  });

  await test.step("a file over the size limit is refused and named", async () => {
    await dropFromOutside(page, treeRow(page, "src"), [
      { name: "huge.bin", bytes: Array.from({ length: ONE_MEBIBYTE + 1 }, () => 7) },
    ]);
    await expect(toast(page)).toHaveText('"huge.bin" is over the 1 MB limit for drag and drop.');
    expect(existsSync(onDisk("src/huge.bin"))).toBe(false);
  });
});

test("a drop never overwrites a name that is taken, and a folder never enters itself", async ({
  page,
}) => {
  await openTree(page);

  await test.step("a moved file that clashes stays where it was", async () => {
    await dragAndDrop(page, treeRow(page, "README.md"), treeRow(page, "docs"));
    await expect(toast(page)).toHaveText('"README.md" already exists');
    expect(await readFile(onDisk("README.md"), "utf8")).toBe("# Root readme\n");
    expect(await readFile(onDisk("docs/README.md"), "utf8")).toBe("# Docs readme\n");
    await expect(treeRowNames(page)).toHaveText(["docs", "src", "package.json", "README.md"]);
  });

  await test.step("an outside file that clashes is not written", async () => {
    await dropFromOutside(page, treeRow(page, "docs"), [
      { name: "guide.md", bytes: textBytes("replacement\n") },
    ]);
    await expect(toast(page)).toHaveText('"guide.md" already exists');
    expect(await readFile(onDisk("docs/guide.md"), "utf8")).toBe("# Guide\n");
  });

  await test.step("a folder is not a drop target for itself or its children", async () => {
    await expandFolder(page, "src");
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "src",
      "nested",
      "total.ts",
      "package.json",
      "README.md",
    ]);
    await dragOver(page, treeRow(page, "src"), treeRow(page, "nested"));
    await expect(dropHighlight(page)).toHaveCount(0);
    await page.mouse.up();
    await dragAndDrop(page, treeRow(page, "src"), treeRow(page, "total.ts"));
    await expect(dropHighlight(page)).toHaveCount(0);
    expect(existsSync(onDisk("src/nested/src"))).toBe(false);
    expect(await readFile(onDisk("src/nested/deep.ts"), "utf8")).toBe(
      "export const deep = true;\n",
    );
    expect(await readFile(onDisk("src/total.ts"), "utf8")).toBe("export const total = 1;\n");
  });

  await test.step("a folder aimed at another folder is refused with the reason", async () => {
    await dragAndDrop(page, treeRow(page, "nested"), treeRow(page, "docs"));
    await expect(toast(page)).toHaveText("Folders can't be moved by dragging yet.");
    expect(existsSync(onDisk("docs/nested"))).toBe(false);
    expect(await readFile(onDisk("src/nested/deep.ts"), "utf8")).toBe(
      "export const deep = true;\n",
    );
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "src",
      "nested",
      "total.ts",
      "package.json",
      "README.md",
    ]);
  });
});

test("a drag opens a collapsed folder it rests on, and Escape cancels it", async ({ page }) => {
  await openTree(page);

  await test.step("resting on a collapsed folder opens it", async () => {
    await dragOver(page, treeRow(page, "README.md"), treeRow(page, "src"));
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "src",
      "nested",
      "total.ts",
      "package.json",
      "README.md",
    ]);
  });

  await test.step("Escape ends the drag without moving anything", async () => {
    await treeRow(page, "nested").hover();
    await expect(dropHighlight(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dropHighlight(page)).toHaveCount(0);
    await page.mouse.up();
    expect(await readFile(onDisk("README.md"), "utf8")).toBe("# Root readme\n");
  });

  await test.step("the same file still moves on the next drag", async () => {
    await dragAndDrop(page, treeRow(page, "README.md"), treeRow(page, "nested"));
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "src",
      "nested",
      "deep.ts",
      "README.md",
      "total.ts",
      "package.json",
    ]);
    expect(await readFile(onDisk("src/nested/README.md"), "utf8")).toBe("# Root readme\n");
    expect(existsSync(onDisk("README.md"))).toBe(false);
  });
});

test("a file row still drags onto the composer as an attachment", async ({ page }) => {
  await openTree(page);
  await page.getByTestId("workspace-pane-main").getByTestId("workspace-new-tab-button").click();
  await page
    .getByTestId("workspace-new-tab-menu")
    .filter({ visible: true })
    .getByRole("menuitem", { name: /^Agent/ })
    .click();
  const composer = page.getByTestId("message-input-root").filter({ visible: true }).first();
  await expect(composer).toBeVisible();

  await dragAndDrop(page, treeRow(page, "README.md"), composer);

  await expect(page.getByTestId("composer-workspace-file-attachment-pill")).toContainText(
    "README.md",
  );
  expect(await readFile(onDisk("README.md"), "utf8")).toBe("# Root readme\n");
});

test("the row menu and rename still work on a row that has been dragged", async ({ page }) => {
  await openTree(page);
  await dragAndDrop(page, treeRow(page, "package.json"), treeRow(page, "docs"));
  await expect(treeRowNames(page)).toHaveText([
    "docs",
    "guide.md",
    "package.json",
    "README.md",
    "src",
    "README.md",
  ]);

  await treeRow(page, "package.json").click({ button: "right" });
  await page.getByText("Rename", { exact: true }).click();
  const nameInput = page.getByTestId("file-explorer-name-input");
  await nameInput.fill("manifest.json");
  await nameInput.press("Enter");

  await expect(treeRowNames(page)).toHaveText([
    "docs",
    "guide.md",
    "manifest.json",
    "README.md",
    "src",
    "README.md",
  ]);
  expect(await readFile(onDisk("docs/manifest.json"), "utf8")).toBe("{}\n");
  expect(existsSync(onDisk("docs/package.json"))).toBe(false);

  const emptyArea = page.getByTestId("files-empty-area");
  const emptyAreaBounds = await emptyArea.boundingBox();
  await emptyArea.click({
    button: "right",
    position: { x: (emptyAreaBounds?.width ?? 0) / 2, y: (emptyAreaBounds?.height ?? 0) - 24 },
  });
  await expect(page.getByTestId("files-empty-area-new-file")).toBeVisible();
});
