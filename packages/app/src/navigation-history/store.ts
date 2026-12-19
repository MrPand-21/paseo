import { create } from "zustand";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { selectWorkspace } from "@/stores/session-store-hooks/selectors";
import { useSessionStore } from "@/stores/session-store";
import {
  collectAllTabs,
  findPaneById,
  selectFocusedPaneId,
  useWorkspaceLayoutStore,
  type WorkspaceLayout,
  type WorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { revealWorkspaceTab } from "@/workspace-tabs/navigation";
import { createWorkspaceFileTabTarget } from "@/workspace/file-open";
import { workspaceRef, type WorkspaceRef } from "@/workspace/ref";
import {
  EMPTY_NAVIGATION_HISTORY,
  findStepIndex,
  recordLocation,
  type NavigationDirection,
  type NavigationHistory,
  type NavigationLocation,
} from "./history";

interface NavigationHistoryState {
  history: NavigationHistory;
}

/** Kept in memory only, so a reload starts an empty history. */
export const useNavigationHistoryStore = create<NavigationHistoryState>(() => ({
  history: EMPTY_NAVIGATION_HISTORY,
}));

type WorkspaceLayouts = WorkspaceLayoutStore["layoutByWorkspace"];
type WorkspaceFocusState = Pick<
  WorkspaceLayoutStore,
  "layoutByWorkspace" | "focusRestorationByWorkspace"
>;

/** How a recorded location is shown again. */
type NavigationVisit =
  | { kind: "workspace" }
  | { kind: "open-tab"; tabId: string }
  | { kind: "closed-file"; path: string };

/** The location a workspace shows: the tab focused in its focused pane. */
export function readNavigationLocation(
  state: WorkspaceFocusState,
  workspace: WorkspaceRef,
): NavigationLocation {
  const layout = state.layoutByWorkspace[workspace.key];
  const focusedTab = layout
    ? findFocusedTab(layout, selectFocusedPaneId(state, workspace.key))
    : null;
  return {
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
    tab: focusedTab && {
      tabId: focusedTab.tabId,
      filePath: focusedTab.target.kind === "file" ? focusedTab.target.path : null,
    },
  };
}

function findFocusedTab(layout: WorkspaceLayout, focusedPaneId: string | null) {
  const focusedTabId = findPaneById(layout.root, focusedPaneId)?.focusedTabId;
  if (!focusedTabId) {
    return null;
  }
  return collectAllTabs(layout.root).find((tab) => tab.tabId === focusedTabId) ?? null;
}

/**
 * Null when the location is gone: its workspace was archived, or its tab was closed and is not a
 * file. A closed file can be opened again from its path.
 */
function resolveVisit(
  layouts: WorkspaceLayouts,
  location: NavigationLocation,
): NavigationVisit | null {
  const { serverId, workspaceId, tab } = location;
  if (!selectWorkspace(useSessionStore.getState(), serverId, workspaceId)) {
    return null;
  }
  if (!tab) {
    return { kind: "workspace" };
  }
  const layout = layouts[workspaceRef(serverId, workspaceId).key];
  const openTabs = layout ? collectAllTabs(layout.root) : [];
  const { filePath } = tab;
  if (filePath === null) {
    const isOpen = openTabs.some((openTab) => openTab.tabId === tab.tabId);
    return isOpen ? { kind: "open-tab", tabId: tab.tabId } : null;
  }
  const fileTab = openTabs.find(
    (openTab) => openTab.target.kind === "file" && openTab.target.path === filePath,
  );
  return fileTab
    ? { kind: "open-tab", tabId: fileTab.tabId }
    : { kind: "closed-file", path: filePath };
}

function findStep(
  history: NavigationHistory,
  direction: NavigationDirection,
  layouts: WorkspaceLayouts,
): number | null {
  return findStepIndex(history, direction, (location) => resolveVisit(layouts, location) !== null);
}

export function recordNavigationLocation(location: NavigationLocation): void {
  useNavigationHistoryStore.setState((state) => ({
    history: recordLocation(state.history, location),
  }));
}

/**
 * Steps to the nearest entry that can still be shown and shows it. The cursor moves first, so the
 * resulting focus change is seen as the location already recorded there.
 */
export function stepNavigationHistory(direction: NavigationDirection, from: WorkspaceRef): void {
  const { history } = useNavigationHistoryStore.getState();
  const layoutStore = useWorkspaceLayoutStore.getState();
  const index = findStep(history, direction, layoutStore.layoutByWorkspace);
  if (index === null) {
    return;
  }
  const location = history.entries[index];
  const visit = resolveVisit(layoutStore.layoutByWorkspace, location);
  if (!visit) {
    return;
  }
  useNavigationHistoryStore.setState({ history: { ...history, index } });

  const workspace = workspaceRef(location.serverId, location.workspaceId);
  if (visit.kind === "open-tab") {
    revealWorkspaceTab(workspace.key, visit.tabId);
  }
  if (visit.kind === "closed-file") {
    const tabId = layoutStore.openTab({
      workspaceKey: workspace.key,
      target: createWorkspaceFileTabTarget({ path: visit.path }),
      intent: "reveal",
    });
    revealWorkspaceTab(workspace.key, tabId);
  }
  if (workspace !== from) {
    navigateToWorkspace({ serverId: workspace.serverId, workspaceId: workspace.workspaceId });
  }
}

export interface NavigationAvailability {
  canGoBack: boolean;
  canGoForward: boolean;
}

/**
 * A layout store selector for where `history` can step. It recomputes only when a layout changes
 * and returns the same object while the answer holds.
 */
export function createNavigationAvailabilitySelector(history: NavigationHistory) {
  let layouts: WorkspaceLayouts | null = null;
  let availability: NavigationAvailability = { canGoBack: false, canGoForward: false };
  return function selectAvailability(
    state: Pick<WorkspaceLayoutStore, "layoutByWorkspace">,
  ): NavigationAvailability {
    if (state.layoutByWorkspace === layouts) {
      return availability;
    }
    layouts = state.layoutByWorkspace;
    const canGoBack = findStep(history, "back", layouts) !== null;
    const canGoForward = findStep(history, "forward", layouts) !== null;
    if (canGoBack !== availability.canGoBack || canGoForward !== availability.canGoForward) {
      availability = { canGoBack, canGoForward };
    }
    return availability;
  };
}
