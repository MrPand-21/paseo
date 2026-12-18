export type ShellSide = "left" | "right";

/**
 * Window edge the Workspaces sidebar docks on; Explorer docks on the other.
 * "right" matches VS Code: Explorer left, Workspaces right. "left" is the upstream arrangement;
 * build with `EXPO_PUBLIC_PASEO_SIDEBAR_SIDE=left` to get it, which upstream's browser specs
 * assert. Compact overlays keep their upstream edges either way.
 */
export const SIDEBAR_SIDE: ShellSide =
  process.env.EXPO_PUBLIC_PASEO_SIDEBAR_SIDE === "left" ? "left" : "right";

export interface DockSides {
  /** Window edge the panel docks against. */
  readonly side: ShellSide;
  /** Panel edge facing the workspace. It carries the divider and the resize handle. */
  readonly innerEdge: ShellSide;
  /** Top window corner the docked panel covers. */
  readonly corner: "top-left" | "top-right";
  /** Width change per point the resize handle moves to the right. */
  readonly dragSign: 1 | -1;
}

export function oppositeSide(side: ShellSide): ShellSide {
  return side === "left" ? "right" : "left";
}

export function resolveDockSides(side: ShellSide): DockSides {
  if (side === "left") {
    return { side, innerEdge: "right", corner: "top-left", dragSign: 1 };
  }
  return { side, innerEdge: "left", corner: "top-right", dragSign: -1 };
}

export const SIDEBAR_DOCK = resolveDockSides(SIDEBAR_SIDE);
export const EXPLORER_DOCK = resolveDockSides(oppositeSide(SIDEBAR_SIDE));

/**
 * The shell rows list the sidebar before the content and the center before Explorer.
 * Reversing the rows swaps the docks without changing mount order.
 */
export const SHELL_ROW_DIRECTION = SIDEBAR_DOCK.side === "left" ? "row" : "row-reverse";
