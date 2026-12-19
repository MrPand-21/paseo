import { describe, expect, it } from "vitest";
import {
  dropDirectoryForRow,
  dropHighlightRowRange,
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
  it("moves a file into another folder under its own name", () => {
    expect(planTreeMove(file("README.md"), "docs")).toEqual({
      kind: "move",
      destinationPath: "docs/README.md",
    });
    expect(planTreeMove(file("src/app/layout.tsx"), "src/ui")).toEqual({
      kind: "move",
      destinationPath: "src/ui/layout.tsx",
    });
  });

  it("moves a nested file to the workspace root", () => {
    expect(planTreeMove(file("src/total.ts"), ".")).toEqual({
      kind: "move",
      destinationPath: "total.ts",
    });
  });

  it("does nothing when the file is dropped on the folder it is already in", () => {
    expect(planTreeMove(file("src/total.ts"), "src")).toEqual({ kind: "none" });
    expect(planTreeMove(file("README.md"), ".")).toEqual({ kind: "none" });
  });

  it("refuses a folder dropped on itself or on one of its descendants", () => {
    expect(planTreeMove(folder("src"), "src")).toEqual({ kind: "none" });
    expect(planTreeMove(folder("src"), "src/nested")).toEqual({ kind: "none" });
    expect(planTreeMove(folder("src"), "src/nested/deep")).toEqual({ kind: "none" });
  });

  it("does nothing when a folder is dropped on its current parent", () => {
    expect(planTreeMove(folder("src/nested"), "src")).toEqual({ kind: "none" });
  });

  it("does not treat a sibling with a shared name prefix as a descendant", () => {
    expect(planTreeMove(folder("src"), "src-old")).toEqual({ kind: "folder-unsupported" });
  });

  it("reports a folder aimed at another folder as unsupported", () => {
    expect(planTreeMove(folder("src/nested"), "docs")).toEqual({ kind: "folder-unsupported" });
    expect(planTreeMove(folder("src/nested"), ".")).toEqual({ kind: "folder-unsupported" });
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
