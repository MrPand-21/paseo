import { describe, expect, it } from "vitest";
import {
  MAX_DROP_FILE_BYTES,
  moveExplorerFile,
  writeNewExplorerFile,
  type ExplorerTransferClient,
} from "./transfer";

const CWD = "/repo";

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/**
 * An in-memory host with the daemon's rules: creating is exclusive, a write needs the file to
 * exist and names the version it replaces, and a write over the size limit is an error.
 */
class FakeHost implements ExplorerTransferClient {
  private readonly files = new Map<string, { bytes: Uint8Array; version: number }>();
  private version = 0;
  /** Runs once, just before the next write lands. */
  beforeNextWrite: (() => void) | null = null;
  failWrites: string | null = null;
  failDeletesOf: string | null = null;

  seed(path: string, bytes: Uint8Array): void {
    this.version += 1;
    this.files.set(path, { bytes, version: this.version });
  }

  read(path: string): Uint8Array | null {
    return this.files.get(path)?.bytes ?? null;
  }

  paths(): string[] {
    return Array.from(this.files.keys()).sort();
  }

  async createFileEntry(input: { parentPath: string; name: string }) {
    const path = input.parentPath === "." ? input.name : `${input.parentPath}/${input.name}`;
    if (this.files.has(path)) {
      return { success: false, path: null, error: `"${input.name}" already exists` };
    }
    this.seed(path, new Uint8Array());
    return { success: true, path, error: null };
  }

  async deleteFileEntry(input: { path: string }) {
    if (input.path === this.failDeletesOf) {
      return { success: false, error: "Permission denied" };
    }
    if (!this.files.delete(input.path)) {
      return { success: false, error: "File or folder no longer exists" };
    }
    return { success: true, error: null };
  }

  async readFile(_cwd: string, path: string, _requestId?: string, maxBytes?: number) {
    const file = this.files.get(path);
    if (!file) {
      throw new Error("File unavailable.");
    }
    if (maxBytes && file.bytes.byteLength > maxBytes) {
      throw new Error("File is too large to display");
    }
    return {
      bytes: file.bytes,
      modifiedAt: `modified-${file.version}`,
      revision: `revision-${file.version}`,
    };
  }

  async writeFile(input: {
    path: string;
    content: string;
    contentEncoding?: "utf-8" | "base64";
    expectedRevision?: string;
  }) {
    this.beforeNextWrite?.();
    this.beforeNextWrite = null;
    if (this.failWrites) {
      return { status: "error" as const, error: this.failWrites };
    }
    const file = this.files.get(input.path);
    if (!file || input.expectedRevision !== `revision-${file.version}`) {
      return { status: "conflict" as const };
    }
    if (input.contentEncoding !== "base64") {
      throw new Error("The fake host expects byte writes");
    }
    this.seed(
      input.path,
      Uint8Array.from(atob(input.content), (char) => char.charCodeAt(0)),
    );
    return { status: "written" as const };
  }
}

describe("writeNewExplorerFile", () => {
  it("writes the bytes to a new file in the folder", async () => {
    const host = new FakeHost();
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);

    const result = await writeNewExplorerFile(host, {
      cwd: CWD,
      directory: "assets",
      name: "logo.bin",
      bytes,
    });

    expect(result).toEqual({ status: "ok", path: "assets/logo.bin" });
    expect(host.read("assets/logo.bin")).toEqual(bytes);
  });

  it("creates an empty file for an empty drop", async () => {
    const host = new FakeHost();

    const result = await writeNewExplorerFile(host, {
      cwd: CWD,
      directory: ".",
      name: ".gitkeep",
      bytes: new Uint8Array(),
    });

    expect(result).toEqual({ status: "ok", path: ".gitkeep" });
    expect(host.read(".gitkeep")).toEqual(new Uint8Array());
  });

  it("leaves an entry that already has the name untouched", async () => {
    const host = new FakeHost();
    host.seed("docs/notes.txt", text("mine"));

    const result = await writeNewExplorerFile(host, {
      cwd: CWD,
      directory: "docs",
      name: "notes.txt",
      bytes: text("theirs"),
    });

    expect(result).toEqual({ status: "error", error: '"notes.txt" already exists' });
    expect(host.read("docs/notes.txt")).toEqual(text("mine"));
  });

  it("creates nothing for a file over the size limit", async () => {
    const host = new FakeHost();

    const result = await writeNewExplorerFile(host, {
      cwd: CWD,
      directory: ".",
      name: "big.bin",
      bytes: new Uint8Array(MAX_DROP_FILE_BYTES + 1),
    });

    expect(result).toEqual({ status: "too-large" });
    expect(host.paths()).toEqual([]);
  });

  it("removes the empty file it created when the host refuses the write", async () => {
    const host = new FakeHost();
    host.failWrites = "Disk full";

    const result = await writeNewExplorerFile(host, {
      cwd: CWD,
      directory: ".",
      name: "notes.txt",
      bytes: text("hello"),
    });

    expect(result).toEqual({ status: "error", error: "Disk full" });
    expect(host.paths()).toEqual([]);
  });

  it("leaves the new file alone when something else wrote it first", async () => {
    const host = new FakeHost();
    host.beforeNextWrite = () => host.seed("notes.txt", text("an agent got here first"));

    const result = await writeNewExplorerFile(host, {
      cwd: CWD,
      directory: ".",
      name: "notes.txt",
      bytes: text("hello"),
    });

    expect(result).toEqual({ status: "error", error: null });
    expect(host.read("notes.txt")).toEqual(text("an agent got here first"));
  });
});

describe("moveExplorerFile", () => {
  it("puts the same bytes in the target folder and removes the original", async () => {
    const host = new FakeHost();
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => 255 - index);
    host.seed("src/app/layout.tsx", bytes);

    const result = await moveExplorerFile(host, {
      cwd: CWD,
      path: "src/app/layout.tsx",
      directory: "src/ui",
    });

    expect(result).toEqual({ status: "ok", path: "src/ui/layout.tsx" });
    expect(host.paths()).toEqual(["src/ui/layout.tsx"]);
    expect(host.read("src/ui/layout.tsx")).toEqual(bytes);
  });

  it("moves a nested file to the workspace root", async () => {
    const host = new FakeHost();
    host.seed("src/total.ts", text("export const total = 1;\n"));

    const result = await moveExplorerFile(host, { cwd: CWD, path: "src/total.ts", directory: "." });

    expect(result).toEqual({ status: "ok", path: "total.ts" });
    expect(host.paths()).toEqual(["total.ts"]);
  });

  it("changes nothing when the file is already in the target folder", async () => {
    const host = new FakeHost();
    host.seed("src/total.ts", text("one"));

    const result = await moveExplorerFile(host, {
      cwd: CWD,
      path: "src/total.ts",
      directory: "src",
    });

    expect(result).toEqual({ status: "ok", path: "src/total.ts" });
    expect(host.read("src/total.ts")).toEqual(text("one"));
  });

  it("keeps both files as they were when the target folder has the name", async () => {
    const host = new FakeHost();
    host.seed("README.md", text("root readme"));
    host.seed("docs/README.md", text("docs readme"));

    const result = await moveExplorerFile(host, { cwd: CWD, path: "README.md", directory: "docs" });

    expect(result).toEqual({ status: "error", error: '"README.md" already exists' });
    expect(host.read("README.md")).toEqual(text("root readme"));
    expect(host.read("docs/README.md")).toEqual(text("docs readme"));
  });

  it("leaves a file over the size limit where it is", async () => {
    const host = new FakeHost();
    host.seed("big.bin", new Uint8Array(MAX_DROP_FILE_BYTES + 1));

    const result = await moveExplorerFile(host, { cwd: CWD, path: "big.bin", directory: "docs" });

    expect(result).toEqual({ status: "error", error: "File is too large to display" });
    expect(host.paths()).toEqual(["big.bin"]);
  });

  it("keeps the original and takes the copy back when the original changes mid-move", async () => {
    const host = new FakeHost();
    host.seed("notes.txt", text("first draft"));
    host.beforeNextWrite = () => host.seed("notes.txt", text("second draft"));

    const result = await moveExplorerFile(host, { cwd: CWD, path: "notes.txt", directory: "docs" });

    expect(result).toEqual({ status: "source-changed" });
    expect(host.paths()).toEqual(["notes.txt"]);
    expect(host.read("notes.txt")).toEqual(text("second draft"));
  });

  it("takes the copy back when the original cannot be removed", async () => {
    const host = new FakeHost();
    host.seed("notes.txt", text("locked"));
    host.failDeletesOf = "notes.txt";

    const result = await moveExplorerFile(host, { cwd: CWD, path: "notes.txt", directory: "docs" });

    expect(result).toEqual({ status: "error", error: "Permission denied" });
    expect(host.paths()).toEqual(["notes.txt"]);
    expect(host.read("notes.txt")).toEqual(text("locked"));
  });
});
