import { describe, expect, it } from "vitest";
import {
  EMPTY_NAVIGATION_HISTORY,
  findStepIndex,
  recordLocation,
  type NavigationDirection,
  type NavigationHistory,
  type NavigationLocation,
} from "./history";

function tabIn(workspaceId: string, tabId: string): NavigationLocation {
  return { serverId: "host", workspaceId, tab: { tabId, filePath: null } };
}

function fileIn(workspaceId: string, filePath: string, tabId = `file_${filePath}`) {
  return { serverId: "host", workspaceId, tab: { tabId, filePath } };
}

function emptyWorkspace(workspaceId: string): NavigationLocation {
  return { serverId: "host", workspaceId, tab: null };
}

function visit(...locations: NavigationLocation[]): NavigationHistory {
  return locations.reduce(
    (history, location) => recordLocation(history, location),
    EMPTY_NAVIGATION_HISTORY,
  );
}

function step(
  history: NavigationHistory,
  direction: NavigationDirection,
  canVisit: (location: NavigationLocation) => boolean = () => true,
): NavigationHistory {
  const index = findStepIndex(history, direction, canVisit);
  return index === null ? history : { ...history, index };
}

function current(history: NavigationHistory): NavigationLocation | undefined {
  return history.entries[history.index];
}

describe("recordLocation", () => {
  it("appends each new location and moves the cursor to it", () => {
    const history = visit(tabIn("a", "agent_1"), fileIn("a", "src/a.ts"), tabIn("a", "agent_2"));

    expect(history.entries).toEqual([
      tabIn("a", "agent_1"),
      fileIn("a", "src/a.ts"),
      tabIn("a", "agent_2"),
    ]);
    expect(history.index).toBe(2);
  });

  it("records nothing for the location the cursor is already at", () => {
    const history = visit(tabIn("a", "agent_1"));

    expect(recordLocation(history, tabIn("a", "agent_1"))).toBe(history);
  });

  it("treats a file as the same location whatever tab id shows it", () => {
    const history = visit(fileIn("a", "src/a.ts", "file_src/a.ts"));

    expect(recordLocation(history, fileIn("a", "src/a.ts", "tab_9"))).toBe(history);
  });

  it("treats one tab id showing another file as a new location", () => {
    const history = visit(fileIn("a", "src/a.ts", "tab_1"), fileIn("a", "src/b.ts", "tab_1"));

    expect(history.entries).toHaveLength(2);
  });

  it("keeps the same tab id in two workspaces apart", () => {
    const history = visit(tabIn("a", "files"), tabIn("b", "files"));

    expect(history.entries).toHaveLength(2);
  });

  it("records a location again when it is revisited later", () => {
    const history = visit(tabIn("a", "agent_1"), tabIn("a", "agent_2"), tabIn("a", "agent_1"));

    expect(history.entries).toHaveLength(3);
  });

  it("drops the forward entries when the user moves somewhere new after going back", () => {
    const visited = visit(tabIn("a", "agent_1"), tabIn("a", "agent_2"), tabIn("a", "agent_3"));
    const wentBack = step(step(visited, "back"), "back");

    const history = recordLocation(wentBack, tabIn("a", "agent_4"));

    expect(history.entries).toEqual([tabIn("a", "agent_1"), tabIn("a", "agent_4")]);
    expect(history.index).toBe(1);
    expect(findStepIndex(history, "forward", () => true)).toBeNull();
  });

  it("drops the oldest entries past the limit", () => {
    let history = EMPTY_NAVIGATION_HISTORY;
    for (let count = 1; count <= 5; count += 1) {
      history = recordLocation(history, tabIn("a", `agent_${count}`), 3);
    }

    expect(history.entries).toEqual([
      tabIn("a", "agent_3"),
      tabIn("a", "agent_4"),
      tabIn("a", "agent_5"),
    ]);
    expect(history.index).toBe(2);
  });

  it("lets a workspace's first tab take the entry recorded before it had one", () => {
    const history = visit(tabIn("a", "agent_1"), emptyWorkspace("b"), tabIn("b", "agent_2"));

    expect(history.entries).toEqual([tabIn("a", "agent_1"), tabIn("b", "agent_2")]);
    expect(history.index).toBe(1);
  });

  it("does not repeat an entry when a workspace empties and shows the same tab again", () => {
    const history = visit(tabIn("a", "agent_1"), emptyWorkspace("a"), tabIn("a", "agent_1"));

    expect(history.entries).toEqual([tabIn("a", "agent_1")]);
    expect(history.index).toBe(0);
  });
});

describe("findStepIndex", () => {
  const visited = visit(tabIn("a", "agent_1"), fileIn("a", "src/a.ts"), tabIn("b", "agent_2"));

  it("moves the cursor back and forward without changing the entries", () => {
    const back = step(visited, "back");
    expect(current(back)).toEqual(fileIn("a", "src/a.ts"));

    const backAgain = step(back, "back");
    expect(current(backAgain)).toEqual(tabIn("a", "agent_1"));

    const forward = step(backAgain, "forward");
    expect(current(forward)).toEqual(fileIn("a", "src/a.ts"));
    expect(forward.entries).toBe(visited.entries);
  });

  it("has nowhere to go at either end", () => {
    const oldest = step(step(visited, "back"), "back");

    expect(findStepIndex(visited, "forward", () => true)).toBeNull();
    expect(findStepIndex(oldest, "back", () => true)).toBeNull();
    expect(findStepIndex(EMPTY_NAVIGATION_HISTORY, "back", () => true)).toBeNull();
  });

  it("records nothing when a step lands on its entry", () => {
    const back = step(visited, "back");

    expect(recordLocation(back, fileIn("a", "src/a.ts"))).toBe(back);
  });

  it("skips entries that can no longer be shown", () => {
    const history = visit(
      tabIn("a", "agent_1"),
      tabIn("a", "terminal_1"),
      tabIn("a", "terminal_2"),
      tabIn("a", "agent_2"),
    );
    const isAgent = (location: NavigationLocation) => location.tab?.tabId.startsWith("agent_");

    const back = step(history, "back", (location) => isAgent(location) === true);
    expect(current(back)).toEqual(tabIn("a", "agent_1"));

    const forward = step(back, "forward", (location) => isAgent(location) === true);
    expect(current(forward)).toEqual(tabIn("a", "agent_2"));
  });

  it("has nowhere to go when every entry that way is gone", () => {
    const history = visit(tabIn("a", "terminal_1"), tabIn("a", "agent_1"));

    expect(findStepIndex(history, "back", () => false)).toBeNull();
  });

  it("passes over an entry that shows the location the cursor is at", () => {
    const history = visit(
      tabIn("a", "agent_1"),
      tabIn("a", "agent_2"),
      tabIn("a", "terminal_1"),
      tabIn("a", "agent_2"),
    );
    const terminalClosed = (location: NavigationLocation) => location.tab?.tabId !== "terminal_1";

    expect(current(step(history, "back", terminalClosed))).toEqual(tabIn("a", "agent_1"));
  });
});
