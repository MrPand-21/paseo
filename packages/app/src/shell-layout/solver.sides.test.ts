import { describe, expect, it } from "vitest";
import { solveShellLayout } from "./solver";
import type { ShellIntent, ViewportSnapshot } from "./types";
import { ZERO_SAFE_AREA_INSETS } from "./viewport-model";

const MAC_TRAFFIC_LIGHTS = { x: 0, y: 0, width: 78, height: 45 };
const WINDOWS_CONTROLS = { x: 1142, y: 0, width: 138, height: 36 };

function makeViewport(overrides: Partial<ViewportSnapshot> = {}): ViewportSnapshot {
  return {
    width: 1280,
    height: 800,
    safeArea: ZERO_SAFE_AREA_INSETS,
    topBand: null,
    divisions: [],
    verticalBarEdge: "none",
    verticalBar: null,
    occlusions: [],
    fontScale: 1,
    ...overrides,
  };
}

function makeIntent(overrides: Partial<ShellIntent> = {}): ShellIntent {
  return {
    chromeEnabled: true,
    focusMode: false,
    leadingWantedDocked: true,
    leadingPreferredWidth: 320,
    trailingWantedOpen: true,
    trailingPreferredWidth: 320,
    trailingMinWidth: 240,
    centerMinWidth: 0,
    activeOverlay: "none",
    floatingHeaderEligible: false,
    hasTopLeftWindowControls: false,
    touchPrimaryPointer: false,
    sidebarSide: "right",
    ...overrides,
  };
}

describe("solveShellLayout with the sidebar docked on the right", () => {
  it("keeps the same widths as the left arrangement", () => {
    const right = solveShellLayout(makeViewport(), makeIntent());
    const left = solveShellLayout(makeViewport(), makeIntent({ sidebarSide: "left" }));
    expect(right.leading.width).toBe(left.leading.width);
    expect(right.center.width).toBe(left.center.width);
    expect(right.trailing.width).toBe(left.trailing.width);
  });

  it("gives Explorer the macOS traffic-light corner and its tab rail the remaining width", () => {
    const layout = solveShellLayout(
      makeViewport({ occlusions: [MAC_TRAFFIC_LIGHTS] }),
      makeIntent({ hasTopLeftWindowControls: true }),
    );
    expect(layout.chromeCorners).toEqual({
      leading: "top-right",
      center: "none",
      trailing: "top-left",
      sidebarToggleOwner: "content",
    });
    expect(layout.trailing.tabRailWidth).toBe(320 - 78);
  });

  it("returns the traffic-light corner to the center when Explorer is closed", () => {
    const layout = solveShellLayout(
      makeViewport({ occlusions: [MAC_TRAFFIC_LIGHTS] }),
      makeIntent({ hasTopLeftWindowControls: true, trailingWantedOpen: false }),
    );
    expect(layout.chromeCorners.center).toBe("top-left");
    expect(layout.chromeCorners.trailing).toBe("none");
  });

  it("gives the sidebar the right-edge window controls corner", () => {
    const docked = solveShellLayout(makeViewport({ occlusions: [WINDOWS_CONTROLS] }), makeIntent());
    expect(docked.chromeCorners.leading).toBe("top-right");
    expect(docked.chromeCorners.trailing).toBe("top-left");
    expect(docked.trailing.tabRailWidth).toBe(320);

    const collapsed = solveShellLayout(
      makeViewport({ occlusions: [WINDOWS_CONTROLS] }),
      makeIntent({ leadingWantedDocked: false }),
    );
    expect(collapsed.chromeCorners.leading).toBe("none");
    expect(collapsed.chromeCorners.center).toBe("top-right");
    expect(collapsed.chromeCorners.trailing).toBe("top-left");
  });
});
