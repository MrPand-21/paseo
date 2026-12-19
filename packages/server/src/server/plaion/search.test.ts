import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PLAION_SEARCH_MAX_MATCHES } from "@getpaseo/protocol/plaion/search";
import type { PlaionSearchQuery } from "@getpaseo/protocol/plaion/search-query";
import { isPlatform } from "../../test-utils/platform.js";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { DaemonStateGuard } from "../daemon-state-guard.js";
import type { SessionInboundMessage, SessionOutboundMessage } from "../messages.js";
import {
  buildGitGrepArgs,
  buildRipgrepArgs,
  parseGitGrepLine,
  parseRipgrepLine,
  PlaionSearchSession,
  searchPlaionWorkspace,
  toSearchMatch,
} from "./search.js";

const plain: PlaionSearchQuery = {
  query: "needle",
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

describe("query building", () => {
  it("reads a plain query as an ignore-case fixed string", () => {
    const args = buildRipgrepArgs(plain);
    expect(args).toContain("--ignore-case");
    expect(args).toContain("--fixed-strings");
    expect(args).not.toContain("--word-regexp");
    expect(args.slice(-4)).toEqual(["--regexp", "needle", "--", "."]);
  });

  it("maps each toggle to its own ripgrep flag", () => {
    const args = buildRipgrepArgs({ ...plain, caseSensitive: true, wholeWord: true, regex: true });
    expect(args).toContain("--case-sensitive");
    expect(args).not.toContain("--ignore-case");
    expect(args).toContain("--word-regexp");
    expect(args).not.toContain("--fixed-strings");
  });

  it("passes a query that starts with a dash as the pattern, not a flag", () => {
    const args = buildRipgrepArgs({ ...plain, query: "--files" });
    expect(args.slice(-4)).toEqual(["--regexp", "--files", "--", "."]);
    expect(buildGitGrepArgs({ ...plain, query: "--files" }).slice(-4)).toEqual([
      "-e",
      "--files",
      "--",
      ".",
    ]);
  });

  it("limits the search to one file when given a path", () => {
    expect(buildRipgrepArgs(plain, "src/a.ts").slice(-2)).toEqual(["--", "src/a.ts"]);
    expect(buildGitGrepArgs(plain, "src/a.ts").slice(-2)).toEqual(["--", "src/a.ts"]);
  });

  it("maps the toggles to git grep, always as a fixed string", () => {
    const args = buildGitGrepArgs({ ...plain, caseSensitive: true, wholeWord: true });
    expect(args).toContain("--no-ignore-case");
    expect(args).toContain("--word-regexp");
    expect(args).toContain("--fixed-strings");
    expect(buildGitGrepArgs(plain)).toContain("--ignore-case");
  });
});

describe("result parsing", () => {
  it("parses a ripgrep line and drops the leading ./", () => {
    expect(parseRipgrepLine("./src/a.ts\x0012:const needle = 1;")).toEqual({
      path: "src/a.ts",
      line: 12,
      text: "const needle = 1;",
    });
  });

  it("keeps colons inside the matched text", () => {
    expect(parseRipgrepLine("a.ts\x003:{ a: needle }")?.text).toBe("{ a: needle }");
  });

  it("parses a git grep line", () => {
    expect(parseGitGrepLine("src/a.ts\x0012\x00const needle = 1;")).toEqual({
      path: "src/a.ts",
      line: 12,
      text: "const needle = 1;",
    });
  });

  it("rejects lines that are not matches", () => {
    expect(parseRipgrepLine("no separator")).toBeNull();
    expect(parseGitGrepLine("a.ts\x00x\x00text")).toBeNull();
  });

  it("drops indentation and keeps the hit ranges aligned to the text", () => {
    const match = toSearchMatch({ path: "a.ts", line: 1, text: "    let needle = 1;\r" }, [
      [8, 14],
    ]);
    expect(match.text).toBe("let needle = 1;");
    expect(match.ranges).toEqual([[4, 10]]);
    expect(match.text.slice(4, 10)).toBe("needle");
  });

  it("cuts a long line to a window around its first hit", () => {
    const text = `${"x".repeat(1000)}needle${"y".repeat(1000)}`;
    const match = toSearchMatch({ path: "a.ts", line: 1, text }, [[1000, 1006]]);
    expect(match.text.length).toBeLessThanOrEqual(300);
    const [start, end] = match.ranges[0];
    expect(match.text.slice(start, end)).toBe("needle");
  });
});

function hasRipgrep(): boolean {
  return spawnSync("rg", ["--version"], { stdio: "ignore" }).status === 0;
}

describe.skipIf(isPlatform("win32"))("searching a workspace", () => {
  let root: string;

  beforeEach(async () => {
    root = await createTempDir("plaion-search-");
    execFileSync("git", ["init", "-q"], { cwd: root });
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, ".gitignore"), "ignored.log\n");
    await writeFile(path.join(root, "src/a.ts"), "const Needle = 1;\nlet needles = 2;\nplain\n");
    await writeFile(path.join(root, "b.md"), "# needle\n  indented needle here\n");
    await writeFile(path.join(root, "ignored.log"), "needle in an ignored file\n");
    await writeFile(path.join(root, "image.bin"), Buffer.from([0, 1, 2, ...Buffer.from("needle")]));
  });

  afterEach(async () => {
    await removeTempDir(root);
  });

  const search = (
    query: Partial<PlaionSearchQuery>,
    engines?: ("rg" | "git" | "scan")[],
    onlyPath?: string,
  ) =>
    searchPlaionWorkspace({
      cwd: root,
      query: { ...plain, ...query },
      signal: new AbortController().signal,
      engines,
      path: onlyPath,
    });

  const hits = (result: Pick<Awaited<ReturnType<typeof search>>, "matches">) =>
    result.matches.map((match) => `${match.path}:${match.line}`).sort();

  const matchAt = (result: Awaited<ReturnType<typeof search>>, file: string, line: number) =>
    result.matches.find((match) => match.path === file && match.line === line);

  const engines = [
    ["git", ["git"]],
    ["scan", ["scan"]],
    ...(hasRipgrep() ? [["rg", ["rg"]]] : []),
  ] as const;

  describe.each(engines)("with the %s engine", (engine, only) => {
    const run = (query: Partial<PlaionSearchQuery>) => search(query, [...only]);

    it("finds every line, skipping ignored and binary files", async () => {
      const result = await run({});
      expect(result.error).toBeNull();
      expect(result.engine).toBe(engine);
      expect(hits(result)).toEqual(["b.md:1", "b.md:2", "src/a.ts:1", "src/a.ts:2"]);
      expect(result.fileCount).toBe(2);
      expect(result.truncated).toBe(false);
    });

    it("honours match case", async () => {
      expect(hits(await run({ caseSensitive: true, query: "Needle" }))).toEqual(["src/a.ts:1"]);
      expect(hits(await run({ caseSensitive: true, query: "needle" }))).toEqual([
        "b.md:1",
        "b.md:2",
        "src/a.ts:2",
      ]);
    });

    it("honours whole word", async () => {
      expect(hits(await run({ wholeWord: true }))).toEqual(["b.md:1", "b.md:2", "src/a.ts:1"]);
    });

    it("marks each hit in the line it returns", async () => {
      const result = await run({ query: "needle", caseSensitive: true });
      const line = matchAt(result, "b.md", 2);
      expect(line?.text).toBe("indented needle here");
      const [start, end] = line?.ranges[0] ?? [0, 0];
      expect(line?.text.slice(start, end)).toBe("needle");
    });

    it("searches only the one file it is given", async () => {
      const result = await search({}, [...only], "src/a.ts");
      expect(result.error).toBeNull();
      expect(result.engine).toBe(engine);
      expect(hits(result)).toEqual(["src/a.ts:1", "src/a.ts:2"]);
      expect(result.fileCount).toBe(1);
    });
  });

  describe("on a machine without ripgrep", () => {
    let bin: string;
    let savedPath: string | undefined;

    beforeEach(async () => {
      bin = await createTempDir("plaion-search-bin-");
      const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      await symlink(git, path.join(bin, "git"));
      savedPath = process.env.PATH;
      process.env.PATH = bin;
    });

    afterEach(async () => {
      process.env.PATH = savedPath;
      await removeTempDir(bin);
    });

    it("answers a plain query through git grep", async () => {
      const result = await search({});
      expect(result.engine).toBe("git");
      expect(hits(result)).toEqual(["b.md:1", "b.md:2", "src/a.ts:1", "src/a.ts:2"]);
    });

    it("answers a regex query through the Node scan", async () => {
      const result = await search({ regex: true, query: "Needle|plain", caseSensitive: true });
      expect(result.engine).toBe("scan");
      expect(hits(result)).toEqual(["src/a.ts:1", "src/a.ts:3"]);
    });

    it("answers a current-file query through git grep", async () => {
      const result = await search({}, undefined, "b.md");
      expect(result.engine).toBe("git");
      expect(hits(result)).toEqual(["b.md:1", "b.md:2"]);
    });
  });

  describe("a client session", () => {
    let paseoHome: string;

    beforeEach(async () => {
      paseoHome = await createTempDir("plaion-search-home-");
    });

    afterEach(async () => {
      await removeTempDir(paseoHome);
    });

    const request = (requestId: string, query: string): SessionInboundMessage => ({
      type: "plaion.search.request",
      cwd: root,
      ...plain,
      query,
      searchId: "tab-1",
      requestId,
    });

    type Answer = Extract<SessionOutboundMessage, { type: "plaion.search.response" }>;

    const answerTo = (answers: Answer[], requestId: string) =>
      answers.find(({ payload }) => payload.requestId === requestId)?.payload;

    const openSession = () => {
      const answers: Answer[] = [];
      const session = new PlaionSearchSession({
        emit: (message) => {
          if (message.type === "plaion.search.response") answers.push(message);
        },
        daemonState: new DaemonStateGuard({ paseoHome }),
      });
      return { session, answers };
    };

    it("cancels the running search when the same tab asks again", async () => {
      const { session, answers } = openSession();
      const first = session.dispatch(request("first", "needle"));
      const second = session.dispatch(request("second", "plain"));
      await Promise.all([first, second]);
      const cancelled = answerTo(answers, "first");
      const answered = answerTo(answers, "second");
      expect(cancelled?.error?.code).toBe("cancelled");
      expect(answered?.error).toBeNull();
      expect(answered && hits(answered)).toEqual(["src/a.ts:3"]);
    });

    it("refuses a path that leaves the workspace", async () => {
      const { session, answers } = openSession();
      await session.dispatch({ ...request("outside", "needle"), path: "../secret.txt" });
      expect(answers[0]?.payload.error?.code).toBe("failed");
      expect(answers[0]?.payload.matches).toEqual([]);
    });
  });

  it("reads a regex through the Node scan the way the app marks it", async () => {
    const result = await search({ regex: true, query: "Needle|plain", caseSensitive: true });
    expect(result.engine).toBe(hasRipgrep() ? "rg" : "scan");
    expect(hits(result)).toEqual(["src/a.ts:1", "src/a.ts:3"]);
  });

  it("falls back to the Node scan outside a git repository", async () => {
    const plainDirectory = await createTempDir("plaion-search-plain-");
    try {
      await writeFile(path.join(plainDirectory, "a.txt"), "needle\n");
      await mkdir(path.join(plainDirectory, "node_modules"));
      await writeFile(path.join(plainDirectory, "node_modules/b.txt"), "needle\n");
      const result = await searchPlaionWorkspace({
        cwd: plainDirectory,
        query: plain,
        signal: new AbortController().signal,
        engines: ["git", "scan"],
      });
      expect(result.engine).toBe("scan");
      expect(result.matches.map((match) => match.path)).toEqual(["a.txt"]);
    } finally {
      await removeTempDir(plainDirectory);
    }
  });

  it("reports an invalid regex instead of failing", async () => {
    const result = await search({ regex: true, query: "(unclosed" });
    expect(result.error?.code).toBe("invalid_regex");
    expect(result.matches).toEqual([]);
  });

  it("stops at the cap and says the list is cut", async () => {
    const lines = Array.from({ length: PLAION_SEARCH_MAX_MATCHES + 50 }, () => "needle").join("\n");
    await writeFile(path.join(root, "many.txt"), lines);
    const result = await search({ query: "needle" }, ["git"]);
    expect(result.matches).toHaveLength(PLAION_SEARCH_MAX_MATCHES);
    expect(result.truncated).toBe(true);
  });

  it.each(engines.filter(([engine]) => engine !== "scan"))(
    "answers when the %s engine has far more output than the cap",
    async (_engine, only) => {
      const lines = Array.from(
        { length: PLAION_SEARCH_MAX_MATCHES * 15 },
        (_, index) => `entry ${index} needle value`,
      ).join("\n");
      await writeFile(path.join(root, "flood.txt"), lines);
      const result = await search({ query: "needle" }, [...only]);
      expect(result.error).toBeNull();
      expect(result.matches).toHaveLength(PLAION_SEARCH_MAX_MATCHES);
      expect(result.truncated).toBe(true);
    },
  );

  it("answers a cancelled search", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await searchPlaionWorkspace({
      cwd: root,
      query: plain,
      signal: controller.signal,
    });
    expect(result.error?.code).toBe("cancelled");
  });
});
