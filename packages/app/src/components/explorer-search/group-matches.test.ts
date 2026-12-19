import { describe, expect, it } from "vitest";
import { flattenSearchGroups, groupSearchMatches } from "./group-matches";

const match = (path: string, line: number) => ({ path, line, text: "x", ranges: [] });

describe("groupSearchMatches", () => {
  it("groups by file in path order and sorts each file's matches by line", () => {
    const groups = groupSearchMatches([
      match("src/b.ts", 9),
      match("a.md", 3),
      match("src/b.ts", 2),
    ]);
    expect(groups.map((group) => group.path)).toEqual(["a.md", "src/b.ts"]);
    expect(groups[1].matches.map((entry) => entry.line)).toEqual([2, 9]);
    expect(groups[1]).toMatchObject({ name: "b.ts", directory: "src" });
    expect(groups[0]).toMatchObject({ name: "a.md", directory: "" });
  });

  it("lists each file row before its match rows", () => {
    const rows = flattenSearchGroups(groupSearchMatches([match("a.md", 1), match("a.md", 4)]));
    expect(rows.map((row) => row.kind)).toEqual(["file", "match", "match"]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(3);
  });
});
