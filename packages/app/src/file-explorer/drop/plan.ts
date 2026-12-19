import { parentExplorerPath } from "@/utils/explorer-paths";

/** The tree entry a drag started on. */
export interface DraggedTreeEntry {
  path: string;
  name: string;
  kind: "file" | "directory";
  size: number;
}

export type TreeMovePlan =
  | { kind: "move"; destinationPath: string }
  /** The entry is already there, or the target is inside the dragged folder. Not a drop target. */
  | { kind: "none" }
  /**
   * A folder aimed at a folder it could go to. The host has no request that moves an entry
   * across folders, and a folder cannot be copied faithfully from here: its listing follows
   * symlinks and does not say which entries are links.
   */
  | { kind: "folder-unsupported" };

export function joinExplorerPath(directory: string, name: string): string {
  return directory === "." ? name : `${directory}/${name}`;
}

function isWithinExplorerPath(candidate: string, ancestor: string): boolean {
  return candidate === ancestor || candidate.startsWith(`${ancestor}/`);
}

/** What dropping `entry` on the directory `targetDirectory` does. */
export function planTreeMove(entry: DraggedTreeEntry, targetDirectory: string): TreeMovePlan {
  if (entry.kind === "directory" && isWithinExplorerPath(targetDirectory, entry.path)) {
    return { kind: "none" };
  }
  if (parentExplorerPath(entry.path) === targetDirectory) {
    return { kind: "none" };
  }
  if (entry.kind === "directory") {
    return { kind: "folder-unsupported" };
  }
  return { kind: "move", destinationPath: joinExplorerPath(targetDirectory, entry.name) };
}

/** The directory a drop on a row goes to: the folder itself, or the folder a file sits in. */
export function dropDirectoryForRow(row: Pick<DraggedTreeEntry, "path" | "kind">): string {
  return row.kind === "directory" ? row.path : parentExplorerPath(row.path);
}

/**
 * The rows a drop on `directory` covers, as indexes into the visible rows: the folder's own row
 * through its last visible descendant. Null for the workspace root, which covers the whole tree,
 * and for a folder that is not on screen.
 */
export function dropHighlightRowRange(
  rowPaths: readonly (string | null)[],
  directory: string,
): { first: number; last: number } | null {
  if (directory === ".") {
    return null;
  }
  const first = rowPaths.indexOf(directory);
  if (first < 0) {
    return null;
  }
  let last = first;
  for (let index = first + 1; index < rowPaths.length; index += 1) {
    const path = rowPaths[index];
    // A draft row has no path; it sits inside the folder it was opened in.
    if (path !== null && !isWithinExplorerPath(path, directory)) {
      break;
    }
    last = index;
  }
  return { first, last };
}
