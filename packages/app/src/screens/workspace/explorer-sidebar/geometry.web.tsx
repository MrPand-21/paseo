import { useCallback, useState } from "react";
import { View, StyleSheet } from "react-native";
import { ResizeHandle } from "@/components/resize-handle";
import {
  resolveExplorerSidebarDockSizes,
  resolveExplorerSidebarWidth,
} from "@/components/explorer-sidebar-layout";
import { EXPLORER_DOCK } from "@/shell-layout/sides";
import type { ExplorerGeometryInput, ExplorerGeometry } from "./geometry-types";

// The split handle sits between a first and a second pane; Explorer is whichever one its dock side
// makes it. A handle on Explorer's right edge centers its hit area so part of it stays inside the
// clipped dock.
const EXPLORER_IS_FIRST = EXPLORER_DOCK.side === "left";
const EXPLORER_SIZE_INDEX = EXPLORER_IS_FIRST ? 0 : 1;
const HIT_AREA_ALIGNMENT = EXPLORER_IS_FIRST ? "center" : "end";

export function useExplorerGeometry({
  width,
  minWidth,
  containerWidth,
  onResize,
}: ExplorerGeometryInput): ExplorerGeometry {
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const requestedWidth =
    previewWidth !== null
      ? resolveExplorerSidebarWidth({ requestedWidth: previewWidth, containerWidth, minWidth })
      : width;
  const dockSizes = resolveExplorerSidebarDockSizes({ requestedWidth, containerWidth, minWidth });
  const sizes = EXPLORER_IS_FIRST ? [dockSizes[1], dockSizes[0]] : dockSizes;
  const preview = useCallback(
    (_id: string, next: number[]) => {
      setPreviewWidth(
        resolveExplorerSidebarWidth({
          requestedWidth: next[EXPLORER_SIZE_INDEX] * containerWidth,
          containerWidth,
          minWidth,
        }),
      );
    },
    [containerWidth, minWidth],
  );
  const commit = useCallback(
    (_id: string, next: number[]) => {
      setPreviewWidth(null);
      onResize(
        resolveExplorerSidebarWidth({
          requestedWidth: next[EXPLORER_SIZE_INDEX] * containerWidth,
          containerWidth,
          minWidth,
        }),
      );
    },
    [containerWidth, minWidth, onResize],
  );
  return {
    dockWidth: requestedWidth,
    dragging: false,
    panelStyle: undefined,
    resizeHandle: (
      <View style={EXPLORER_IS_FIRST ? styles.resizeOnRight : styles.resizeOnLeft}>
        <ResizeHandle
          testID="workspace-explorer-sidebar-resize-handle"
          direction="horizontal"
          hitAreaAlignment={HIT_AREA_ALIGNMENT}
          groupId="explorer-sidebar"
          index={0}
          sizes={sizes}
          containerSize={containerWidth}
          onPreviewResizeSplit={preview}
          onResizeSplit={commit}
        />
      </View>
    ),
  };
}

const styles = StyleSheet.create({
  resizeOnLeft: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    zIndex: 2,
    flexDirection: "row",
  },
  resizeOnRight: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 2,
    flexDirection: "row",
  },
});
