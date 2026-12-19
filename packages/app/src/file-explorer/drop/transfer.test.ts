import { describe, expect, it } from "vitest";
import {
  copyDroppedFolder,
  MAX_DROP_FILE_BYTES,
  moveExplorerEntryOnHost,
  moveExplorerFile,
  writeDroppedFile,
  writeNewExplorerFile,
  type DroppedFile,
  type ExplorerTransferClient,
  type FolderCopyStep,
  type HostTransferClient,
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
  failCreateOf: string | null = null;
  private readonly directories = new Set<string>();

  seedFolder(path: string): void {
    this.directories.add(path);
  }

  folders(): string[] {
    return Array.from(this.directories).sort();
  }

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

  async createFileEntry(input: { parentPath: string; name: string; kind?: "file" | "directory" }) {
    const path = input.parentPath === "." ? input.name : `${input.parentPath}/${input.name}`;
    if (path === this.failCreateOf) {
      return { success: false, path: null, error: "Permission denied" };
    }
    if (this.files.has(path) || this.directories.has(path)) {
      return { success: false, path: null, error: `"${input.name}" already exists` };
    }
    if (input.kind === "directory") {
      this.directories.add(path);
    } else {
      this.seed(path, new Uint8Array());
    }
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

/**
 * The requests a Plaion host adds, over the same in-memory files. An upload is held until an
 * import names it, and every request is recorded so a test can tell which route was taken.
 */
class FakePlaionHost extends FakeHost implements HostTransferClient {
  readonly requests: string[] = [];
  private readonly uploads = new Map<string, Uint8Array>();
  failMove: string | null = null;
  failUpload: string | null = null;

  override async createFileEntry(input: {
    parentPath: string;
    name: string;
    kind?: "file" | "directory";
  }) {
    this.requests.push("create");
    return super.createFileEntry(input);
  }

  async movePlaionFileEntry(input: { path: string; destinationDirectory: string }) {
    this.requests.push("move");
    if (this.failMove) {
      return { success: false, path: null, error: this.failMove };
    }
    const name = input.path.slice(input.path.lastIndexOf("/") + 1);
    const moved =
      input.destinationDirectory === "." ? name : `${input.destinationDirectory}/${name}`;
    for (const path of this.paths()) {
      if (path === input.path || path.startsWith(`${input.path}/`)) {
        this.seed(`${moved}${path.slice(input.path.length)}`, this.read(path)!);
        await super.deleteFileEntry({ path });
      }
    }
    return { success: true, path: moved, error: null };
  }

  async uploadFile(input: { fileName: string; bytes: Uint8Array }) {
    this.requests.push("upload");
    if (this.failUpload) {
      return { file: null, error: this.failUpload };
    }
    const id = `upload-${this.uploads.size + 1}`;
    this.uploads.set(id, input.bytes);
    return { file: { id }, error: null };
  }

  async importPlaionUploadedFile(input: { directory: string; name: string; uploadId: string }) {
    this.requests.push("import");
    const bytes = this.uploads.get(input.uploadId);
    this.uploads.delete(input.uploadId);
    const path = input.directory === "." ? input.name : `${input.directory}/${input.name}`;
    if (!bytes) {
      return { success: false, path: null, error: "Unknown upload" };
    }
    if (this.read(path)) {
      return { success: false, path: null, error: `"${input.name}" already exists` };
    }
    this.seed(path, bytes);
    return { success: true, path, error: null };
  }
}

describe("moveExplorerEntryOnHost", () => {
  it("moves a file over the write limit with one request", async () => {
    const host = new FakePlaionHost();
    const bytes = new Uint8Array(MAX_DROP_FILE_BYTES + 1).fill(7);
    host.seed("video.mp4", bytes);

    const result = await moveExplorerEntryOnHost(host, {
      cwd: CWD,
      path: "video.mp4",
      directory: "assets",
    });

    expect(result).toEqual({ status: "ok", path: "assets/video.mp4" });
    expect(host.paths()).toEqual(["assets/video.mp4"]);
    expect(host.read("assets/video.mp4")).toEqual(bytes);
    expect(host.requests).toEqual(["move"]);
  });

  it("moves a folder with what is in it", async () => {
    const host = new FakePlaionHost();
    host.seed("src/nested/deep.ts", text("deep"));
    host.seed("src/nested/a/b.ts", text("b"));
    host.seed("src/total.ts", text("total"));

    const result = await moveExplorerEntryOnHost(host, {
      cwd: CWD,
      path: "src/nested",
      directory: "docs",
    });

    expect(result).toEqual({ status: "ok", path: "docs/nested" });
    expect(host.paths()).toEqual(["docs/nested/a/b.ts", "docs/nested/deep.ts", "src/total.ts"]);
  });

  it("reports the host's refusal and a lost connection as errors", async () => {
    const host = new FakePlaionHost();
    host.seed("README.md", text("readme"));
    host.failMove = '"README.md" already exists';

    expect(
      await moveExplorerEntryOnHost(host, { cwd: CWD, path: "README.md", directory: "docs" }),
    ).toEqual({ status: "error", error: '"README.md" already exists' });
    expect(
      await moveExplorerEntryOnHost(
        {
          movePlaionFileEntry: async () => {
            throw new Error("Transport not connected");
          },
        },
        { cwd: CWD, path: "README.md", directory: "docs" },
      ),
    ).toEqual({ status: "error", error: "Transport not connected" });
    expect(host.paths()).toEqual(["README.md"]);
  });
});

describe("writeDroppedFile", () => {
  function dropped(name: string, bytes: Uint8Array): DroppedFile {
    return {
      name,
      size: bytes.byteLength,
      mimeType: "",
      readBytes: async () => bytes,
    };
  }

  const small = Uint8Array.from({ length: 256 }, (_, index) => index);
  const large = new Uint8Array(MAX_DROP_FILE_BYTES + 1).fill(9);

  it.each([true, false])(
    "writes a file within the limit through the write request (hostImports: %s)",
    async (hostImports) => {
      const host = new FakePlaionHost();

      const result = await writeDroppedFile(host, {
        cwd: CWD,
        directory: "assets",
        file: dropped("logo.bin", small),
        hostImports,
      });

      expect(result).toEqual({ status: "ok", path: "assets/logo.bin" });
      expect(host.read("assets/logo.bin")).toEqual(small);
      expect(host.requests).toEqual(["create"]);
    },
  );

  it("uploads a file over the limit and has the host place it, when the host can", async () => {
    const host = new FakePlaionHost();

    const result = await writeDroppedFile(host, {
      cwd: CWD,
      directory: "assets",
      file: dropped("video.mp4", large),
      hostImports: true,
    });

    expect(result).toEqual({ status: "ok", path: "assets/video.mp4" });
    expect(host.read("assets/video.mp4")).toEqual(large);
    expect(host.requests).toEqual(["upload", "import"]);
  });

  it("refuses a file over the limit without sending anything, when the host cannot", async () => {
    const host = new FakePlaionHost();
    let read = false;

    const result = await writeDroppedFile(host, {
      cwd: CWD,
      directory: "assets",
      file: {
        ...dropped("video.mp4", large),
        readBytes: async () => {
          read = true;
          return large;
        },
      },
      hostImports: false,
    });

    expect(result).toEqual({ status: "too-large" });
    expect(host.requests).toEqual([]);
    expect(host.paths()).toEqual([]);
    expect(read).toBe(false);
  });

  it("leaves an entry that already has the name of a large file untouched", async () => {
    const host = new FakePlaionHost();
    host.seed("assets/video.mp4", text("mine"));

    const result = await writeDroppedFile(host, {
      cwd: CWD,
      directory: "assets",
      file: dropped("video.mp4", large),
      hostImports: true,
    });

    expect(result).toEqual({ status: "error", error: '"video.mp4" already exists' });
    expect(host.read("assets/video.mp4")).toEqual(text("mine"));
  });

  it("reports a failed upload and does not ask for an import", async () => {
    const host = new FakePlaionHost();
    host.failUpload = "Upload size mismatch";

    const result = await writeDroppedFile(host, {
      cwd: CWD,
      directory: "assets",
      file: dropped("video.mp4", large),
      hostImports: true,
    });

    expect(result).toEqual({ status: "error", error: "Upload size mismatch" });
    expect(host.requests).toEqual(["upload"]);
  });
});

describe("copyDroppedFolder", () => {
  function file(relativePath: string, bytes: Uint8Array): FolderCopyStep {
    return {
      relativePath,
      kind: "file",
      file: {
        name: relativePath.slice(relativePath.lastIndexOf("/") + 1),
        size: bytes.byteLength,
        mimeType: "",
        readBytes: async () => bytes,
      },
    };
  }

  function folder(relativePath: string): FolderCopyStep {
    return { relativePath, kind: "directory" };
  }

  const large = new Uint8Array(MAX_DROP_FILE_BYTES + 1).fill(9);
  const photos: FolderCopyStep[] = [
    folder("photos"),
    file("photos/.hidden", text("dot")),
    folder("photos/empty"),
    folder("photos/raw"),
    file("photos/raw/one.bin", text("one")),
    file("photos/two.txt", text("two")),
  ];

  it("recreates the folder with its nested files, hidden files and empty folders", async () => {
    const host = new FakePlaionHost();
    host.seedFolder("assets");
    const progress: number[] = [];

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: "assets",
      steps: photos,
      hostImports: false,
      onStep: (done) => progress.push(done),
    });

    expect(result).toEqual({ status: "ok", path: "assets/photos", tooLarge: [] });
    expect(host.folders()).toEqual([
      "assets",
      "assets/photos",
      "assets/photos/empty",
      "assets/photos/raw",
    ]);
    expect(host.paths()).toEqual([
      "assets/photos/.hidden",
      "assets/photos/raw/one.bin",
      "assets/photos/two.txt",
    ]);
    expect(host.read("assets/photos/raw/one.bin")).toEqual(text("one"));
    expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("lands in the workspace root", async () => {
    const host = new FakePlaionHost();

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: photos,
      hostImports: false,
    });

    expect(result).toEqual({ status: "ok", path: "photos", tooLarge: [] });
    expect(host.read("photos/raw/one.bin")).toEqual(text("one"));
  });

  it("refuses a folder whose name is taken and changes nothing", async () => {
    const host = new FakePlaionHost();
    host.seedFolder("photos");
    host.seed("photos/mine.txt", text("mine"));

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: photos,
      hostImports: true,
    });

    expect(result).toEqual({ status: "refused", error: '"photos" already exists' });
    expect(host.folders()).toEqual(["photos"]);
    expect(host.paths()).toEqual(["photos/mine.txt"]);
    expect(host.requests).toEqual(["create"]);
  });

  it("refuses a folder whose name is taken by a file", async () => {
    const host = new FakePlaionHost();
    host.seed("photos", text("a file"));

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: photos,
      hostImports: true,
    });

    expect(result).toEqual({ status: "refused", error: '"photos" already exists' });
    expect(host.read("photos")).toEqual(text("a file"));
    expect(host.folders()).toEqual([]);
  });

  it("sends a file over the limit through the upload when the host imports", async () => {
    const host = new FakePlaionHost();

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: [folder("clips"), file("clips/video.mp4", large), file("clips/note.txt", text("n"))],
      hostImports: true,
    });

    expect(result).toEqual({ status: "ok", path: "clips", tooLarge: [] });
    expect(host.read("clips/video.mp4")).toEqual(large);
    expect(host.requests).toEqual(["create", "upload", "import", "create"]);
  });

  it("skips a file over the limit on a host that cannot import and copies the rest", async () => {
    const host = new FakePlaionHost();

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: [folder("clips"), file("clips/video.mp4", large), file("clips/note.txt", text("n"))],
      hostImports: false,
    });

    expect(result).toEqual({ status: "ok", path: "clips", tooLarge: ["clips/video.mp4"] });
    expect(host.paths()).toEqual(["clips/note.txt"]);
  });

  it("stops at a failed step, keeps what was written, and counts what was not copied", async () => {
    const host = new FakePlaionHost();
    host.failCreateOf = "photos/raw";

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: photos,
      hostImports: false,
    });

    expect(result).toEqual({
      status: "stopped",
      path: "photos",
      tooLarge: [],
      failedPath: "photos/raw",
      error: "Permission denied",
      notCopied: 3,
    });
    expect(host.folders()).toEqual(["photos", "photos/empty"]);
    expect(host.paths()).toEqual(["photos/.hidden"]);
  });

  it("stops when a file inside fails to write", async () => {
    const host = new FakePlaionHost();
    host.failWrites = "Disk full";

    const result = await copyDroppedFolder(host, {
      cwd: CWD,
      directory: ".",
      steps: [folder("docs"), file("docs/a.txt", text("a")), file("docs/b.txt", text("b"))],
      hostImports: false,
    });

    expect(result).toMatchObject({
      status: "stopped",
      path: "docs",
      failedPath: "docs/a.txt",
      error: "Disk full",
      notCopied: 2,
    });
    expect(host.folders()).toEqual(["docs"]);
    expect(host.paths()).toEqual([]);
  });
});
