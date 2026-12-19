import { describe, expect, it } from "vitest";
import { buildPlaionSearchMatcher, findPlaionSearchRanges } from "./search-query.js";

const base = { query: "foo", caseSensitive: false, wholeWord: false, regex: false };

function ranges(query: Partial<typeof base>, text: string) {
  const built = buildPlaionSearchMatcher({ ...base, ...query });
  if (!built.ok) throw new Error(built.message);
  return findPlaionSearchRanges(text, built.matcher);
}

describe("buildPlaionSearchMatcher", () => {
  it("ignores case unless asked", () => {
    expect(ranges({}, "Foo foo")).toEqual([
      [0, 3],
      [4, 7],
    ]);
    expect(ranges({ caseSensitive: true }, "Foo foo")).toEqual([[4, 7]]);
  });

  it("reads a plain query literally", () => {
    expect(ranges({ query: "a.b(" }, "a.b( axb(")).toEqual([[0, 4]]);
  });

  it("reads a regex as a pattern", () => {
    expect(ranges({ regex: true, query: "fo+" }, "fooo f")).toEqual([[0, 4]]);
  });

  it("keeps a whole word from touching word characters", () => {
    expect(ranges({ wholeWord: true }, "foo foobar _foo foo")).toEqual([
      [0, 3],
      [16, 19],
    ]);
  });

  it("reports an invalid regex", () => {
    expect(buildPlaionSearchMatcher({ ...base, regex: true, query: "(" }).ok).toBe(false);
  });

  it("gives the reason without the pattern it built around the query", () => {
    const built = buildPlaionSearchMatcher({ ...base, regex: true, wholeWord: true, query: "(a" });
    expect(built).toEqual({ ok: false, message: "Unterminated group" });
  });

  it("skips empty hits without looping", () => {
    expect(ranges({ regex: true, query: "x*" }, "axxb")).toEqual([[1, 3]]);
  });
});
