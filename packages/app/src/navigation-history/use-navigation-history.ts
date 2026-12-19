import { useEffect, useMemo } from "react";
import { useActionHandler } from "@/actions";
import { isWeb } from "@/constants/platform";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import type { WorkspaceRef } from "@/workspace/ref";
import {
  createNavigationAvailabilitySelector,
  readNavigationLocation,
  recordNavigationLocation,
  stepNavigationHistory,
  useNavigationHistoryStore,
  type NavigationAvailability,
} from "./store";

interface NavigationHistoryInput {
  workspace: WorkspaceRef;
  isRouteFocused: boolean;
  isCompact: boolean;
}

/** Go back and Go forward belong to the desktop layout of the web and desktop apps. */
export function hasNavigationHistory(isCompact: boolean): boolean {
  return isWeb && !isCompact;
}

/**
 * Records the workspace on screen as a location each time its focused tab changes, and handles
 * Go back and Go forward for it.
 */
export function useNavigationHistory({
  workspace,
  isRouteFocused,
  isCompact,
}: NavigationHistoryInput): void {
  const isActive = isRouteFocused && hasNavigationHistory(isCompact);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    let seenLayout: unknown = null;
    let seenFocusRestoration: unknown = null;
    function recordCurrentLocation(): void {
      const state = useWorkspaceLayoutStore.getState();
      const layout = state.layoutByWorkspace[workspace.key];
      const focusRestoration = state.focusRestorationByWorkspace[workspace.key];
      if (layout === seenLayout && focusRestoration === seenFocusRestoration) {
        return;
      }
      seenLayout = layout;
      seenFocusRestoration = focusRestoration;
      recordNavigationLocation(readNavigationLocation(state, workspace));
    }
    recordCurrentLocation();
    return useWorkspaceLayoutStore.subscribe(recordCurrentLocation);
  }, [isActive, workspace]);

  useActionHandler(
    "paseo/navigation.back",
    () => {
      stepNavigationHistory("back", workspace);
    },
    { enabled: isActive },
  );
  useActionHandler(
    "paseo/navigation.forward",
    () => {
      stepNavigationHistory("forward", workspace);
    },
    { enabled: isActive },
  );
}

export function useNavigationAvailability(): NavigationAvailability {
  const history = useNavigationHistoryStore((state) => state.history);
  const selectAvailability = useMemo(
    () => createNavigationAvailabilitySelector(history),
    [history],
  );
  return useWorkspaceLayoutStore(selectAvailability);
}
