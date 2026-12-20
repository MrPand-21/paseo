import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import PanelLeft from "lucide-react-native/icons/panel-left";
import PanelRight from "lucide-react-native/icons/panel-right";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { WINDOW_NO_DRAG_DATASET } from "@/components/desktop/titlebar-drag-region";
import { HeaderToggleButton, headerIconSlotStyle } from "@/components/headers/header-toggle-button";
import { SidebarCloseButton } from "@/components/headers/sidebar-close-button";
import {
  extraMutedIconColorMapping,
  iconButtonChromeGlyphSize,
  mutedIconColorMapping,
} from "@/components/ui/icon-button-chrome";
import { useIsCompactFormFactor, WORKSPACE_SECONDARY_HEADER_HEIGHT } from "@/constants/layout";
import { useDesktopFocusMode } from "@/screens/workspace/use-desktop-focus-mode";
import { EXPLORER_DOCK } from "@/shell-layout/sides";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { useHasWindowChromeObstruction } from "@/utils/desktop-window";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { useWorkspaceRef, useWorkspaceScreenModel } from "@/workspace/context";
import { useIsExplorerSidebarOpen } from "@/workspace-tabs/explorer-sidebar";

const EXPLORER_ON_LEFT = EXPLORER_DOCK.side === "left";
const ThemedPanelRight = withUnistyles(PanelRight);
const ThemedDockedExplorerPanel = withUnistyles(EXPLORER_ON_LEFT ? PanelLeft : PanelRight);

const EXPLORER_TOGGLE_KEYS: ShortcutKey[] = ["mod", "E"];

interface WorkspaceExplorerToggleProps {
  onPress: () => void;
  label: string;
  tooltipLabel: string;
  accessibilityState: { expanded: boolean };
  mobile: boolean;
  style?: StyleProp<ViewStyle>;
}

function WorkspaceExplorerToggle({
  onPress,
  label,
  tooltipLabel,
  accessibilityState,
  mobile,
  style,
}: WorkspaceExplorerToggleProps) {
  return (
    <HeaderToggleButton
      testID="workspace-explorer-toggle"
      onPress={onPress}
      tooltipLabel={tooltipLabel}
      tooltipKeys={EXPLORER_TOGGLE_KEYS}
      tooltipSide={mobile ? "left" : EXPLORER_DOCK.innerEdge}
      style={style}
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={accessibilityState}
    >
      {mobile ? (
        <ThemedPanelRight
          size={iconButtonChromeGlyphSize("large")}
          uniProps={mutedIconColorMapping}
        />
      ) : (
        <ThemedDockedExplorerPanel
          size={iconButtonChromeGlyphSize("large")}
          uniProps={extraMutedIconColorMapping}
        />
      )}
    </HeaderToggleButton>
  );
}

/**
 * The enclosing workspace's Explorer toggle, as the slot each piece of chrome shows it in. Call it
 * outside the workspace's window chrome regions, which would hide the window controls a slot
 * depends on.
 */
export function useWorkspaceExplorerControls() {
  const { serverId, workspaceId, key: workspaceKey } = useWorkspaceRef();
  const { commands } = useWorkspaceScreenModel();
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const focusMode = useDesktopFocusMode();
  const expanded = useIsExplorerSidebarOpen({ isCompact: compact, workspaceKey });
  const hasWorkspace = useWorkspaceDirectory(serverId, workspaceId) !== null;
  const hasLeadingWindowControls = useHasWindowChromeObstruction("top-left");
  const inDesktopTitlebar = hasLeadingWindowControls && hasWorkspace && !compact && !focusMode;
  const onToggle = useCallback(() => {
    commands.explorer.toggle({ isCompact: compact });
  }, [commands, compact]);

  return useMemo(() => {
    const props = {
      label: expanded
        ? t("workspace.tabs.explorerSidebar.close")
        : t("workspace.tabs.explorerSidebar.open"),
      tooltipLabel: t("workspace.tabs.explorerSidebar.toggle"),
      onPress: onToggle,
      accessibilityState: { expanded },
    };

    // The fixed titlebar slot is the window's top-right corner. A left-docked Explorer keeps its
    // toggle in the header instead, clear of the macOS traffic lights.
    if (inDesktopTitlebar && !EXPLORER_ON_LEFT) {
      // Keep the button in the header Tab order. The active rail carves its slot out of the drag region.
      const headerSlot = expanded ? null : (
        <View
          pointerEvents="none"
          style={[headerIconSlotStyle.slot, styles.headerAction]}
          dataSet={WINDOW_NO_DRAG_DATASET}
        />
      );
      return {
        inDesktopTitlebar,
        headerAction: headerSlot,
        compactAction: headerSlot,
        dockAction: (
          <View
            pointerEvents="none"
            style={[headerIconSlotStyle.slot, styles.dockAction]}
            dataSet={WINDOW_NO_DRAG_DATASET}
          />
        ),
        titlebarAction: (
          <View
            pointerEvents="box-none"
            style={styles.titlebarSlot}
            dataSet={WINDOW_NO_DRAG_DATASET}
          >
            <WorkspaceExplorerToggle {...props} mobile={false} />
          </View>
        ),
      };
    }

    return {
      inDesktopTitlebar,
      headerAction: compact ? null : (
        <WorkspaceExplorerToggle {...props} mobile={false} style={styles.headerAction} />
      ),
      compactAction: <WorkspaceExplorerToggle {...props} mobile />,
      dockAction: compact ? (
        <SidebarCloseButton
          label={props.label}
          onPress={onToggle}
          testID="workspace-explorer-toggle"
          accessibilityState={props.accessibilityState}
        />
      ) : null,
      titlebarAction: null,
    };
  }, [compact, expanded, inDesktopTitlebar, onToggle, t]);
}

const styles = StyleSheet.create((theme) => ({
  // Applied only on wide headers (`!compact`), so compact never pulls into the right inset.
  headerAction: {
    marginRight: EXPLORER_ON_LEFT ? 0 : -theme.spacing[2],
    marginLeft: EXPLORER_ON_LEFT ? -theme.spacing[2] : 0,
  },
  dockAction: {
    // The dock divider is absolutely positioned. Match the other headers' content center.
    marginBottom: theme.borderWidth[1],
  },
  titlebarSlot: {
    position: "absolute",
    top: 0,
    right: theme.spacing[1],
    height: WORKSPACE_SECONDARY_HEADER_HEIGHT,
    // Center with the bordered workspace header and Explorer tabs row.
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: "transparent",
    justifyContent: "center",
    zIndex: 1,
  },
}));
