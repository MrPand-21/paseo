import { joinExplorerPath } from "./plan";
import type { DroppedFile, FolderCopyStep } from "./transfer";

/** A drop with more files and folders than this is refused whole. */
export const MAX_DROP_ENTRIES = 2000;

/** A folder dragged in from outside the app, as read from the drop. */
export type DroppedNode =
  | { name: string; kind: "directory"; children: DroppedNode[] }
  | { name: string; kind: "file"; file: File };

export type DroppedDirectory = Extract<DroppedNode, { kind: "directory" }>;

export type DroppedTreeResult =
  | { status: "ok"; nodes: DroppedNode[]; entryCount: number }
  | { status: "too-many" };

export function droppedFileOf(file: File): DroppedFile {
  return {
    name: file.name,
    size: file.size,
    mimeType: file.type,
    readBytes: async () => new Uint8Array(await file.arrayBuffer()),
  };
}

class TooManyEntries extends Error {}

function readAllChildren(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const children: FileSystemEntry[] = [];
  return new Promise((resolve, reject) => {
    // One call returns a batch (Chromium: at most 100); only an empty batch means the end.
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(children);
          return;
        }
        children.push(...batch);
        readBatch();
      }, reject);
    };
    readBatch();
  });
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

/**
 * Reads the trees under `entries`, which a drop hands over as `webkitGetAsEntry()` results. The
 * entries must be taken from the drop event before it returns; reading them can happen after.
 * Stops as soon as the drop is known to hold more than `limit` files and folders.
 */
export async function readDroppedTree(
  entries: readonly FileSystemEntry[],
  limit: number = MAX_DROP_ENTRIES,
): Promise<DroppedTreeResult> {
  let entryCount = 0;

  async function read(entry: FileSystemEntry): Promise<DroppedNode> {
    entryCount += 1;
    if (entryCount > limit) {
      throw new TooManyEntries();
    }
    if (!entry.isDirectory) {
      return { name: entry.name, kind: "file", file: await fileOf(entry as FileSystemFileEntry) };
    }
    const children: DroppedNode[] = [];
    for (const child of await readAllChildren(entry as FileSystemDirectoryEntry)) {
      children.push(await read(child));
    }
    children.sort((left, right) => left.name.localeCompare(right.name));
    return { name: entry.name, kind: "directory", children };
  }

  try {
    const nodes: DroppedNode[] = [];
    for (const entry of entries) {
      nodes.push(await read(entry));
    }
    return { status: "ok", nodes, entryCount };
  } catch (cause) {
    if (cause instanceof TooManyEntries) {
      return { status: "too-many" };
    }
    throw cause;
  }
}

/** The steps that recreate `folder`, each folder ahead of everything inside it. */
export function planFolderDrop(folder: DroppedDirectory): FolderCopyStep[] {
  const steps: FolderCopyStep[] = [];
  function visit(node: DroppedNode, parent: string) {
    const relativePath = joinExplorerPath(parent, node.name);
    if (node.kind === "file") {
      steps.push({ relativePath, kind: "file", file: droppedFileOf(node.file) });
      return;
    }
    steps.push({ relativePath, kind: "directory" });
    for (const child of node.children) {
      visit(child, relativePath);
    }
  }
  visit(folder, ".");
  return steps;
}
