import { useEffect, useMemo, useRef, useState } from "react";
import type { PlaionSearchResponsePayload } from "@getpaseo/protocol/plaion/search";
import { buildPlaionSearchMatcher } from "@getpaseo/protocol/plaion/search-query";
import { usePanelInstanceAttributes } from "@/panels/panel-instance-attributes";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import {
  collectAllTabs,
  findPaneById,
  selectFocusedPaneId,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { resolveWorkspaceFilePaths } from "@/workspace/file-open";
import type { WorkspaceRef } from "@/workspace/ref";
import type { ExplorerSearchOptions } from "./store";

const DEBOUNCE_MS = 200;

export type ExplorerSearchState =
  | { status: "unsupported" }
  | { status: "idle" }
  | { status: "no-file" }
  | { status: "searching"; previous: ExplorerSearchResult | null }
  | { status: "error"; message: string; code: "invalid_regex" | "failed" }
  | ({ status: "done" } & ExplorerSearchResult);

export interface ExplorerSearchResult {
  matches: PlaionSearchResponsePayload["matches"];
  fileCount: number;
  truncated: boolean;
}

interface ActiveFile {
  tabId: string;
  /** Relative to `workspaceRoot`. */
  path: string;
}

/** The file tab that has focus in the workspace. */
function useActiveFile(workspaceKey: string, workspaceRoot: string): ActiveFile | null {
  const layout = useWorkspaceLayoutStore((state) => state.layoutByWorkspace[workspaceKey]);
  const focusedPaneId = useWorkspaceLayoutStore((state) =>
    selectFocusedPaneId(state, workspaceKey),
  );
  return useMemo(() => {
    if (!layout) return null;
    const focusedTabId = findPaneById(layout.root, focusedPaneId)?.focusedTabId;
    const tab = collectAllTabs(layout.root).find((candidate) => candidate.tabId === focusedTabId);
    if (tab?.target.kind !== "file") return null;
    const resolved = resolveWorkspaceFilePaths({ path: tab.target.path, workspaceRoot });
    return resolved?.relativePath ? { tabId: tab.tabId, path: resolved.relativePath } : null;
  }, [focusedPaneId, layout, workspaceRoot]);
}

function answeredState(
  answer: { key: string; state: ExplorerSearchState } | null,
  key: string,
): ExplorerSearchState {
  if (answer?.key === key) return answer.state;
  const last = answer?.state;
  return { status: "searching", previous: last?.status === "done" ? last : null };
}

/**
 * Runs the Search tab's query on the daemon, 200 ms after the last keystroke. A new query
 * drops the previous answer and the daemon cancels the previous search itself, because both
 * requests carry this tab's `searchId`. The daemon reads the file on disk, so `unsavedEdits` says
 * when the current file has edits the answer cannot show; saving them runs the search again.
 */
export function useExplorerSearch(input: {
  workspace: WorkspaceRef;
  workspaceRoot: string;
  options: ExplorerSearchOptions;
}): { state: ExplorerSearchState; activeFilePath: string | null; unsavedEdits: boolean } {
  const { workspace, workspaceRoot, options } = input;
  const { serverId } = workspace;
  const { query, caseSensitive, wholeWord, regex, scope } = options;
  const client = useHostRuntimeClient(serverId);
  const supported = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.plaionSearch === true,
  );
  const activeFile = useActiveFile(workspace.key, workspaceRoot);
  const activeFilePath = activeFile?.path ?? null;
  const activeFileAttributes = usePanelInstanceAttributes({
    workspace,
    tabId: activeFile?.tabId ?? "",
  });
  const unsavedEdits = scope === "file" && activeFileAttributes.modified;
  const searchId = useRef(`explorer-search-${Math.random().toString(36).slice(2)}`).current;
  const [answer, setAnswer] = useState<{
    key: string;
    state: ExplorerSearchState;
  } | null>(null);

  const path = scope === "file" ? activeFilePath : undefined;
  const key = JSON.stringify([
    workspaceRoot,
    query,
    caseSensitive,
    wholeWord,
    regex,
    path,
    unsavedEdits,
  ]);
  const invalid = useMemo(() => {
    if (!regex || !query) return null;
    const built = buildPlaionSearchMatcher({ query, caseSensitive, wholeWord, regex });
    return built.ok ? null : built.message;
  }, [caseSensitive, query, regex, wholeWord]);
  const skipped = !supported || !query || invalid !== null || (scope === "file" && !path);

  useEffect(() => {
    if (!client || skipped) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      client
        .searchPlaionWorkspace({
          cwd: workspaceRoot,
          query,
          caseSensitive,
          wholeWord,
          regex,
          ...(path ? { path } : {}),
          searchId,
          signal: controller.signal,
        })
        .then((response) => {
          if (controller.signal.aborted) return null;
          const { error, matches, fileCount, truncated } = response;
          if (error?.code === "cancelled") return null;
          setAnswer({
            key,
            state: error
              ? { status: "error", code: error.code, message: error.message }
              : { status: "done", matches, fileCount, truncated },
          });
          return null;
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setAnswer({
            key,
            state: {
              status: "error",
              code: "failed",
              message: error instanceof Error ? error.message : String(error),
            },
          });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [caseSensitive, client, key, path, query, regex, searchId, skipped, wholeWord, workspaceRoot]);

  let blocked: ExplorerSearchState | null = null;
  if (!supported) blocked = { status: "unsupported" };
  else if (!query) blocked = { status: "idle" };
  else if (invalid !== null) blocked = { status: "error", code: "invalid_regex", message: invalid };
  else if (scope === "file" && !path) blocked = { status: "no-file" };
  const state = blocked ?? answeredState(answer, key);
  return { state, activeFilePath, unsavedEdits };
}
