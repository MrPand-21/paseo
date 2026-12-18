import { describe, expect, it } from "vitest";
import { getFileIconSvg, getFolderIconSvg } from "./symbols-file-icons";

const defaultFile = getFileIconSvg("thing.qqq");
const defaultFolder = getFolderIconSvg("some-folder-nobody-names");

describe("getFileIconSvg", () => {
  it("prefers a whole file name over its extension", () => {
    const json = getFileIconSvg("data.json");
    expect(json).not.toBe(defaultFile);
    expect(getFileIconSvg("package.json")).not.toBe(json);
    expect(getFileIconSvg("tsconfig.json")).not.toBe(json);
    expect(getFileIconSvg("tsconfig.json")).not.toBe(getFileIconSvg("package.json"));
  });

  it("matches names without an extension", () => {
    expect(getFileIconSvg("Dockerfile")).not.toBe(defaultFile);
    expect(getFileIconSvg("Makefile")).not.toBe(defaultFile);
    expect(getFileIconSvg("LICENSE")).not.toBe(defaultFile);
  });

  it("prefers the longest extension", () => {
    const ts = getFileIconSvg("total.ts");
    expect(getFileIconSvg("total.test.ts")).not.toBe(ts);
    expect(getFileIconSvg("global.d.ts")).not.toBe(ts);
    expect(getFileIconSvg("global.d.ts")).not.toBe(getFileIconSvg("total.test.ts"));
    expect(getFileIconSvg("button.spec.tsx")).not.toBe(getFileIconSvg("button.tsx"));
  });

  it("falls back to a shorter extension when a longer one is unknown", () => {
    expect(getFileIconSvg("archive.2024.backup.ts")).toBe(getFileIconSvg("total.ts"));
  });

  it("treats a dotfile's name as its extension", () => {
    expect(getFileIconSvg(".gitignore")).not.toBe(defaultFile);
    expect(getFileIconSvg(".dockerignore")).toBe(getFileIconSvg("nested.dockerignore"));
  });

  it("ignores case", () => {
    expect(getFileIconSvg("DOCKERFILE")).toBe(getFileIconSvg("Dockerfile"));
    expect(getFileIconSvg("README.MD")).toBe(getFileIconSvg("readme.md"));
    expect(getFileIconSvg("Main.PY")).toBe(getFileIconSvg("main.py"));
  });

  it("covers languages the theme maps by language id", () => {
    for (const file of ["index.php", "App.vue", "server.mts", "settings.ini"]) {
      expect(getFileIconSvg(file)).not.toBe(defaultFile);
    }
  });

  it("gives a file whose own icon was left out the icon of its extension", () => {
    expect(getFileIconSvg("rspack.config.ts")).toBe(getFileIconSvg("total.ts"));
  });

  it("uses the default icon for names that match nothing", () => {
    expect(getFileIconSvg("thing")).toBe(defaultFile);
    expect(getFileIconSvg("trailing.")).toBe(defaultFile);
    expect(getFileIconSvg("constructor")).toBe(defaultFile);
    expect(getFileIconSvg("x.toString")).toBe(defaultFile);
  });
});

describe("getFolderIconSvg", () => {
  it("gives named folders their own icon", () => {
    const named = ["src", "docs", "node_modules", ".git", ".github", "tests"].map(getFolderIconSvg);
    for (const svg of named) expect(svg).not.toBe(defaultFolder);
    expect(new Set(named).size).toBe(named.length);
  });

  it("ignores case", () => {
    expect(getFolderIconSvg("SRC")).toBe(getFolderIconSvg("src"));
  });

  it("uses the default folder for any other name", () => {
    expect(getFolderIconSvg("constructor")).toBe(defaultFolder);
    expect(defaultFolder).not.toBe(defaultFile);
  });
});

describe("the icon table", () => {
  it("keeps ids unique across icons, because inline SVGs share one document on web", () => {
    const idsOf = (svg: string) => svg.match(/\bid="[^"]+"/g) ?? [];
    const withIds = ["Main.java", "data.csv", "app.svelte", "schema.xml"].map(getFileIconSvg);
    const ids = withIds.flatMap(idsOf);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
