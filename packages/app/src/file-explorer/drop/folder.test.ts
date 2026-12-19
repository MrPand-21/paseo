import { describe, expect, it } from "vitest";
import { planFolderDrop, readDroppedTree, type DroppedNode } from "./folder";

type FakeTree = string | { [name: string]: FakeTree };

interface FakeReads {
  /** The size of each `readEntries` batch, as a browser caps it. */
  batchSize: number;
  calls: number;
  failOn?: string;
}

/** A `FileSystemEntry` as a drop hands it over: callback readers, children in batches. */
function fakeEntry(name: string, tree: FakeTree, reads: FakeReads): FileSystemEntry {
  if (typeof tree === "string") {
    return {
      name,
      isFile: true,
      isDirectory: false,
      file: (resolve: (file: File) => void) => resolve(new File([tree], name)),
    } as unknown as FileSystemEntry;
  }
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      const children = Object.entries(tree).map(([childName, child]) =>
        fakeEntry(childName, child, reads),
      );
      let offset = 0;
      return {
        readEntries: (
          resolve: (batch: FileSystemEntry[]) => void,
          reject: (cause: Error) => void,
        ) => {
          reads.calls += 1;
          if (reads.failOn === name) {
            reject(new Error("The folder could not be read"));
            return;
          }
          const batch = children.slice(offset, offset + reads.batchSize);
          offset += batch.length;
          queueMicrotask(() => resolve(batch));
        },
      };
    },
  } as unknown as FileSystemEntry;
}

function shape(node: DroppedNode): FakeTree | null {
  return node.kind === "file"
    ? null
    : Object.fromEntries(node.children.map((child) => [child.name, shape(child) ?? "file"]));
}

function names(nodes: readonly DroppedNode[]): string[] {
  return nodes.map((node) => node.name);
}

describe("readDroppedTree", () => {
  it("reads nested folders, hidden files and empty folders", async () => {
    const reads: FakeReads = { batchSize: 100, calls: 0 };
    const entry = fakeEntry(
      "photos",
      { raw: { "one.bin": "one" }, empty: {}, ".hidden": "dot", "two.txt": "two" },
      reads,
    );

    const result = await readDroppedTree([entry]);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") {
      return;
    }
    expect(result.entryCount).toBe(6);
    expect(names(result.nodes)).toEqual(["photos"]);
    expect(shape(result.nodes[0])).toEqual({
      ".hidden": "file",
      empty: {},
      raw: { "one.bin": "file" },
      "two.txt": "file",
    });
    const raw = result.nodes[0];
    const file =
      raw.kind === "directory" ? raw.children.find((child) => child.name === "two.txt") : null;
    expect(file?.kind === "file" ? await file.file.text() : null).toBe("two");
  });

  it("keeps reading a folder until a batch comes back empty", async () => {
    const reads: FakeReads = { batchSize: 100, calls: 0 };
    const children = Object.fromEntries(
      Array.from({ length: 250 }, (_, index) => [
        `file-${String(index).padStart(3, "0")}.txt`,
        "x",
      ]),
    );

    const result = await readDroppedTree([fakeEntry("many", children, reads)]);

    expect(result.status).toBe("ok");
    if (result.status !== "ok" || result.nodes[0].kind !== "directory") {
      return;
    }
    expect(result.nodes[0].children).toHaveLength(250);
    expect(result.nodes[0].children.at(-1)?.name).toBe("file-249.txt");
    expect(result.entryCount).toBe(251);
    // Three batches of children (100, 100, 50) and the empty one that ends the folder.
    expect(reads.calls).toBe(4);
  });

  it("counts every file and folder of every dropped folder against the limit", async () => {
    const reads: FakeReads = { batchSize: 100, calls: 0 };
    const first = fakeEntry("a", { "1.txt": "1", "2.txt": "2" }, reads);
    const second = fakeEntry("b", { inner: { "3.txt": "3" } }, reads);

    expect(await readDroppedTree([first, second], 6)).toMatchObject({
      status: "ok",
      entryCount: 6,
    });
    expect(await readDroppedTree([first, second], 5)).toEqual({ status: "too-many" });
  });

  it("stops reading once the limit is passed", async () => {
    const reads: FakeReads = { batchSize: 100, calls: 0 };
    const deep = fakeEntry(
      "big",
      { "a.txt": "a", "b.txt": "b", "c.txt": "c", later: { more: { "d.txt": "d" } } },
      reads,
    );

    expect(await readDroppedTree([deep], 3)).toEqual({ status: "too-many" });
    // Only the top folder was listed; the folders after the limit were never opened.
    expect(reads.calls).toBe(2);
  });

  it("fails when a folder cannot be read", async () => {
    const reads: FakeReads = { batchSize: 100, calls: 0, failOn: "locked" };
    const entry = fakeEntry("photos", { locked: { "a.txt": "a" } }, reads);

    await expect(readDroppedTree([entry])).rejects.toThrow("The folder could not be read");
  });
});

describe("planFolderDrop", () => {
  it("lists each folder ahead of everything inside it", async () => {
    const reads: FakeReads = { batchSize: 2, calls: 0 };
    const entry = fakeEntry(
      "photos",
      { raw: { deeper: { "one.bin": "one" } }, empty: {}, ".hidden": "dot", "two.txt": "two" },
      reads,
    );
    const result = await readDroppedTree([entry]);
    if (result.status !== "ok" || result.nodes[0].kind !== "directory") {
      throw new Error("expected a folder");
    }

    const steps = planFolderDrop(result.nodes[0]);

    expect(steps.map((step) => [step.relativePath, step.kind])).toEqual([
      ["photos", "directory"],
      ["photos/.hidden", "file"],
      ["photos/empty", "directory"],
      ["photos/raw", "directory"],
      ["photos/raw/deeper", "directory"],
      ["photos/raw/deeper/one.bin", "file"],
      ["photos/two.txt", "file"],
    ]);
    const seen = new Set<string>(["."]);
    for (const step of steps) {
      const slash = step.relativePath.lastIndexOf("/");
      expect(seen.has(slash < 0 ? "." : step.relativePath.slice(0, slash))).toBe(true);
      seen.add(step.relativePath);
    }
    const hidden = steps[1];
    expect(hidden.kind === "file" ? hidden.file.name : null).toBe(".hidden");
    expect(hidden.kind === "file" ? await hidden.file.readBytes() : null).toEqual(
      new TextEncoder().encode("dot"),
    );
  });
});
