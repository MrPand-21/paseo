import { useActionHandler } from "@/actions";
import { supportsDesktopPaneSplits } from "@/constants/layout";
import {
  collectAllTabs,
  resolveMainSplitTree,
  selectExplorerSidebarPaneId,
  selectFocusedPaneId,
  useWorkspaceLayoutStore,
  type SplitNode,
  type SplitPane,
  type WorkspaceLayout,
} from "@/stores/workspace-layout-store";
import type { WorkspacePaneCommands } from "@/workspace/screen-model";

/** The share of the split pane's height that a new terminal dock takes. */
const TERMINAL_DOCK_SHARE = 0.3;

function collectBottomPanes(node: SplitNode): SplitPane[] {
  if (node.kind === "pane") {
    return [];
  }
  const nested = node.group.children.flatMap(collectBottomPanes);
  const bottom = node.group.children.at(-1);
  if (node.group.direction !== "vertical" || bottom?.kind !== "pane") {
    return nested;
  }
  return [bottom.pane, ...nested];
}

/**
 * The pane "New terminal below" opens into instead of splitting again: the bottom pane of a
 * vertical split that holds nothing but terminals. A New tab placeholder counts, so the pane
 * stays the dock while its first terminal is still being created.
 */
function findTerminalDockPaneId(
  layout: WorkspaceLayout,
  explorerSidebarPaneId: string | null,
): string | null {
  const mainTree = resolveMainSplitTree(layout.root, explorerSidebarPaneId);
  if (!mainTree) {
    return null;
  }
  const dockTabIds = new Set<string>();
  for (const tab of collectAllTabs(layout.root)) {
    if (tab.target.kind === "terminal" || tab.target.kind === "new_tab") {
      dockTabIds.add(tab.tabId);
    }
  }
  const dock = collectBottomPanes(mainTree).find((pane) =>
    pane.tabIds.every((tabId) => dockTabIds.has(tabId)),
  );
  return dock?.id ?? null;
}

interface NewTerminalBelowActionInput {
  workspaceKey: string;
  isRouteFocused: boolean;
  isCompact: boolean;
  panes: Pick<WorkspacePaneCommands, "splitEmpty">;
  createTerminal: (input: { paneId: string }) => void;
}

/**
 * Handles "New terminal below": the terminal joins the terminal dock, or the focused pane is
 * split to make one. Only layouts that draw pane splits take the action.
 */
export function useNewTerminalBelowAction(input: NewTerminalBelowActionInput): void {
  const { workspaceKey, panes, createTerminal } = input;
  useActionHandler(
    "paseo/workspace.terminal.new.below",
    () => {
      const state = useWorkspaceLayoutStore.getState();
      const layout = state.layoutByWorkspace[workspaceKey];
      if (!layout) {
        return;
      }
      const dockPaneId = findTerminalDockPaneId(
        layout,
        selectExplorerSidebarPaneId(state, workspaceKey),
      );
      if (dockPaneId) {
        createTerminal({ paneId: dockPaneId });
        return;
      }
      const focusedPaneId = selectFocusedPaneId(state, workspaceKey);
      if (!focusedPaneId) {
        return;
      }
      const newPaneId = panes.splitEmpty({
        targetPaneId: focusedPaneId,
        position: "bottom",
        newPaneShare: TERMINAL_DOCK_SHARE,
      });
      if (newPaneId) {
        createTerminal({ paneId: newPaneId });
      }
    },
    { enabled: input.isRouteFocused && !input.isCompact && supportsDesktopPaneSplits() },
  );
}
