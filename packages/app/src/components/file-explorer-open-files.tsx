import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import CopyX from "lucide-react-native/icons/copy-x";
import X from "lucide-react-native/icons/x";
import { MaterialFileIcon } from "@/components/material-file-icon";
import {
  TreeChevron,
  treeRowPaddingLeft,
  workspaceTreeRowStyles,
  WORKSPACE_FILE_ROW_VERTICAL_PADDING,
  WORKSPACE_TREE_ICON_LABEL_GAP,
  WORKSPACE_TREE_ICON_SIZE,
} from "@/components/tree-primitives";
import { iconButtonChromeHang } from "@/components/ui/icon-button-chrome";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { paneContentToolbarIconSize, ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressRow } from "@/components/ui/press-row";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useRevealsWithoutHover } from "@/hooks/hover-reveal";
import {
  collectAllTabs,
  findPaneById,
  selectFocusedPaneId,
  useWorkspaceLayoutStore,
  type WorkspaceLayout,
} from "@/stores/workspace-layout-store";
import { closeWorkspaceTabs } from "@/workspace-tabs/close";
import { useWorkspaceScreenModel } from "@/workspace/context";

const MAX_VISIBLE_ROWS = 8;
/** A tree row at the default interface size: its padding plus one line of base text. */
const ROW_HEIGHT = WORKSPACE_FILE_ROW_VERTICAL_PADDING * 2 + 17;

const ThemedX = withUnistyles(X);
const ThemedCopyX = withUnistyles(CopyX);

interface OpenFile {
  tabId: string;
  path: string;
  name: string;
  /** Set only when another open file has the same name. */
  directory: string | null;
  isFocused: boolean;
}

function listOpenFiles(
  layout: WorkspaceLayout | undefined,
  focusedPaneId: string | null,
): OpenFile[] {
  if (!layout) {
    return [];
  }
  const focusedTabId = findPaneById(layout.root, focusedPaneId)?.focusedTabId ?? null;
  const fileTabs = collectAllTabs(layout.root).flatMap((tab) =>
    tab.target.kind === "file" ? [{ tabId: tab.tabId, path: tab.target.path }] : [],
  );
  const nameCounts = new Map<string, number>();
  for (const { path } of fileTabs) {
    const name = fileName(path);
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  return fileTabs.map(({ tabId, path }) => {
    const name = fileName(path);
    const sharesName = nameCounts.get(name) !== 1;
    const directory = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
    return {
      tabId,
      path,
      name,
      directory: sharesName && directory ? directory : null,
      isFocused: tabId === focusedTabId,
    };
  });
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function useRowHover() {
  const [isHovered, setIsHovered] = useState(false);
  const onPointerEnter = useCallback(() => setIsHovered(true), []);
  const onPointerLeave = useCallback(() => setIsHovered(false), []);
  return { isHovered, onPointerEnter, onPointerLeave };
}

function OpenFileRow({
  file,
  closeLabel,
  onReveal,
  onClose,
}: {
  file: OpenFile;
  closeLabel: string;
  onReveal: (tabId: string) => void;
  onClose: (tabId: string) => void;
}) {
  const { isHovered, onPointerEnter, onPointerLeave } = useRowHover();
  const revealsWithoutHover = useRevealsWithoutHover();
  const isCompact = useIsCompactFormFactor();
  const showsClose = isHovered || revealsWithoutHover;
  const handleReveal = useCallback(() => onReveal(file.tabId), [file.tabId, onReveal]);
  const handleClose = useCallback(() => onClose(file.tabId), [file.tabId, onClose]);
  const accessibilityState = useMemo(() => ({ selected: file.isFocused }), [file.isFocused]);
  const closeButton = useMemo(
    () => (
      <View style={[styles.closeSlot, !showsClose && styles.closeSlotHidden]}>
        <ToolbarButton
          label={closeLabel}
          compact={isCompact}
          onPress={handleClose}
          testID={`file-explorer-open-file-close-${file.path}`}
        >
          <ThemedX size={paneContentToolbarIconSize(isCompact)} uniProps={mutedIconColorMapping} />
        </ToolbarButton>
      </View>
    ),
    [closeLabel, file.path, handleClose, isCompact, showsClose],
  );

  return (
    <PressRow
      style={[
        workspaceTreeRowStyles.row,
        styles.row,
        (isHovered || file.isFocused) && workspaceTreeRowStyles.active,
      ]}
      highlightStyle={workspaceTreeRowStyles.active}
      contentStyle={styles.rowContent}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPress={handleReveal}
      accessibilityRole="button"
      accessibilityLabel={file.name}
      accessibilityState={accessibilityState}
      aria-selected={file.isFocused}
      testID="file-explorer-open-file-row"
      pressTestID={`file-explorer-open-file-${file.path}`}
      actions={closeButton}
    >
      <View style={styles.disclosureColumn} />
      <MaterialFileIcon fileName={file.name} size={WORKSPACE_TREE_ICON_SIZE} />
      <Text
        style={[
          styles.name,
          workspaceTreeRowStyles.name,
          isHovered && workspaceTreeRowStyles.nameHovered,
        ]}
        numberOfLines={1}
      >
        {file.name}
      </Text>
      {file.directory ? (
        <Text style={styles.directory} numberOfLines={1} ellipsizeMode="head">
          {file.directory}
        </Text>
      ) : null}
    </PressRow>
  );
}

/**
 * The file tabs open in this workspace, listed above the Files tree in tab order. Pressing a row
 * reveals its tab; its close button closes the tab the way the tab's own close button does.
 */
export function FileExplorerOpenFiles() {
  const { t } = useTranslation();
  const { workspace, commands } = useWorkspaceScreenModel();
  const layout = useWorkspaceLayoutStore((state) => state.layoutByWorkspace[workspace.key]);
  const focusedPaneId = useWorkspaceLayoutStore((state) =>
    selectFocusedPaneId(state, workspace.key),
  );
  const openFiles = useMemo(() => listOpenFiles(layout, focusedPaneId), [layout, focusedPaneId]);
  const [collapsed, setCollapsed] = useState(false);
  const toggleCollapsed = useCallback(() => setCollapsed((current) => !current), []);
  const header = useRowHover();
  const headerAccessibilityState = useMemo(() => ({ expanded: !collapsed }), [collapsed]);
  const closeTab = useCallback((tabId: string) => void commands.tabs.close(tabId), [commands]);
  const closeAll = useCallback(
    () =>
      void closeWorkspaceTabs(
        workspace.key,
        openFiles.map((file) => file.tabId),
        "files",
      ),
    [openFiles, workspace.key],
  );
  const title = t("workspace.fileExplorer.openFiles");
  const closeLabel = t("workspace.tabs.menu.close");
  const closeAllLabel = t("workspace.fileExplorer.closeAll");
  const revealsWithoutHover = useRevealsWithoutHover();
  const isCompact = useIsCompactFormFactor();
  const showsCloseAll = header.isHovered || revealsWithoutHover;
  const closeAllButton = useMemo(
    () => (
      <View style={[styles.closeSlot, !showsCloseAll && styles.closeSlotHidden]}>
        <ToolbarButton
          label={closeAllLabel}
          compact={isCompact}
          onPress={closeAll}
          testID="file-explorer-open-files-close-all"
        >
          <ThemedCopyX
            size={paneContentToolbarIconSize(isCompact)}
            uniProps={mutedIconColorMapping}
          />
        </ToolbarButton>
      </View>
    ),
    [closeAll, closeAllLabel, isCompact, showsCloseAll],
  );

  if (openFiles.length === 0) {
    return null;
  }

  return (
    <View style={styles.section} testID="file-explorer-open-files">
      <PressRow
        style={[
          workspaceTreeRowStyles.row,
          styles.row,
          header.isHovered && workspaceTreeRowStyles.active,
        ]}
        highlightStyle={workspaceTreeRowStyles.active}
        contentStyle={styles.rowContent}
        onPointerEnter={header.onPointerEnter}
        onPointerLeave={header.onPointerLeave}
        onPress={toggleCollapsed}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={headerAccessibilityState}
        aria-expanded={!collapsed}
        pressTestID="file-explorer-open-files-header"
        actions={closeAllButton}
      >
        <TreeChevron expanded={!collapsed} />
        <Text style={header.isHovered ? styles.titleLit : styles.title} numberOfLines={1}>
          {title}
        </Text>
      </PressRow>
      {collapsed ? null : (
        <ScrollView style={styles.list} testID="file-explorer-open-files-list">
          {openFiles.map((file) => (
            <OpenFileRow
              key={file.tabId}
              file={file}
              closeLabel={closeLabel}
              onReveal={commands.tabs.reveal}
              onClose={closeTab}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => {
  const title = {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    userSelect: "none",
  } as const;
  return {
    section: {
      flexShrink: 0,
      paddingVertical: theme.spacing[1],
      borderBottomWidth: theme.borderWidth[1],
      borderBottomColor: theme.colors.border,
    },
    row: {
      paddingLeft: treeRowPaddingLeft(0),
    },
    rowContent: {
      flex: 1,
      minWidth: 0,
      alignItems: "center",
      gap: WORKSPACE_TREE_ICON_LABEL_GAP,
    },
    // The tree's chevron column, left empty as it is for a file, so icons share the tree's rail.
    disclosureColumn: {
      width: WORKSPACE_TREE_ICON_SIZE,
      flexShrink: 0,
    },
    title: { ...title, color: theme.colors.foregroundMuted },
    titleLit: { ...title, color: theme.colors.foreground },
    name: {
      flexShrink: 1,
      minWidth: 0,
      color: theme.colors.foreground,
      fontSize: theme.fontSize.base,
      userSelect: "none",
    },
    directory: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.foregroundMuted,
      fontSize: theme.fontSize.sm,
      userSelect: "none",
    },
    // As tall as the row's icon, so the button's larger frame overflows it and never grows the row.
    closeSlot: {
      height: WORKSPACE_TREE_ICON_SIZE,
      justifyContent: "center",
      marginLeft: theme.spacing[1],
      marginRight: iconButtonChromeHang("small"),
    },
    closeSlotHidden: {
      opacity: 0,
      pointerEvents: "none",
    },
    list: {
      flexGrow: 0,
      maxHeight: MAX_VISIBLE_ROWS * ROW_HEIGHT,
    },
  };
});
