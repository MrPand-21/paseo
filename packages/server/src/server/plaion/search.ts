import { promises as fs } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { ChildProcess } from "node:child_process";
import {
  PLAION_SEARCH_MAX_MATCHES,
  type PlaionSearchMatch,
  type PlaionSearchRequest,
  type PlaionSearchResponsePayload,
} from "@getpaseo/protocol/plaion/search";
import {
  buildPlaionSearchMatcher,
  findPlaionSearchRanges,
  type PlaionSearchQuery,
} from "@getpaseo/protocol/plaion/search-query";
import { DAEMON_STATE_ACCESS_MESSAGE, type DaemonStateGuard } from "../daemon-state-guard.js";
import type { SessionInboundMessage, SessionOutboundMessage } from "../messages.js";
import { spawnProcess } from "../../utils/spawn.js";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_SCAN_FILES = 20_000;
const SEARCH_DEADLINE_MS = 15_000;
const MAX_TEXT_LENGTH = 300;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"]);

type Engine = "rg" | "git" | "scan";
type SearchResult = Omit<PlaionSearchResponsePayload, "requestId">;
type SearchError = NonNullable<SearchResult["error"]>;

interface RawMatch {
  path: string;
  line: number;
  text: string;
}

interface EngineResult {
  matches: PlaionSearchMatch[];
  truncated: boolean;
}

export function buildRipgrepArgs(query: PlaionSearchQuery, target = "."): string[] {
  return [
    "--no-config",
    "--null",
    "--line-number",
    "--with-filename",
    "--no-heading",
    "--color=never",
    "--no-messages",
    "--hidden",
    "--glob=!.git",
    `--max-filesize=${MAX_FILE_BYTES}`,
    query.caseSensitive ? "--case-sensitive" : "--ignore-case",
    ...(query.wholeWord ? ["--word-regexp"] : []),
    ...(query.regex ? [] : ["--fixed-strings"]),
    "--regexp",
    query.query,
    "--",
    target,
  ];
}

/** git grep reads fixed strings only: its regex dialect differs from the one that marks hits. */
export function buildGitGrepArgs(query: PlaionSearchQuery, target = "."): string[] {
  return [
    "grep",
    "-I",
    "--null",
    "--line-number",
    "--no-color",
    "--untracked",
    "--exclude-standard",
    query.caseSensitive ? "--no-ignore-case" : "--ignore-case",
    ...(query.wholeWord ? ["--word-regexp"] : []),
    "--fixed-strings",
    "-e",
    query.query,
    "--",
    target,
  ];
}

/** `path\0line:text`, which is what `rg --null --line-number` prints. */
export function parseRipgrepLine(line: string): RawMatch | null {
  const nul = line.indexOf("\0");
  if (nul <= 0) return null;
  const colon = line.indexOf(":", nul + 1);
  const lineNumber = Number(line.slice(nul + 1, colon));
  if (colon < 0 || !Number.isInteger(lineNumber) || lineNumber < 1) return null;
  return { path: stripDotSlash(line.slice(0, nul)), line: lineNumber, text: line.slice(colon + 1) };
}

/** `path\0line\0text`, which is what `git grep --null --line-number` prints. */
export function parseGitGrepLine(line: string): RawMatch | null {
  const first = line.indexOf("\0");
  const second = line.indexOf("\0", first + 1);
  const lineNumber = Number(line.slice(first + 1, second));
  if (first <= 0 || second < 0 || !Number.isInteger(lineNumber) || lineNumber < 1) return null;
  return {
    path: stripDotSlash(line.slice(0, first)),
    line: lineNumber,
    text: line.slice(second + 1),
  };
}

function stripDotSlash(value: string): string {
  return value.startsWith("./") ? value.slice(2) : value;
}

/** Cuts a long line to a window around its first hit and moves the hit ranges with it. */
export function toSearchMatch(raw: RawMatch, hits: [number, number][]): PlaionSearchMatch {
  const clean = raw.text.replace(/\r$/, "");
  const indent = clean.length - clean.trimStart().length;
  const firstHit = hits[0]?.[0] ?? 0;
  const start = firstHit - indent > MAX_TEXT_LENGTH / 4 ? firstHit - 40 : indent;
  const text = clean.slice(start, start + MAX_TEXT_LENGTH);
  const ranges: [number, number][] = [];
  for (const [from, to] of hits) {
    const begin = Math.max(from - start, 0);
    const end = Math.min(to - start, text.length);
    if (end > begin) ranges.push([begin, end]);
  }
  return { path: raw.path, line: raw.line, text, ranges };
}

class ResultCollector {
  readonly matches: PlaionSearchMatch[] = [];
  truncated = false;

  constructor(private readonly matcher: RegExp) {}

  /** False once the cap is reached, which is the signal to stop the engine. */
  add(raw: RawMatch): boolean {
    if (this.matches.length >= PLAION_SEARCH_MAX_MATCHES) {
      this.truncated = true;
      return false;
    }
    this.matches.push(toSearchMatch(raw, findPlaionSearchRanges(raw.text, this.matcher)));
    return true;
  }

  result(): EngineResult {
    return { matches: this.matches, truncated: this.truncated };
  }
}

class SearchAborted extends Error {}

class EngineUnavailable extends Error {}

class InvalidRegex extends Error {}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new SearchAborted();
}

async function runLineEngine(input: {
  command: string;
  args: string[];
  cwd: string;
  signal: AbortSignal;
  collector: ResultCollector;
  parse: (line: string) => RawMatch | null;
  failureIsUnavailable: (code: number | null, stderr: string) => boolean;
}): Promise<void> {
  const { signal, collector } = input;
  throwIfAborted(signal);
  let child: ChildProcess;
  try {
    child = spawnProcess(input.command, input.args, {
      cwd: input.cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new EngineUnavailable();
  }
  const stdout = child.stdout;
  if (!stdout) throw new EngineUnavailable();
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(0, 4096);
  });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once("error", () => reject(new EngineUnavailable()));
    child.once("close", (code) => resolve(code));
  });
  exit.catch(() => undefined);
  const stop = () => child.kill("SIGKILL");
  signal.addEventListener("abort", stop, { once: true });
  const timeout = setTimeout(() => {
    collector.truncated = true;
    stop();
  }, SEARCH_DEADLINE_MS);
  try {
    for await (const line of createInterface({ input: stdout, crlfDelay: Infinity })) {
      const raw = input.parse(line);
      if (raw && !collector.add(raw)) {
        stop();
        break;
      }
    }
    const code = await exit;
    throwIfAborted(signal);
    if (!collector.truncated && collector.matches.length === 0 && (code ?? 0) > 1) {
      if (/regex parse error|error parsing regex/i.test(stderr)) {
        throw new InvalidRegex(
          /^error: (.+)$/m.exec(stderr)?.[1] ?? stderr.replace(/^rg: /, "").trim(),
        );
      }
      if (input.failureIsUnavailable(code, stderr)) throw new EngineUnavailable();
      throw new Error(stderr.trim() || `${input.command} exited with ${code}`);
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
    stop();
  }
}

async function listGitFiles(cwd: string, signal: AbortSignal): Promise<string[] | null> {
  let child: ChildProcess;
  try {
    child = spawnProcess(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "."],
      { cwd, shell: false, stdio: ["ignore", "pipe", "ignore"], signal },
    );
  } catch {
    return null;
  }
  const chunks: Buffer[] = [];
  child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
  const code = await new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
  if (code !== 0) return null;
  return Buffer.concat(chunks)
    .toString("utf8")
    .split("\0")
    .filter((name) => name.length > 0);
}

async function* walkDirectory(root: string, signal: AbortSignal): AsyncGenerator<string> {
  const pending = [""];
  while (pending.length > 0) {
    throwIfAborted(signal);
    const directory = pending.pop() as string;
    const entries = await fs
      .readdir(path.join(root, directory), { withFileTypes: true })
      .catch(() => []);
    for (const entry of entries) {
      const relative = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) pending.push(relative);
      } else if (entry.isFile()) {
        yield relative;
      }
    }
  }
}

async function readTextFile(file: string): Promise<string | null> {
  try {
    const stats = await fs.stat(file);
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return null;
    const bytes = await fs.readFile(file);
    return bytes.subarray(0, 8000).includes(0) ? null : bytes.toString("utf8");
  } catch {
    return null;
  }
}

/** Reads files itself, from the git file list if there is one, else from a directory walk. */
async function runScan(input: {
  cwd: string;
  path?: string;
  signal: AbortSignal;
  collector: ResultCollector;
  matcher: RegExp;
}): Promise<void> {
  const { cwd, signal, collector, matcher } = input;
  const listed = input.path ? [input.path] : await listGitFiles(cwd, signal);
  const files = listed ?? walkDirectory(cwd, signal);
  const deadline = Date.now() + SEARCH_DEADLINE_MS;
  let scanned = 0;
  for await (const relative of files) {
    throwIfAborted(signal);
    if (++scanned > MAX_SCAN_FILES || Date.now() > deadline) {
      collector.truncated = true;
      return;
    }
    const content = await readTextFile(path.join(cwd, relative));
    if (content === null) continue;
    const lines = content.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      matcher.lastIndex = 0;
      if (
        matcher.test(lines[index]) &&
        !collector.add({ path: relative, line: index + 1, text: lines[index] })
      ) {
        return;
      }
    }
  }
}

function isInsideWorkspace(relativePath: string): boolean {
  return (
    relativePath.length > 0 &&
    !path.isAbsolute(relativePath) &&
    !relativePath.split(/[\\/]/).includes("..")
  );
}

function isMissingExecutable(code: number | null, stderr: string): boolean {
  return code === 128 || /not a git repository/i.test(stderr);
}

/**
 * Searches `cwd` with ripgrep when it is installed. Without it, a plain-text query goes to
 * `git grep` and a regex query to a Node scan, because only the Node scan reads a regex the way
 * the app marks its hits. All three honour `.gitignore` and skip binary and oversized files.
 */
export async function searchPlaionWorkspace(input: {
  cwd: string;
  query: PlaionSearchQuery;
  signal: AbortSignal;
  path?: string;
  engines?: readonly Engine[];
}): Promise<SearchResult> {
  const { cwd, query, signal, engines } = input;
  const target = input.path ?? ".";
  const built = buildPlaionSearchMatcher(query);
  if (!built.ok) {
    return failureResult({ code: "invalid_regex", message: built.message });
  }
  const collector = new ResultCollector(built.matcher);
  const attempts: { engine: Engine; run: () => Promise<void> }[] = [
    {
      engine: "rg",
      run: () =>
        runLineEngine({
          command: process.platform === "win32" ? "rg.exe" : "rg",
          args: buildRipgrepArgs(query, target),
          cwd,
          signal,
          collector,
          parse: parseRipgrepLine,
          failureIsUnavailable: () => false,
        }),
    },
    ...(query.regex
      ? []
      : [
          {
            engine: "git" as const,
            run: () =>
              runLineEngine({
                command: "git",
                args: buildGitGrepArgs(query, target),
                cwd,
                signal,
                collector,
                parse: parseGitGrepLine,
                failureIsUnavailable: isMissingExecutable,
              }),
          },
        ]),
    {
      engine: "scan",
      run: () => runScan({ cwd, path: input.path, signal, collector, matcher: built.matcher }),
    },
  ];
  try {
    for (const attempt of attempts) {
      if (engines && !engines.includes(attempt.engine)) continue;
      try {
        await attempt.run();
        return successResult(attempt.engine, collector.result());
      } catch (error) {
        if (!(error instanceof EngineUnavailable)) throw error;
      }
    }
    return failureResult({ code: "failed", message: "No search engine is available" });
  } catch (error) {
    if (error instanceof SearchAborted) {
      return failureResult({ code: "cancelled", message: "Search cancelled" });
    }
    if (error instanceof InvalidRegex) {
      return failureResult({ code: "invalid_regex", message: error.message });
    }
    return failureResult({
      code: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function successResult(engine: Engine, result: EngineResult): SearchResult {
  return {
    matches: result.matches,
    fileCount: new Set(result.matches.map((match) => match.path)).size,
    truncated: result.truncated,
    engine,
    error: null,
  };
}

function failureResult(error: SearchError): SearchResult {
  return { matches: [], fileCount: 0, truncated: false, engine: null, error };
}

export interface PlaionSearchSessionOptions {
  emit(message: SessionOutboundMessage): void;
  daemonState: DaemonStateGuard;
}

/** Answers the `plaion.search.*` requests of one client session. */
export class PlaionSearchSession {
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly options: PlaionSearchSessionOptions) {}

  /** Undefined when `message` is not one of this session's requests. */
  dispatch(message: SessionInboundMessage): Promise<void> | undefined {
    return message.type === "plaion.search.request" ? this.handleSearch(message) : undefined;
  }

  dispose(): void {
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
  }

  private async handleSearch(request: PlaionSearchRequest): Promise<void> {
    this.running.get(request.searchId)?.abort();
    const controller = new AbortController();
    this.running.set(request.searchId, controller);
    const { requestId } = request;
    let result: SearchResult;
    const { path: onlyPath } = request;
    if (onlyPath !== undefined && !isInsideWorkspace(onlyPath)) {
      result = failureResult({ code: "failed", message: "Path is outside the workspace" });
    } else if (
      this.options.daemonState.reachesDaemonState({
        cwd: request.cwd,
        relativePath: onlyPath ?? ".",
      })
    ) {
      result = failureResult({ code: "failed", message: DAEMON_STATE_ACCESS_MESSAGE });
    } else if (request.query.length === 0) {
      result = successResult("scan", { matches: [], truncated: false });
    } else {
      result = await searchPlaionWorkspace({
        cwd: request.cwd,
        query: request,
        path: onlyPath,
        signal: controller.signal,
      });
    }
    if (this.running.get(request.searchId) === controller) this.running.delete(request.searchId);
    this.options.emit({ type: "plaion.search.response", payload: { ...result, requestId } });
  }
}
