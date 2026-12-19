/**
 * A tab as the history remembers it. A file tab carries its path, which still identifies it once
 * the tab is closed or its tab id is reused for another file.
 */
export interface NavigationTab {
  tabId: string;
  filePath: string | null;
}

/** A place the user has been. `tab` is null while the workspace shows no tab. */
export interface NavigationLocation {
  serverId: string;
  workspaceId: string;
  tab: NavigationTab | null;
}

export interface NavigationHistory {
  entries: readonly NavigationLocation[];
  /** The entry the user is at, or -1 while the history is empty. */
  index: number;
}

export type NavigationDirection = "back" | "forward";

export const NAVIGATION_HISTORY_LIMIT = 50;

export const EMPTY_NAVIGATION_HISTORY: NavigationHistory = { entries: [], index: -1 };

function isSameWorkspace(left: NavigationLocation, right: NavigationLocation): boolean {
  return left.serverId === right.serverId && left.workspaceId === right.workspaceId;
}

function isSameTab(left: NavigationTab | null, right: NavigationTab | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  if (left.filePath !== null || right.filePath !== null) {
    return left.filePath === right.filePath;
  }
  return left.tabId === right.tabId;
}

export function navigationLocationsEqual(
  left: NavigationLocation,
  right: NavigationLocation,
): boolean {
  return isSameWorkspace(left, right) && isSameTab(left.tab, right.tab);
}

/**
 * Records a move to `location`: entries ahead of the cursor are dropped and the oldest entries
 * fall off past `limit`. The location the cursor is already at records nothing.
 */
export function recordLocation(
  history: NavigationHistory,
  location: NavigationLocation,
  limit: number = NAVIGATION_HISTORY_LIMIT,
): NavigationHistory {
  const current = history.entries[history.index];
  if (current && navigationLocationsEqual(current, location)) {
    return history;
  }
  const visited = history.entries.slice(0, history.index + 1);
  // A workspace with no tab yet is a placeholder: the first tab focused there takes its entry.
  if (current && current.tab === null && isSameWorkspace(current, location)) {
    visited.pop();
  }
  const last = visited.at(-1);
  if (!last || !navigationLocationsEqual(last, location)) {
    visited.push(location);
  }
  const entries = visited.slice(-limit);
  return { entries, index: entries.length - 1 };
}

/**
 * The nearest entry in `direction` that can still be shown, or null at that end of the history.
 * Entries that show the cursor's own location are passed over, as moving there changes nothing.
 */
export function findStepIndex(
  history: NavigationHistory,
  direction: NavigationDirection,
  canVisit: (location: NavigationLocation) => boolean,
): number | null {
  const current = history.entries[history.index];
  if (!current) {
    return null;
  }
  const delta = direction === "back" ? -1 : 1;
  for (let index = history.index + delta; index >= 0; index += delta) {
    const candidate = history.entries[index];
    if (!candidate) {
      return null;
    }
    if (!navigationLocationsEqual(candidate, current) && canVisit(candidate)) {
      return index;
    }
  }
  return null;
}
