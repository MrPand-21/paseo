import { useActionHandler } from "@/actions";
import { useExplorerSearchStore } from "@/components/explorer-search/store";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useNavigationHistory } from "@/navigation-history/use-navigation-history";
import { useToggleTerminalAction } from "@/screens/workspace/terminals/dock";
import { useWorkspaceRef, useWorkspaceScreenModel } from "@/workspace/context";
import { openExplorerSidebarView } from "@/workspace-tabs/explorer-sidebar";

/** The fork's workspace actions: Go back and forward, Toggle terminal and the Search tab. */
export function PlaionWorkspaceActions({ enabled }: { enabled: boolean }) {
  const workspace = useWorkspaceRef();
  const { commands } = useWorkspaceScreenModel();
  const isCompact = useIsCompactFormFactor();
  const workspaceKey = workspace.key;

  useNavigationHistory({ workspace, isRouteFocused: enabled, isCompact });
  const createTerminal = useStableEvent((input: { paneId: string }) => {
    commands.create.terminal(input);
  });
  useToggleTerminalAction({
    workspaceKey,
    isRouteFocused: enabled,
    isCompact,
    panes: commands.panes,
    createTerminal,
  });
  useActionHandler(
    "paseo/workspace.tab.target.search",
    () => {
      openExplorerSidebarView({ isCompact, workspaceKey, view: "search" });
      useExplorerSearchStore.getState().requestFocus();
    },
    { enabled },
  );
  return null;
}
