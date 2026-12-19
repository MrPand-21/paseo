import type { WorkspaceRef } from "@/workspace/ref";
import type { DraggedTreeEntry } from "./plan";

/** A row of the Files tree as it is listed: an entry, or a row where a name is being typed. */
export type FileTreeDropRow =
  | { type: "entry"; row: { entry: DraggedTreeEntry } }
  | { type: "draft" | "rename" };

export interface FileTreeDropTargetProps {
  workspace: WorkspaceRef;
  workspaceRoot: string;
  /** The tree's rows in display order. Row `n` is the element with test id `file-explorer-row-n`. */
  rows: readonly FileTreeDropRow[];
}
