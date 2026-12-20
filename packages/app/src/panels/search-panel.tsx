import { Text, View } from "react-native";
import Search from "lucide-react-native/icons/search";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import invariant from "tiny-invariant";
import { ExplorerSearchPane } from "@/components/explorer-search/explorer-search-pane";
import { usePaneContext, usePaneTarget } from "@/panels/pane-context";
import { definePanel, type PanelPresentation } from "@/panels/panel-registry";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";

const ThemedSearch = withUnistyles(Search);
const searchPanelPresentation = {
  label: (t) => t("panels.search.label"),
  subtitle: (t) => t("panels.search.subtitle"),
  tooltip: (t) => t("panels.search.tooltip"),
  icon: ThemedSearch,
} satisfies PanelPresentation;

function SearchPanel() {
  const { t } = useTranslation();
  const { workspace, commands } = usePaneContext();
  const target = usePaneTarget();
  const workspaceRoot = useWorkspaceDirectory(workspace.serverId, workspace.workspaceId);
  invariant(target.kind === "search", "SearchPanel requires search target");
  const onOpenMatch = useCallback(
    (path: string, line: number) =>
      commands.openPreferredTarget({ kind: "file", path, lineStart: line }, "explorerFiles"),
    [commands],
  );
  if (!workspaceRoot) {
    return (
      <View style={styles.centerState}>
        <Text>{t("panels.file.directoryMissing")}</Text>
      </View>
    );
  }
  return (
    <ExplorerSearchPane
      workspace={workspace}
      workspaceRoot={workspaceRoot}
      onOpenMatch={onOpenMatch}
    />
  );
}

export const searchPanelRegistration = definePanel("search", {
  component: SearchPanel,
  presentation: searchPanelPresentation,
});

const styles = StyleSheet.create((theme) => ({
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
  },
}));
