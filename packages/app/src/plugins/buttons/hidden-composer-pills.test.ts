import { describe, expect, it } from "vitest";
import {
  HIDDEN_COMPOSER_PILL_PLUGIN_IDS,
  withoutHiddenComposerPills,
} from "./hidden-composer-pills";

const pill = (pluginId: string, id = "pill") => ({ id, installation: { id: pluginId } });

describe("withoutHiddenComposerPills", () => {
  it("hides the Luma pill and keeps other plugins' pills in order", () => {
    const entries = [pill("review", "a"), pill("paseo-luma", "luma"), pill("lint", "b")];
    expect(withoutHiddenComposerPills(entries).map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  it("lists paseo-luma as hidden", () => {
    expect(HIDDEN_COMPOSER_PILL_PLUGIN_IDS.has("paseo-luma")).toBe(true);
  });

  it("hides every pill of a hidden plugin and none when the list is empty", () => {
    const entries = [pill("x", "1"), pill("x", "2")];
    expect(withoutHiddenComposerPills(entries, new Set(["x"]))).toEqual([]);
    expect(withoutHiddenComposerPills(entries, new Set())).toEqual(entries);
  });
});
