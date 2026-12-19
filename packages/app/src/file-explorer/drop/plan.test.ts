import { describe, expect, it } from "vitest";
import {
  dropDirectoryForRow,
  dropHighlightRowRange,
  pathAfterMove,
  planTreeMove,
  type DraggedTreeEntry,
} from "./plan";

function file(path: string): DraggedTreeEntry {
  return { path, name: path.slice(path.lastIndexOf("/") + 1), kind: "file", size: 1 };
}

function folder(path: string): DraggedTreeEntry {
  return { path, name: path.slice(path.lastIndexOf("/") + 1), kind: "directory", size: 0 };
}

describe("planTreeMove", () => {
  describe.each([
    { host: "a host that moves entries itself", hostMoves: true, via: "host" },
    { host: "a host without a move request", hostMoves: false, via: "copy" },
  ] as const)("on $host", ({ hostMoves, via }) => {
    it("moves a file into another folder under its own name", () => {
      expect(planTreeMove(file("README.md"), "docs", hostMoves)).toEqual({
        kind: "move",
        via,
        destinationPath: "docs/README.md",
      });
      expect(planTreeMove(file("src/app/layout.tsx"), "src/ui", hostMoves)).toEqual({
        kind: "move",
        via,
        destinationPath: "src/ui/layout.tsx",
      });
    });

    it("moves a nested file to the workspace root", () => {
      expect(planTreeMove(file("src/total.ts"), ".", hostMoves)).toEqual({
        kind: "move",
        via,
        destinationPath: "total.ts",
      });
    });

    it("does nothing when the file is dropped on the folder it is already in", () => {
      expect(planTreeMove(file("src/total.ts"), "src", hostMoves)).toEqual({ kind: "none" });
      expect(planTreeMove(file("README.md"), ".", hostMoves)).toEqual({ kind: "none" });
    });

    it("refuses a folder dropped on itself or on one of its descendants", () => {
      expect(planTreeMove(folder("src"), "src", hostMoves)).toEqual({ kind: "none" });
      expect(planTreeMove(folder("src"), "src/nested", hostMoves)).toEqual({ kind: "none" });
      expect(planTreeMove(folder("src"), "src/nested/deep", hostMoves)).toEqual({ kind: "none" });
    });

    it("does nothing when a folder is dropped on its current parent", () => {
      expect(planTreeMove(folder("src/nested"), "src", hostMoves)).toEqual({ kind: "none" });
    });
  });

  it("reports a folder aimed at another folder as unsupported when the host cannot move it", () => {
    expect(planTreeMove(folder("src/nested"), "docs", false)).toEqual({
      kind: "folder-unsupported",
    });
    expect(planTreeMove(folder("src/nested"), ".", false)).toEqual({ kind: "folder-unsupported" });
    // A sibling with a shared name prefix is not a descendant.
    expect(planTreeMove(folder("src"), "src-old", false)).toEqual({ kind: "folder-unsupported" });
  });

  it("moves a folder into another folder when the host can move it", () => {
    expect(planTreeMove(folder("src/nested"), "docs", true)).toEqual({
      kind: "move",
      via: "host",
      destinationPath: "docs/nested",
    });
    expect(planTreeMove(folder("src/nested"), ".", true)).toEqual({
      kind: "move",
      via: "host",
      destinationPath: "nested",
    });
    expect(planTreeMove(folder("src"), "src-old", true)).toEqual({
      kind: "move",
      via: "host",
      destinationPath: "src-old/src",
    });
  });
});

describe("pathAfterMove", () => {
  it("carries the moved entry and everything under it to the new place", () => {
    expect(pathAfterMove("src/nested", "src/nested", "docs/nested")).toBe("docs/nested");
    expect(pathAfterMove("src/nested/deep.ts", "src/nested", "docs/nested")).toBe(
      "docs/nested/deep.ts",
    );
    expect(pathAfterMove("src/nested/a/b.ts", "src/nested", "nested")).toBe("nested/a/b.ts");
  });

  it("leaves a path outside the moved entry where it is", () => {
    expect(pathAfterMove("src/total.ts", "src/nested", "docs/nested")).toBe("src/total.ts");
    expect(pathAfterMove("src/nested-old/a.ts", "src/nested", "docs/nested")).toBe(
      "src/nested-old/a.ts",
    );
  });
});

describe("dropDirectoryForRow", () => {
  it("targets a folder row's own folder and a file row's parent", () => {
    expect(dropDirectoryForRow({ path: "src", kind: "directory" })).toBe("src");
    expect(dropDirectoryForRow({ path: "src/total.ts", kind: "file" })).toBe("src");
    expect(dropDirectoryForRow({ path: "README.md", kind: "file" })).toBe(".");
  });
});

describe("dropHighlightRowRange", () => {
  const rows = ["docs", "src", "src/nested", "src/nested/a.ts", "src/total.ts", "README.md"];

  it("covers a folder and its visible descendants", () => {
    expect(dropHighlightRowRange(rows, "src")).toEqual({ first: 1, last: 4 });
    expect(dropHighlightRowRange(rows, "src/nested")).toEqual({ first: 2, last: 3 });
  });

  it("covers only the row of a collapsed folder", () => {
    expect(dropHighlightRowRange(rows, "docs")).toEqual({ first: 0, last: 0 });
  });

  it("keeps a draft row inside the folder it was opened in", () => {
    expect(dropHighlightRowRange(["src", null, "src/total.ts", "README.md"], "src")).toEqual({
      first: 0,
      last: 2,
    });
  });

  it("has no row range for the workspace root or a folder that is not listed", () => {
    expect(dropHighlightRowRange(rows, ".")).toBeNull();
    expect(dropHighlightRowRange(rows, "missing")).toBeNull();
  });
});
