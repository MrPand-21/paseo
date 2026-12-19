import { describe, expect, it } from "vitest";
import {
  createWorkspaceLayoutWithExplorerSidebar,
  EXPLORER_SIDEBAR_PANE_ID,
  findPaneById,
  seedExplorerSearchTabInLayout,
  type WorkspaceLayout,
} from "./workspace-layout-actions";

function savedExplorerLayout(focusedTabId: string | null, tabIds: string[]): WorkspaceLayout {
  const tabs = tabIds.map((tabId) => ({
    tabId,
    target: { kind: tabId === "files" ? "files" : "changes_tree" },
    createdAt: 1,
  }));
  return {
    root: { kind: "pane", pane: { id: "explorer", tabIds, focusedTabId, tabs } },
    focusedPaneId: null,
  } as unknown as WorkspaceLayout;
}

describe("the Explorer's default tabs", () => {
  it("lists Search, Files and Changes and shows Files first", () => {
    const layout = createWorkspaceLayoutWithExplorerSidebar();
    const pane = findPaneById(layout.root, EXPLORER_SIDEBAR_PANE_ID);
    expect(pane?.tabIds).toEqual(["search", "files", "changes_tree"]);
    expect(pane?.focusedTabId).toBe("files");
  });
});

describe("seedExplorerSearchTabInLayout", () => {
  it("adds Search in front and selects Files in a layout saved on Changes", () => {
    const layout = savedExplorerLayout("changes_tree", ["files", "changes_tree"]);
    const seeded = seedExplorerSearchTabInLayout(layout, "explorer");
    const pane = findPaneById(seeded.root, "explorer");
    expect(pane?.tabIds).toEqual(["search", "files", "changes_tree"]);
    expect(pane?.focusedTabId).toBe("files");
    expect(collectTargetKinds(seeded)).toEqual(["search", "files", "changes_tree"]);
  });

  it("leaves a layout that already has Search as it is", () => {
    const layout = savedExplorerLayout("changes_tree", ["search", "files", "changes_tree"]);
    expect(seedExplorerSearchTabInLayout(layout, "explorer")).toBe(layout);
  });

  it("keeps the selected tab when Files was closed", () => {
    const layout = savedExplorerLayout("changes_tree", ["changes_tree"]);
    const pane = findPaneById(seedExplorerSearchTabInLayout(layout, "explorer").root, "explorer");
    expect(pane?.focusedTabId).toBe("changes_tree");
  });

  it("does nothing without an Explorer pane", () => {
    const layout = savedExplorerLayout(null, []);
    expect(seedExplorerSearchTabInLayout(layout, null)).toBe(layout);
  });
});

function collectTargetKinds(layout: WorkspaceLayout): string[] {
  const root = layout.root as unknown as { pane: { tabs: { target: { kind: string } }[] } };
  return root.pane.tabs.map((tab) => tab.target.kind);
}
