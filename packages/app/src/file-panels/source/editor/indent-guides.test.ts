import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { guideColumns } from "./indent-guides.web";

const doc = Text.of(["function a() {", "  if (b) {", "", "\treturn 1;", "  }", "}", "", "next();"]);

describe("guideColumns", () => {
  it("measures leading whitespace in columns, expanding tabs", () => {
    expect(guideColumns(doc, 1, 4)).toBe(0);
    expect(guideColumns(doc, 2, 4)).toBe(2);
    expect(guideColumns(doc, 4, 4)).toBe(4);
  });

  it("gives a blank line the shallower indent of the code around it", () => {
    expect(guideColumns(doc, 3, 4)).toBe(2);
    expect(guideColumns(doc, 7, 4)).toBe(0);
  });
});
