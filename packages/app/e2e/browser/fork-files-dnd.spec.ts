import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { installDaemonWebSocketGate } from "../support/helpers/daemon-websocket-gate";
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
const LARGE_FILE_BYTES = 3 * ONE_MEBIBYTE + 17;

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
  /** The bytes themselves, or a length to fill with `patternByte`. */
  bytes: number[] | { length: number };
}

/** A byte for each offset that never repeats on a chunk boundary, so a misplaced chunk shows. */
function patternByte(index: number): number {
  return (index * 31 + (index >> 8)) % 251;
}

function patternBytes(length: number): Buffer {
  return Buffer.from(Uint8Array.from({ length }, (_, index) => patternByte(index)));
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Drops files the way a drag from the operating system's file manager delivers them. */
async function dropFromOutside(page: Page, target: Locator, files: OutsideFile[]): Promise<void> {
  const dataTransfer = await page.evaluateHandle((entries) => {
    const transfer = new DataTransfer();
    for (const entry of entries) {
      const bytes = Array.isArray(entry.bytes)
        ? new Uint8Array(entry.bytes)
        : Uint8Array.from(
            { length: entry.bytes.length },
            (_, index) => (index * 31 + (index >> 8)) % 251,
          );
      transfer.items.add(new File([bytes], entry.name));
    }
    return transfer;
  }, files);
  await target.dispatchEvent("dragenter", { dataTransfer });
  await target.dispatchEvent("dragover", { dataTransfer });
  await expect(dropHighlight(page)).toBeVisible();
  await target.dispatchEvent("drop", { dataTransfer });
  await expect(dropHighlight(page)).toHaveCount(0);
}

/**
 * Drops real paths from disk at the middle of `target`, the way the operating system's file
 * manager does. A `DataTransfer` built in the page cannot hold a folder, so this goes through the
 * browser's own drag input, which gives the page genuine directory entries.
 */
async function dropPathsFromDisk(page: Page, target: Locator, paths: string[]): Promise<void> {
  const box = await target.boundingBox();
  if (!box) {
    throw new Error("The drop target is not on screen");
  }
  const session = await page.context().newCDPSession(page);
  const drag = {
    x: Math.round(box.x + box.width / 2),
    y: Math.round(box.y + box.height / 2),
    // 1 is the copy operation.
    data: { items: [], files: paths, dragOperationsMask: 1 },
  };
  await session.send("Input.dispatchDragEvent", { type: "dragEnter", ...drag });
  await session.send("Input.dispatchDragEvent", { type: "dragOver", ...drag });
  await expect(dropHighlight(page)).toBeVisible();
  await session.send("Input.dispatchDragEvent", { type: "drop", ...drag });
  await expect(dropHighlight(page)).toHaveCount(0);
  await session.detach();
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
});

test("a file over 1 MiB dropped from outside lands intact", async ({ page }) => {
  const gate = await installDaemonWebSocketGate(page);
  const expected = patternBytes(LARGE_FILE_BYTES);
  await openTree(page);

  await dropFromOutside(page, treeRow(page, "src"), [
    { name: "huge.bin", bytes: { length: LARGE_FILE_BYTES } },
  ]);

  await expect(treeRow(page, "huge.bin")).toBeVisible({ timeout: 30_000 });
  const written = await readFile(onDisk("src/huge.bin"));
  expect(written.byteLength).toBe(LARGE_FILE_BYTES);
  expect(sha256(written)).toBe(sha256(expected));
  await expect(toast(page)).toHaveCount(0);

  await test.step("it went through the upload and the host's import request", async () => {
    expect(gate.getClientRequestCount("file.upload.request")).toBe(1);
    expect(gate.getClientRequests("plaion.fs.entry.import.request")).toMatchObject([
      { type: "plaion.fs.entry.import.request" },
    ]);
    expect(gate.getClientRequestCount("fs.file.write.request")).toBe(0);
  });

  await test.step("a second drop of the same name is refused and the file stays", async () => {
    await dropFromOutside(page, treeRow(page, "src"), [
      { name: "huge.bin", bytes: { length: ONE_MEBIBYTE + 1 } },
    ]);
    await expect(toast(page)).toHaveText('"huge.bin" already exists');
    expect(sha256(await readFile(onDisk("src/huge.bin")))).toBe(sha256(expected));
  });
});

test("a folder dropped from outside lands with everything inside it", async ({
  page,
}, testInfo) => {
  const gate = await installDaemonWebSocketGate(page);
  const outside = await mkdtemp(path.join(tmpdir(), "fork-files-folder-drop-"));
  const large = patternBytes(LARGE_FILE_BYTES);
  const manyNames = Array.from(
    { length: 130 },
    (_, index) => `item-${String(index).padStart(3, "0")}.txt`,
  );
  try {
    await mkdir(path.join(outside, "album/raw/deeper"), { recursive: true });
    await mkdir(path.join(outside, "album/empty"));
    await mkdir(path.join(outside, "album/many"));
    await writeFile(path.join(outside, "album/cover.txt"), "cover\n");
    await writeFile(path.join(outside, "album/.hidden"), "dot\n");
    await writeFile(path.join(outside, "album/raw/deeper/one.bin"), Buffer.from([0, 255, 7, 128]));
    await writeFile(path.join(outside, "album/raw/huge.bin"), large);
    await Promise.all(
      manyNames.map((name) => writeFile(path.join(outside, "album/many", name), `${name}\n`)),
    );
    await mkdir(path.join(outside, "docs"));
    await writeFile(path.join(outside, "docs/replacement.md"), "replacement\n");
    await openTree(page);

    await test.step("onto a folder: the tree shows it, opened", async () => {
      await dropPathsFromDisk(page, treeRow(page, "src"), [path.join(outside, "album")]);
      await expect(page.getByTestId("file-tree-drop-progress")).toHaveText(/^Copying \d+ of 139$/);
      await page.screenshot({ path: testInfo.outputPath("fork-files-folder-drop-progress.png") });
      await expect(treeRow(page, "cover.txt")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("file-tree-drop-progress")).toHaveCount(0);
      await expect(treeRowNames(page)).toHaveText([
        "docs",
        "src",
        "album",
        "empty",
        "many",
        "raw",
        "cover.txt",
        "nested",
        "total.ts",
        "package.json",
        "README.md",
      ]);
      await expect(toast(page)).toHaveCount(0);
    });

    await test.step("every file and folder is on disk, byte for byte", async () => {
      expect(await readFile(onDisk("src/album/cover.txt"), "utf8")).toBe("cover\n");
      expect(await readFile(onDisk("src/album/.hidden"), "utf8")).toBe("dot\n");
      expect(Array.from(await readFile(onDisk("src/album/raw/deeper/one.bin")))).toEqual([
        0, 255, 7, 128,
      ]);
      expect(await readdir(onDisk("src/album/empty"))).toEqual([]);
      expect((await readdir(onDisk("src/album/many"))).sort()).toEqual(manyNames);
      expect(await readFile(onDisk("src/album/many/item-129.txt"), "utf8")).toBe("item-129.txt\n");
      expect(sha256(await readFile(onDisk("src/album/raw/huge.bin")))).toBe(sha256(large));
    });

    await test.step("folders were created one by one, and the large file was uploaded", async () => {
      const created = gate.getClientRequests("fs.entry.create.request");
      for (const [parentPath, name] of [
        ["src", "album"],
        ["src/album", "empty"],
        ["src/album", "many"],
        ["src/album", "raw"],
        ["src/album/raw", "deeper"],
      ]) {
        expect(created).toContainEqual(
          expect.objectContaining({ kind: "directory", parentPath, name }),
        );
      }
      expect(gate.getClientRequestCount("file.upload.request")).toBe(1);
      expect(gate.getClientRequestCount("plaion.fs.entry.import.request")).toBe(1);
    });

    await test.step("a folder whose name is taken is refused and nothing is merged", async () => {
      await dropPathsFromDisk(page, page.getByTestId("files-empty-area"), [
        path.join(outside, "docs"),
      ]);
      await expect(toast(page)).toHaveText('"docs" already exists');
      expect((await readdir(onDisk("docs"))).sort()).toEqual(["README.md", "guide.md"]);
    });
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("a file over 1 MiB moves, and keeps its permissions", async ({ page }) => {
  const gate = await installDaemonWebSocketGate(page);
  const bytes = patternBytes(LARGE_FILE_BYTES);
  await writeFile(onDisk("src/big.bin"), bytes);
  await chmod(onDisk("src/big.bin"), 0o755);
  await openTree(page);
  await expandFolder(page, "src");

  await dragAndDrop(page, treeRow(page, "big.bin"), treeRow(page, "docs"));

  await expect(treeRowNames(page)).toHaveText([
    "docs",
    "big.bin",
    "guide.md",
    "README.md",
    "src",
    "nested",
    "total.ts",
    "package.json",
    "README.md",
  ]);
  expect(existsSync(onDisk("src/big.bin"))).toBe(false);
  expect(sha256(await readFile(onDisk("docs/big.bin")))).toBe(sha256(bytes));
  // Only a rename on the host keeps the mode: a file written again would be 0644.
  expect((await stat(onDisk("docs/big.bin"))).mode & 0o777).toBe(0o755);
  expect(gate.getClientRequests("plaion.fs.entry.move.request")).toMatchObject([
    { path: "src/big.bin", destinationDirectory: "docs" },
  ]);
  expect(gate.getClientRequestCount("fs.entry.create.request")).toBe(0);
  expect(gate.getClientRequestCount("fs.entry.delete.request")).toBe(0);
});

test("a folder dragged onto a folder moves with its contents and its open tab follows", async ({
  page,
}) => {
  const gate = await installDaemonWebSocketGate(page);
  await openTree(page);
  await expandFolder(page, "src");
  await expandFolder(page, "nested");
  await expect(treeRowNames(page)).toHaveText([
    "docs",
    "src",
    "nested",
    "deep.ts",
    "total.ts",
    "package.json",
    "README.md",
  ]);
  await openFileFromExplorer(page, "deep.ts");
  await expectFileTabOpen(page, "src/nested/deep.ts");

  await dragAndDrop(page, treeRow(page, "nested"), treeRow(page, "docs"));

  await test.step("the folder is under its new parent, still open", async () => {
    await expect(treeRowNames(page)).toHaveText([
      "docs",
      "nested",
      "deep.ts",
      "guide.md",
      "README.md",
      "src",
      "total.ts",
      "package.json",
      "README.md",
    ]);
    expect(await readFile(onDisk("docs/nested/deep.ts"), "utf8")).toBe(
      "export const deep = true;\n",
    );
    expect(existsSync(onDisk("src/nested"))).toBe(false);
    await expect(toast(page)).toHaveCount(0);
  });

  await test.step("the open tab now shows the file at its new path", async () => {
    const openFiles = page.getByTestId("file-explorer-open-files").filter({ visible: true });
    await expect(
      openFiles.getByTestId("file-explorer-open-file-docs/nested/deep.ts"),
    ).toBeVisible();
    await expect(openFiles.getByTestId("file-explorer-open-file-src/nested/deep.ts")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("workspace-pane-main")).toContainText(
      "export const deep = true;",
    );
  });

  await test.step("the host moved it with one request", async () => {
    expect(gate.getClientRequests("plaion.fs.entry.move.request")).toMatchObject([
      { path: "src/nested", destinationDirectory: "docs" },
    ]);
  });

  await test.step("a folder whose name is taken stays where it was", async () => {
    await mkdir(onDisk("src/nested"));
    await dragAndDrop(page, treeRow(page, "nested"), treeRow(page, "src"));
    await expect(toast(page)).toHaveText('"nested" already exists');
    expect(existsSync(onDisk("docs/nested/deep.ts"))).toBe(true);
    expect(await readdir(onDisk("src/nested"))).toEqual([]);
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
