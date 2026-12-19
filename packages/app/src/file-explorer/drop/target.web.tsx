import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { View as NativeView } from "react-native";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useToast } from "@/contexts/toast-context";
import { useRefreshFileFilterResults } from "@/file-explorer/filter";
import { useFileExplorerActions } from "@/hooks/use-file-explorer-actions";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { selectExpandedPathsForWorkspace, usePanelStore } from "@/stores/panel-store";
import { useSessionStore } from "@/stores/session-store";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { parentExplorerPath } from "@/utils/explorer-paths";
import { useWorkspaceScreenModel } from "@/workspace/context";
import { droppedFileOf, MAX_DROP_ENTRIES, planFolderDrop, readDroppedTree } from "./folder";
import {
  dropDirectoryForRow,
  dropHighlightRowRange,
  pathAfterMove,
  planTreeMove,
  type DraggedTreeEntry,
} from "./plan";
import {
  copyDroppedFolder,
  MAX_DROP_FILE_BYTES,
  moveExplorerEntryOnHost,
  moveExplorerFile,
  writeDroppedFile,
  type ExplorerTransferResult,
  type FolderCopyResult,
} from "./transfer";
import type { FileTreeDropRow, FileTreeDropTargetProps } from "./target.types";

/** Marks a drag that started on a row of this tree. The entry itself is kept in memory. */
const TREE_ENTRY_DRAG_MIME = "application/x-paseo-file-tree-entry";
const ROW_SELECTOR = '[data-testid^="file-explorer-row-"]';
const ROW_TEST_ID = /^file-explorer-row-(\d+)$/;
const EXPAND_ON_HOVER_MS = 600;
const SIZE_LIMIT_LABEL = `${MAX_DROP_FILE_BYTES / (1024 * 1024)} MB`;

interface HighlightRect {
  top: number;
  height: number;
}

type TransferFailure = Exclude<ExplorerTransferResult, { status: "ok" }>;

interface DroppedItems {
  files: File[];
  folders: FileSystemEntry[];
}

interface CopyProgress {
  done: number;
  total: number;
}

function rowAt(target: EventTarget | null): { element: HTMLElement; index: number } | null {
  let element = target instanceof Element ? target.closest<HTMLElement>(ROW_SELECTOR) : null;
  while (element) {
    // A row's children carry suffixed test ids; the row itself ends in its index.
    const match = ROW_TEST_ID.exec(element.dataset.testid ?? "");
    if (match) {
      return { element, index: Number(match[1]) };
    }
    element = element.parentElement?.closest<HTMLElement>(ROW_SELECTOR) ?? null;
  }
  return null;
}

function entryOfRow(row: FileTreeDropRow | undefined): DraggedTreeEntry | null {
  return row?.type === "entry" ? row.row.entry : null;
}

function pathOfRow(row: FileTreeDropRow): string | null {
  return row.type === "entry" ? row.row.entry.path : null;
}

/** Must run inside the drop event: the transfer's items are gone once the handler returns. */
function readDroppedItems(transfer: DataTransfer): DroppedItems {
  const files: File[] = [];
  const folders: FileSystemEntry[] = [];
  for (const item of Array.from(transfer.items)) {
    if (item.kind !== "file") {
      continue;
    }
    const entry = item.webkitGetAsEntry();
    const file = item.getAsFile();
    if (entry?.isDirectory) {
      folders.push(entry);
    } else if (file) {
      files.push(file);
    }
  }
  return { files, folders };
}

/**
 * Makes the Files tree a drop target. A row dragged onto a folder moves there; files
 * and folders dragged in
 * from outside the app are copied into the folder they land on. A drop on a file goes to the
 * folder the file is in, and a drop on the empty area goes to the workspace root.
 *
 * Renders as a sibling of the tree and listens on their shared parent, so the tree's rows need no
 * wiring of their own: a row is found by its test id and matched to `rows` by index.
 */
export function FileTreeDropTarget(props: FileTreeDropTargetProps) {
  const isCompact = useIsCompactFormFactor();
  // COMPAT(fsEntryOps): added in v0.3.0, remove gate after 2027-02-08.
  // COMPAT(fileByteWrites): added in v0.13.0, remove gate after 2027-04-20.
  const hostCanWrite = useSessionStore((state) => {
    const features = state.sessions[props.workspace.serverId]?.serverInfo?.features;
    return features?.fsEntryOps === true && features?.fileByteWrites === true;
  });
  if (isCompact || !hostCanWrite) {
    return null;
  }
  return <FileTreeDropLayer {...props} />;
}

function FileTreeDropLayer({ workspace, workspaceRoot, rows }: FileTreeDropTargetProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(workspace.serverId);
  const { commands } = useWorkspaceScreenModel();
  const { requestDirectoryListing, revealDirectory, revealEntry } = useFileExplorerActions({
    workspace,
    workspaceRoot,
  });
  const refreshFilterResults = useRefreshFileFilterResults(workspace.serverId);
  const hostMoves = useSessionStore(
    (state) => state.sessions[workspace.serverId]?.serverInfo?.features?.plaionFileMove === true,
  );
  const hostImports = useSessionStore(
    (state) => state.sessions[workspace.serverId]?.serverInfo?.features?.plaionFileImport === true,
  );
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const layerRef = useCallback((node: NativeView | null) => {
    setLayer(node as unknown as HTMLElement | null);
  }, []);
  const [highlight, setHighlight] = useState<HighlightRect | null>(null);
  const [progress, setProgress] = useState<CopyProgress | null>(null);
  const rowPaths = useMemo(() => rows.map(pathOfRow), [rows]);

  const describeFailure = (name: string, result: TransferFailure): string => {
    switch (result.status) {
      case "too-large":
        return t("workspace.fileExplorer.drop.tooLarge", { name, limit: SIZE_LIMIT_LABEL });
      case "source-changed":
        return t("workspace.fileExplorer.drop.sourceChanged", { name });
      case "error":
        return result.error ?? t("workspace.fileExplorer.errors.createFailed");
    }
  };

  const moveEntry = async (entry: DraggedTreeEntry, directory: string, via: "host" | "copy") => {
    if (!client) {
      return;
    }
    const move = { cwd: workspaceRoot, path: entry.path, directory };
    let result: ExplorerTransferResult;
    if (via === "host") {
      result = await moveExplorerEntryOnHost(client, move);
    } else if (entry.size > MAX_DROP_FILE_BYTES) {
      result = { status: "too-large" };
    } else {
      result = await moveExplorerFile(client, move);
    }
    if (result.status !== "ok") {
      toast.error(describeFailure(entry.name, result));
      return;
    }
    const follow = (path: string) => pathAfterMove(path, entry.path, result.path);
    const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[workspace.key];
    for (const tab of layout ? collectAllTabs(layout.root) : []) {
      if (tab.target.kind === "file" && follow(tab.target.path) !== tab.target.path) {
        commands.tabs.replace(tab.tabId, { ...tab.target, path: follow(tab.target.path) });
      }
    }
    if (entry.kind === "directory") {
      const panels = usePanelStore.getState();
      const expanded = selectExpandedPathsForWorkspace(panels, workspace) ?? [];
      panels.setExpandedPathsForWorkspace(workspace, (paths) => paths.map(follow));
      await Promise.all(
        expanded
          .filter((path) => follow(path) !== path)
          .map((path) =>
            requestDirectoryListing(follow(path), { recordHistory: false, setCurrentPath: false }),
          ),
      );
    }
    await requestDirectoryListing(parentExplorerPath(entry.path), {
      recordHistory: false,
      setCurrentPath: false,
    });
    await revealEntry(result.path);
    void refreshFilterResults();
  };

  const describeFolderCopy = (result: FolderCopyResult, stepCount: number): string[] => {
    const createFailed = t("workspace.fileExplorer.errors.createFailed");
    if (result.status === "refused") {
      return [result.error ?? createFailed];
    }
    const messages = result.tooLarge.map((name) => describeFailure(name, { status: "too-large" }));
    if (result.status === "stopped") {
      messages.push(
        t("workspace.fileExplorer.drop.folderStopped", {
          name: result.failedPath,
          error: result.error ?? createFailed,
          remaining: result.notCopied,
          total: stepCount,
        }),
      );
    }
    return messages;
  };

  const copyDroppedItems = async (dropped: DroppedItems, directory: string) => {
    if (!client) {
      return;
    }
    const tree = await readDroppedTree(dropped.folders, MAX_DROP_ENTRIES - dropped.files.length);
    if (tree.status === "too-many" || dropped.files.length > MAX_DROP_ENTRIES) {
      toast.error(t("workspace.fileExplorer.drop.tooManyEntries", { limit: MAX_DROP_ENTRIES }));
      return;
    }
    const total = dropped.files.length + tree.entryCount;
    let done = 0;
    const report = tree.entryCount > 0 ? setProgress : () => {};
    report({ done, total });
    const failures: string[] = [];
    let firstCopiedPath: string | null = null;
    for (const file of dropped.files) {
      const result = await writeDroppedFile(client, {
        cwd: workspaceRoot,
        directory,
        hostImports,
        file: droppedFileOf(file),
      });
      if (result.status === "ok") {
        firstCopiedPath ??= result.path;
      } else {
        failures.push(describeFailure(file.name, result));
      }
      done += 1;
      report({ done, total });
    }
    const copiedFolders: string[] = [];
    for (const node of tree.nodes) {
      if (node.kind !== "directory") {
        continue;
      }
      const steps = planFolderDrop(node);
      const before = done;
      const result = await copyDroppedFolder(client, {
        cwd: workspaceRoot,
        directory,
        steps,
        hostImports,
        onStep: (stepsDone) => report({ done: before + stepsDone, total }),
      });
      done = before + steps.length;
      failures.push(...describeFolderCopy(result, steps.length));
      if (result.status !== "refused") {
        copiedFolders.push(result.path);
      }
    }
    setProgress(null);
    if (firstCopiedPath) {
      await revealEntry(firstCopiedPath);
    }
    for (const [index, path] of copiedFolders.entries()) {
      await revealDirectory(path, { select: index === 0 && !firstCopiedPath });
    }
    if (firstCopiedPath || copiedFolders.length > 0) {
      void refreshFilterResults();
    }
    if (failures.length > 0) {
      toast.error(failures.join(" "));
    }
  };

  const isCollapsed = (directory: string) =>
    !selectExpandedPathsForWorkspace(usePanelStore.getState(), workspace)?.includes(directory);
  // The listeners below are attached once; they reach the current render through this ref.
  const handlers = {
    rows,
    rowPaths,
    hostMoves,
    moveEntry,
    copyDroppedItems,
    revealDirectory,
    isCollapsed,
    toast,
    t,
  };
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    const container = layer?.parentElement;
    if (!layer || !container) {
      return;
    }
    let dragged: DraggedTreeEntry | null = null;
    let busy = false;
    let shown: HighlightRect | null = null;
    let hoverExpand: { path: string; timer: ReturnType<typeof setTimeout> } | null = null;

    function show(next: HighlightRect | null) {
      if (shown?.top === next?.top && shown?.height === next?.height) {
        return;
      }
      shown = next;
      setHighlight(next);
    }

    function cancelHoverExpand() {
      if (hoverExpand) {
        clearTimeout(hoverExpand.timer);
        hoverExpand = null;
      }
    }

    function endHover() {
      cancelHoverExpand();
      show(null);
    }

    function measure(directory: string): HighlightRect {
      const bounds = layer!.getBoundingClientRect();
      const range = dropHighlightRowRange(latest.current.rowPaths, directory);
      if (!range) {
        return { top: 0, height: bounds.height };
      }
      const rowRect = (index: number) =>
        container!
          .querySelector(`[data-testid="file-explorer-row-${index}"]`)
          ?.getBoundingClientRect();
      // A row scrolled out of the list is not mounted; the highlight then runs to that edge.
      const top = Math.max((rowRect(range.first)?.top ?? bounds.top) - bounds.top, 0);
      const bottom = Math.min(
        (rowRect(range.last)?.bottom ?? bounds.bottom) - bounds.top,
        bounds.height,
      );
      return { top, height: Math.max(bottom - top, 0) };
    }

    /** The folder this drag would drop into, or null when a drop here would do nothing. */
    function resolveDrop(event: DragEvent): { directory: string; internal: boolean } | null {
      const types = event.dataTransfer?.types ?? [];
      const internal = types.includes(TREE_ENTRY_DRAG_MIME);
      if (!internal && !types.includes("Files")) {
        return null;
      }
      const row = entryOfRow(latest.current.rows[rowAt(event.target)?.index ?? -1]);
      const directory = row ? dropDirectoryForRow(row) : ".";
      if (!internal) {
        return { directory, internal };
      }
      // A marked drag with no remembered entry started in another window or another tree.
      if (!dragged || planTreeMove(dragged, directory, latest.current.hostMoves).kind === "none") {
        return null;
      }
      return { directory, internal };
    }

    function armRow(event: PointerEvent) {
      // A touch keeps its long press for the row's menu.
      const row = event.pointerType === "mouse" ? rowAt(event.target) : null;
      if (row) {
        row.element.draggable = true;
      }
    }

    function handleDragStart(event: DragEvent) {
      dragged = entryOfRow(latest.current.rows[rowAt(event.target)?.index ?? -1]);
      if (!dragged || !event.dataTransfer) {
        return;
      }
      event.dataTransfer.setData(TREE_ENTRY_DRAG_MIME, dragged.path);
      // A file row also carries the composer's attachment payload, which is dropped as a copy.
      event.dataTransfer.effectAllowed = "copyMove";
    }

    function handleDragOver(event: DragEvent) {
      const drop = resolveDrop(event);
      if (!drop) {
        endHover();
        return;
      }
      // Claimed even while a drop is still being written: an unclaimed file drop makes the
      // browser open the file in place of the app.
      event.preventDefault();
      event.stopPropagation();
      if (busy) {
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "none";
        }
        endHover();
        return;
      }
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = drop.internal ? "move" : "copy";
      }
      show(measure(drop.directory));

      const hovered = entryOfRow(latest.current.rows[rowAt(event.target)?.index ?? -1]);
      const collapsedFolder =
        hovered?.kind === "directory" && latest.current.isCollapsed(hovered.path)
          ? hovered.path
          : null;
      if (hoverExpand?.path === collapsedFolder) {
        return;
      }
      cancelHoverExpand();
      if (collapsedFolder) {
        hoverExpand = {
          path: collapsedFolder,
          timer: setTimeout(() => {
            hoverExpand = null;
            void latest.current.revealDirectory(collapsedFolder);
          }, EXPAND_ON_HOVER_MS),
        };
      }
    }

    function handleDragLeave(event: DragEvent) {
      if (!(event.relatedTarget instanceof Node) || !container!.contains(event.relatedTarget)) {
        endHover();
      }
    }

    function handleDrop(event: DragEvent) {
      const drop = resolveDrop(event);
      const entry = dragged;
      dragged = null;
      endHover();
      if (!drop) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (busy || !event.dataTransfer) {
        return;
      }
      const plan =
        drop.internal && entry
          ? planTreeMove(entry, drop.directory, latest.current.hostMoves)
          : null;
      let work: Promise<void>;
      if (!drop.internal) {
        work = latest.current.copyDroppedItems(
          readDroppedItems(event.dataTransfer),
          drop.directory,
        );
      } else if (entry && plan?.kind === "move") {
        work = latest.current.moveEntry(entry, drop.directory, plan.via);
      } else {
        latest.current.toast.error(
          latest.current.t("workspace.fileExplorer.drop.folderMoveUnsupported"),
        );
        return;
      }
      busy = true;
      void work
        .catch((cause: unknown) => {
          latest.current.toast.error(cause instanceof Error ? cause.message : String(cause));
        })
        .finally(() => {
          busy = false;
          setProgress(null);
        });
    }

    function handleDragEnd() {
      dragged = null;
      endHover();
    }

    container.addEventListener("pointerdown", armRow, true);
    container.addEventListener("dragstart", handleDragStart);
    container.addEventListener("dragenter", handleDragOver);
    container.addEventListener("dragover", handleDragOver);
    container.addEventListener("dragleave", handleDragLeave);
    container.addEventListener("drop", handleDrop);
    container.addEventListener("dragend", handleDragEnd);
    return () => {
      endHover();
      container.removeEventListener("pointerdown", armRow, true);
      container.removeEventListener("dragstart", handleDragStart);
      container.removeEventListener("dragenter", handleDragOver);
      container.removeEventListener("dragover", handleDragOver);
      container.removeEventListener("dragleave", handleDragLeave);
      container.removeEventListener("drop", handleDrop);
      container.removeEventListener("dragend", handleDragEnd);
    };
  }, [layer]);

  return (
    <View ref={layerRef} style={styles.layer} aria-hidden>
      {highlight ? (
        <View
          style={[styles.highlight, { top: highlight.top, height: highlight.height }]}
          testID="file-tree-drop-highlight"
        >
          <View style={styles.highlightFill} />
        </View>
      ) : null}
      {progress ? (
        <View style={styles.progress} testID="file-tree-drop-progress">
          <Text style={styles.progressText} numberOfLines={1}>
            {t("workspace.fileExplorer.drop.copying", {
              done: progress.done,
              total: progress.total,
            })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  layer: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
    pointerEvents: "none",
  },
  highlight: {
    position: "absolute",
    left: 0,
    right: 0,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.accent,
    borderRadius: theme.borderRadius.base,
    overflow: "hidden",
  },
  highlightFill: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colors.accent,
    opacity: 0.12,
  },
  progress: {
    position: "absolute",
    left: theme.spacing[2],
    right: theme.spacing[2],
    bottom: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.base,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  progressText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
