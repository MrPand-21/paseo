import { describe, expect, it } from "vitest";
import { parseFindQuery } from "./find-query";

describe("parseFindQuery", () => {
  it.each([
    [":12", { kind: "line", line: 12 }],
    [":12:5", { kind: "line", line: 12, column: 5 }],
    [":12:", { kind: "line", line: 12 }],
    [" :7 ", { kind: "line", line: 7 }],
    [":0", { kind: "line", line: 0 }],
    [":007:003", { kind: "line", line: 7, column: 3 }],
    [":9".padEnd(400, "9"), { kind: "line", line: Number.MAX_SAFE_INTEGER }],
  ])("reads %j as a go-to-line", (input, expected) => {
    expect(parseFindQuery(input)).toEqual(expected);
  });

  it.each(["", ":", "::", ":abc", ":12abc", ":12:5:3", ":-3", "12", "a:12", "foo"])(
    "keeps %j as a normal search",
    (input) => {
      expect(parseFindQuery(input)).toEqual({ kind: "find", text: input });
    },
  );
});
