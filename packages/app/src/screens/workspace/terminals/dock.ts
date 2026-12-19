import { useActionHandler } from "@/actions";
import { supportsDesktopPaneSplits } from "@/constants/layout";
import {
  collectAllPanesIncludingHidden,
  setPaneHiddenInLayout,
} from "@/stores/workspace-layout-actions";
import {
  collectAllPanes,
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

/**
 * The terminal dock is a pane of the workspace's split tree and nothing more. It is shown or put
 * away with the pane's own `hidden` flag, the one the Explorer sidebar uses: a hidden pane keeps
 * its tabs and stays mounted, and its group keeps the sizes it had, so showing it again restores
 * the terminals and the height. The flag is saved with the layout, so a hidden dock stays hidden
 * after a reload.
 */
interface TerminalDocks {
  /** Bottom panes of a vertical split that hold nothing but terminals. */
  shown: SplitPane[];
  /** Panes holding nothing but terminals that were put away. */
  hidden: SplitPane[];
  /** The tabs that are terminals, to tell a dock from a pane left with only a placeholder. */
  terminalTabIds: ReadonlySet<string>;
}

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
 * A New tab placeholder counts as a terminal here, so a pane stays the dock while its first
 * terminal is still being created.
 */
function findTerminalDocks(
  layout: WorkspaceLayout,
  explorerSidebarPaneId: string | null,
): TerminalDocks {
  const terminalTabIds = new Set<string>();
  const dockTabIds = new Set<string>();
  for (const tab of collectAllTabs(layout.root)) {
    if (tab.target.kind === "terminal") {
      terminalTabIds.add(tab.tabId);
    }
    if (tab.target.kind === "terminal" || tab.target.kind === "new_tab") {
      dockTabIds.add(tab.tabId);
    }
  }
  const mainTree = resolveMainSplitTree(layout.root, explorerSidebarPaneId);
  if (!mainTree) {
    return { shown: [], hidden: [], terminalTabIds };
  }
  const holdsOnlyTerminals = (pane: SplitPane) =>
    pane.tabIds.every((tabId) => dockTabIds.has(tabId));
  return {
    shown: collectBottomPanes(mainTree).filter(
      (pane) => pane.hidden !== true && holdsOnlyTerminals(pane),
    ),
    // Nothing else hides a pane of the main tree, so a hidden one is a dock wherever later splits
    // and closes have moved it.
    hidden: collectAllPanesIncludingHidden(mainTree).filter(
      (pane) => pane.hidden === true && holdsOnlyTerminals(pane),
    ),
    terminalTabIds,
  };
}

function findSiblingsOfPane(node: SplitNode, paneId: string): SplitNode[] | null {
  if (node.kind === "pane") {
    return null;
  }
  for (const child of node.group.children) {
    if (child.kind === "pane" && child.pane.id === paneId) {
      return node.group.children;
    }
    const nested = findSiblingsOfPane(child, paneId);
    if (nested) {
      return nested;
    }
  }
  return null;
}

/** The pane on screen directly above the dock, which takes the focus when the dock goes. */
function findPaneAboveDock(
  layout: WorkspaceLayout,
  explorerSidebarPaneId: string | null,
  dockPaneId: string,
): string | null {
  const mainTree = resolveMainSplitTree(layout.root, explorerSidebarPaneId);
  if (!mainTree) {
    return null;
  }
  const siblings = findSiblingsOfPane(mainTree, dockPaneId) ?? [];
  const dockIndex = siblings.findIndex(
    (child) => child.kind === "pane" && child.pane.id === dockPaneId,
  );
  for (let index = dockIndex - 1; index >= 0; index -= 1) {
    const sibling = siblings[index];
    const pane = sibling ? collectAllPanes(sibling)[0] : null;
    if (pane) {
      return pane.id;
    }
  }
  return collectAllPanes(mainTree).find((pane) => pane.id !== dockPaneId)?.id ?? null;
}

function hideTerminalDocks(input: {
  workspaceKey: string;
  layout: WorkspaceLayout;
  explorerSidebarPaneId: string | null;
  docks: SplitPane[];
}): void {
  const { workspaceKey, layout, explorerSidebarPaneId, docks } = input;
  const focusedDock = docks.find((dock) => dock.id === layout.focusedPaneId);
  const paneAbove = focusedDock
    ? findPaneAboveDock(layout, explorerSidebarPaneId, focusedDock.id)
    : null;
  if (paneAbove) {
    useWorkspaceLayoutStore.getState().focusPane(workspaceKey, paneAbove);
  }
  useWorkspaceLayoutStore.setState((state) => {
    const current = state.layoutByWorkspace[workspaceKey];
    if (!current) {
      return state;
    }
    const next = docks.reduce(
      (acc, dock) => setPaneHiddenInLayout({ layout: acc, paneId: dock.id, hidden: true }) ?? acc,
      current,
    );
    return next === current
      ? state
      : { layoutByWorkspace: { ...state.layoutByWorkspace, [workspaceKey]: next } };
  });
}

interface ToggleTerminalActionInput {
  workspaceKey: string;
  isRouteFocused: boolean;
  isCompact: boolean;
  panes: Pick<WorkspacePaneCommands, "splitEmpty">;
  createTerminal: (input: { paneId: string }) => void;
}

/**
 * Handles "Toggle terminal": a dock on screen is put away, a dock that was put away comes back
 * with the focus, and with no dock the focused pane is split to make one. Only layouts that draw
 * pane splits take the action.
 */
export function useToggleTerminalAction(input: ToggleTerminalActionInput): void {
  const { workspaceKey, panes, createTerminal } = input;
  useActionHandler(
    "paseo/workspace.terminal.toggle",
    () => {
      const state = useWorkspaceLayoutStore.getState();
      const layout = state.layoutByWorkspace[workspaceKey];
      if (!layout) {
        return;
      }
      const explorerSidebarPaneId = selectExplorerSidebarPaneId(state, workspaceKey);
      const docks = findTerminalDocks(layout, explorerSidebarPaneId);
      if (docks.shown.length > 0) {
        hideTerminalDocks({ workspaceKey, layout, explorerSidebarPaneId, docks: docks.shown });
        return;
      }
      const [dock, ...otherDocks] = docks.hidden;
      if (dock) {
        // Focusing a hidden pane shows it. The first dock goes last so it keeps the focus.
        for (const pane of [...otherDocks, dock]) {
          state.focusPane(workspaceKey, pane.id);
        }
        if (!dock.tabIds.some((tabId) => docks.terminalTabIds.has(tabId))) {
          createTerminal({ paneId: dock.id });
        }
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
