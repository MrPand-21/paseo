// POSIX-only: symlink and permission fixtures
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isPlatform } from "../../test-utils/platform.js";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { importPlaionUpload, movePlaionEntry } from "./files.js";

const UPLOAD_ID = "upload_00000000-0000-4000-8000-000000000000";

describe.skipIf(isPlatform("win32"))("plaion file requests", () => {
  let root: string;
  let outside: string;

  beforeEach(async () => {
    root = await createTempDir("plaion-files-");
    outside = await createTempDir("plaion-files-outside-");
    await mkdir(path.join(root, "dest"));
  });

  afterEach(async () => {
    await removeTempDir(root);
    await removeTempDir(outside);
  });

  const inRoot = (...segments: string[]) => path.join(root, ...segments);

  async function tree(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { recursive: true });
    return entries.map((entry) => entry.split(path.sep).join("/")).sort();
  }

  describe("move", () => {
    it("moves a file into another folder", async () => {
      await writeFile(inRoot("note.txt"), "hello");

      const result = await movePlaionEntry({
        root,
        relativePath: "note.txt",
        destinationDirectory: "dest",
      });

      expect(result).toEqual({ status: "ok", path: "dest/note.txt" });
      expect(await readFile(inRoot("dest", "note.txt"), "utf-8")).toBe("hello");
      expect(await tree(root)).toEqual(["dest", "dest/note.txt"]);
    });

    it("moves a nested file to the workspace root", async () => {
      await writeFile(inRoot("dest", "note.txt"), "hello");

      const result = await movePlaionEntry({
        root,
        relativePath: "dest/note.txt",
        destinationDirectory: ".",
      });

      expect(result).toEqual({ status: "ok", path: "note.txt" });
      expect(await tree(root)).toEqual(["dest", "note.txt"]);
    });

    it("moves a folder with everything in it", async () => {
      await mkdir(inRoot("pkg", "src", "deep"), { recursive: true });
      await writeFile(inRoot("pkg", "readme.md"), "# pkg");
      await writeFile(inRoot("pkg", "src", "deep", "leaf.ts"), "export {};");

      const result = await movePlaionEntry({
        root,
        relativePath: "pkg",
        destinationDirectory: "dest",
      });

      expect(result).toEqual({ status: "ok", path: "dest/pkg" });
      expect(await tree(root)).toEqual([
        "dest",
        "dest/pkg",
        "dest/pkg/readme.md",
        "dest/pkg/src",
        "dest/pkg/src/deep",
        "dest/pkg/src/deep/leaf.ts",
      ]);
      expect(await readFile(inRoot("dest", "pkg", "src", "deep", "leaf.ts"), "utf-8")).toBe(
        "export {};",
      );
    });

    it("keeps the executable bit", async () => {
      await writeFile(inRoot("run.sh"), "#!/bin/sh\n");
      await chmod(inRoot("run.sh"), 0o755);

      await movePlaionEntry({ root, relativePath: "run.sh", destinationDirectory: "dest" });

      expect((await lstat(inRoot("dest", "run.sh"))).mode & 0o777).toBe(0o755);
    });

    it("moves a symlink as a link", async () => {
      await writeFile(inRoot("target.txt"), "target");
      await symlink(inRoot("target.txt"), inRoot("link.txt"));

      const result = await movePlaionEntry({
        root,
        relativePath: "link.txt",
        destinationDirectory: "dest",
      });

      expect(result).toEqual({ status: "ok", path: "dest/link.txt" });
      expect((await lstat(inRoot("dest", "link.txt"))).isSymbolicLink()).toBe(true);
      expect(await readlink(inRoot("dest", "link.txt"))).toBe(inRoot("target.txt"));
      expect(await readFile(inRoot("target.txt"), "utf-8")).toBe("target");
    });

    it("refuses a name that is taken and changes nothing", async () => {
      await writeFile(inRoot("note.txt"), "moving");
      await writeFile(inRoot("dest", "note.txt"), "already here");

      const result = await movePlaionEntry({
        root,
        relativePath: "note.txt",
        destinationDirectory: "dest",
      });

      expect(result).toEqual({ status: "error", error: '"note.txt" already exists' });
      expect(await readFile(inRoot("note.txt"), "utf-8")).toBe("moving");
      expect(await readFile(inRoot("dest", "note.txt"), "utf-8")).toBe("already here");
    });

    it("refuses a folder whose name is taken by an empty folder", async () => {
      await mkdir(inRoot("pkg"));
      await writeFile(inRoot("pkg", "a.txt"), "a");
      await mkdir(inRoot("dest", "pkg"));

      const result = await movePlaionEntry({
        root,
        relativePath: "pkg",
        destinationDirectory: "dest",
      });

      expect(result).toEqual({ status: "error", error: '"pkg" already exists' });
      expect(await tree(root)).toEqual(["dest", "dest/pkg", "pkg", "pkg/a.txt"]);
    });

    it.each([
      ["itself", "pkg"],
      ["a folder inside it", "pkg/inner"],
    ])("refuses moving a folder into %s", async (_label, destinationDirectory) => {
      await mkdir(inRoot("pkg", "inner"), { recursive: true });

      const result = await movePlaionEntry({ root, relativePath: "pkg", destinationDirectory });

      expect(result).toEqual({ status: "error", error: "Cannot move a folder into itself" });
      expect(await tree(root)).toEqual(["dest", "pkg", "pkg/inner"]);
    });

    it("refuses moving a folder into itself through a symlink", async () => {
      await mkdir(inRoot("pkg", "inner"), { recursive: true });
      await symlink(inRoot("pkg", "inner"), inRoot("shortcut"));

      const result = await movePlaionEntry({
        root,
        relativePath: "pkg",
        destinationDirectory: "shortcut",
      });

      expect(result).toEqual({ status: "error", error: "Cannot move a folder into itself" });
    });

    it("leaves an entry that is already in the folder", async () => {
      await writeFile(inRoot("dest", "note.txt"), "hello");

      const result = await movePlaionEntry({
        root,
        relativePath: "dest/note.txt",
        destinationDirectory: "dest",
      });

      expect(result).toEqual({ status: "ok", path: "dest/note.txt" });
      expect(await readFile(inRoot("dest", "note.txt"), "utf-8")).toBe("hello");
    });

    it("refuses a destination outside the workspace", async () => {
      await writeFile(inRoot("note.txt"), "hello");

      for (const destinationDirectory of ["..", outside, "dest/../.."]) {
        const result = await movePlaionEntry({
          root,
          relativePath: "note.txt",
          destinationDirectory,
        });
        expect(result).toEqual({
          status: "error",
          error: "Access outside of workspace is not allowed",
        });
      }
      expect(await tree(root)).toEqual(["dest", "note.txt"]);
      expect(await tree(outside)).toEqual([]);
    });

    it("refuses a destination that is a symlink out of the workspace", async () => {
      await writeFile(inRoot("note.txt"), "hello");
      await symlink(outside, inRoot("escape"));

      const result = await movePlaionEntry({
        root,
        relativePath: "note.txt",
        destinationDirectory: "escape",
      });

      expect(result).toEqual({
        status: "error",
        error: "Access outside of workspace is not allowed",
      });
      expect(await tree(outside)).toEqual([]);
    });

    it("refuses a source outside the workspace", async () => {
      await writeFile(path.join(outside, "secret.txt"), "secret");

      const result = await movePlaionEntry({
        root,
        relativePath: path.join(outside, "secret.txt"),
        destinationDirectory: "dest",
      });

      expect(result).toEqual({
        status: "error",
        error: "Access outside of workspace is not allowed",
      });
      expect(await tree(outside)).toEqual(["secret.txt"]);
    });

    it("refuses the workspace root, a file destination, and a missing source", async () => {
      await writeFile(inRoot("note.txt"), "hello");
      await writeFile(inRoot("other.txt"), "other");

      expect(
        await movePlaionEntry({ root, relativePath: ".", destinationDirectory: "dest" }),
      ).toEqual({ status: "error", error: "Cannot move the workspace root" });
      expect(
        await movePlaionEntry({
          root,
          relativePath: "note.txt",
          destinationDirectory: "other.txt",
        }),
      ).toEqual({ status: "error", error: "Destination is not a folder" });
      expect(
        await movePlaionEntry({ root, relativePath: "gone.txt", destinationDirectory: "dest" }),
      ).toEqual({ status: "error", error: "File or folder no longer exists" });
    });
  });

  describe("import", () => {
    let paseoHome: string;

    beforeEach(async () => {
      paseoHome = path.join(outside, "home");
      await mkdir(path.join(paseoHome, "uploads", UPLOAD_ID), { recursive: true });
    });

    const uploadPath = (...segments: string[]) =>
      path.join(paseoHome, "uploads", UPLOAD_ID, ...segments);

    it("places an upload of any size in a workspace folder and removes the upload", async () => {
      const bytes = Buffer.alloc(3 * 1024 * 1024, 7);
      await writeFile(uploadPath("sanitized_name.bin"), bytes);

      const result = await importPlaionUpload({
        root,
        directory: "dest",
        name: "big file.bin",
        uploadId: UPLOAD_ID,
        paseoHome,
      });

      expect(result).toEqual({ status: "ok", path: "dest/big file.bin" });
      expect((await readFile(inRoot("dest", "big file.bin"))).equals(bytes)).toBe(true);
      expect(await readdir(path.join(paseoHome, "uploads"))).toEqual([]);
    });

    it("refuses a name that is taken, keeps the entry, and removes the upload", async () => {
      await writeFile(uploadPath("note.txt"), "new");
      await writeFile(inRoot("dest", "note.txt"), "already here");

      const result = await importPlaionUpload({
        root,
        directory: "dest",
        name: "note.txt",
        uploadId: UPLOAD_ID,
        paseoHome,
      });

      expect(result).toEqual({ status: "error", error: '"note.txt" already exists' });
      expect(await readFile(inRoot("dest", "note.txt"), "utf-8")).toBe("already here");
      expect(await readdir(path.join(paseoHome, "uploads"))).toEqual([]);
    });

    it("refuses a folder outside the workspace and a name with a path in it", async () => {
      for (const target of [
        { directory: "..", name: "note.txt", error: "Access outside of workspace is not allowed" },
        { directory: "dest", name: "../note.txt", error: "Name cannot contain path separators" },
        { directory: "dest", name: "..", error: "Invalid name" },
      ]) {
        await mkdir(uploadPath(), { recursive: true });
        await writeFile(uploadPath("note.txt"), "new");
        const result = await importPlaionUpload({
          root,
          directory: target.directory,
          name: target.name,
          uploadId: UPLOAD_ID,
          paseoHome,
        });
        expect(result).toEqual({ status: "error", error: target.error });
      }
      expect(await tree(root)).toEqual(["dest"]);
    });

    it("refuses an upload id that is not one, and touches nothing outside the uploads", async () => {
      await writeFile(path.join(outside, "secret.txt"), "secret");

      for (const uploadId of ["..", "../..", "upload_../../..", "upload_missing"]) {
        const result = await importPlaionUpload({
          root,
          directory: "dest",
          name: "note.txt",
          uploadId,
          paseoHome,
        });
        expect(result).toEqual({ status: "error", error: "Unknown upload" });
      }
      expect(await readFile(path.join(outside, "secret.txt"), "utf-8")).toBe("secret");
      expect(await tree(root)).toEqual(["dest"]);
    });

    it("refuses an upload that is a symlink", async () => {
      await writeFile(path.join(outside, "secret.txt"), "secret");
      await symlink(path.join(outside, "secret.txt"), uploadPath("note.txt"));

      const result = await importPlaionUpload({
        root,
        directory: "dest",
        name: "note.txt",
        uploadId: UPLOAD_ID,
        paseoHome,
      });

      expect(result).toEqual({ status: "error", error: "Unknown upload" });
      expect(await tree(root)).toEqual(["dest"]);
    });
  });
});
