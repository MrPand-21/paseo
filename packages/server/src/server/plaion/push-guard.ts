/**
 * Plaion fork: which shell commands send work out of the machine, and which agents must ask the
 * owner before running one. The daemon hands the gate to the provider at launch, and the provider
 * turns a gated command into an ordinary permission request, whatever mode the agent runs in.
 */

export const SOURCE_LABEL = "plaion.source";
export const WHATSAPP_SOURCE = "whatsapp";

export function isPushGuarded(labels: Record<string, string> | undefined): boolean {
  return labels?.[SOURCE_LABEL] === WHATSAPP_SOURCE;
}

interface OutwardRule {
  program: string;
  /** Options of the program that take a value, so the value is not read as the subcommand. */
  valueFlags?: readonly string[];
  /** The subcommand words, one set for each position. An empty list matches every use. */
  path: readonly (readonly string[])[];
  action: string;
  /** Narrows the rule to some uses of the subcommand. */
  when?: (args: readonly string[]) => boolean;
}

const GH_WRITE_FLAGS = new Set(["-f", "-F", "--field", "--raw-field", "--input"]);

function ghApiWrites(args: readonly string[]): boolean {
  return args.some((arg, index) => {
    if (GH_WRITE_FLAGS.has(arg.split("=")[0] ?? arg)) return true;
    const method = /^(?:-X|--method)(?:=(.*))?$/.exec(arg);
    if (method) return (method[1] ?? args[index + 1] ?? "").toUpperCase() !== "GET";
    return /^-X(?!GET$)\w+$/i.test(arg);
  });
}

const RULES: readonly OutwardRule[] = [
  {
    program: "git",
    valueFlags: ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"],
    path: [["push", "send-pack"]],
    action: "push",
  },
  { program: "git", valueFlags: ["-C", "-c"], path: [["subtree"], ["push"]], action: "push" },
  {
    program: "gh",
    path: [["pr"], ["create", "merge", "close", "reopen", "ready", "edit", "comment", "review"]],
    action: "change a pull request",
  },
  {
    program: "gh",
    path: [["release"], ["create", "upload", "edit", "delete", "delete-asset"]],
    action: "publish a release",
  },
  {
    program: "gh",
    path: [["repo"], ["create", "delete", "rename", "edit", "archive", "sync", "fork"]],
    action: "change a repository",
  },
  {
    program: "gh",
    path: [["issue"], ["create", "close", "reopen", "edit", "comment", "delete", "transfer"]],
    action: "change an issue",
  },
  { program: "gh", path: [["workflow"], ["run", "enable", "disable"]], action: "run a workflow" },
  { program: "gh", path: [["api"]], action: "write to GitHub", when: ghApiWrites },
  { program: "npm", path: [["publish"]], action: "publish a package" },
  { program: "pnpm", path: [["publish"]], action: "publish a package" },
  { program: "yarn", path: [["publish"]], action: "publish a package" },
  { program: "yarn", path: [["npm"], ["publish"]], action: "publish a package" },
  { program: "bun", path: [["publish"]], action: "publish a package" },
  { program: "cargo", path: [["publish"]], action: "publish a package" },
  { program: "docker", path: [["push"]], action: "push an image" },
  // An agent that answers its own permission requests would approve its own push.
  { program: "paseo", path: [["permit"]], action: "answer a permission request" },
];

const WRAPPERS = new Set([
  "sudo",
  "env",
  "command",
  "builtin",
  "exec",
  "nohup",
  "time",
  "nice",
  "noglob",
  "xargs",
  "timeout",
]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "eval"]);
const MAX_DEPTH = 4;

const SEPARATORS = ";|&(){}`\n";

function closingQuote(line: string, start: number): number {
  const quote = line[start];
  for (let index = start + 1; index < line.length; index += 1) {
    if (line[index] === "\\" && quote === '"') index += 1;
    else if (line[index] === quote) return index;
  }
  return line.length;
}

/** Splits a command line into simple commands, each a list of words with the quotes removed. */
function splitCommands(line: string): string[][] {
  const commands: string[][] = [[]];
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) commands.at(-1)?.push(word);
    word = null;
  };
  let index = 0;
  while (index < line.length) {
    const char = line[index] ?? "";
    if (char === "'" || char === '"') {
      const end = closingQuote(line, index);
      const body = line.slice(index + 1, end);
      word = (word ?? "") + (char === '"' ? body.replace(/\\([\s\S])/g, "$1") : body);
      index = end + 1;
    } else if (char === "\\") {
      const next = line[index + 1] ?? "";
      if (next !== "\n") word = (word ?? "") + next;
      index += 2;
    } else if (SEPARATORS.includes(char) || line.startsWith("$(", index)) {
      endWord();
      commands.push([]);
      index += 1;
    } else if (/\s/.test(char)) {
      endWord();
      index += 1;
    } else {
      word = (word ?? "") + char;
      index += 1;
    }
  }
  endWord();
  return commands.filter((words) => words.length > 0);
}

function programOf(word: string): string {
  return (word.split("/").pop() ?? word).toLowerCase();
}

function matchRule(rule: OutwardRule, args: readonly string[]): boolean {
  let position = 0;
  let index = 0;
  while (position < rule.path.length) {
    const arg = args[index];
    if (arg === undefined) return false;
    index += 1;
    if (arg.startsWith("-")) {
      if (rule.valueFlags?.includes(arg)) index += 1;
      continue;
    }
    if (!rule.path[position]?.includes(arg.toLowerCase())) return false;
    position += 1;
  }
  return rule.when ? rule.when(args.slice(index)) : true;
}

function actionOfWords(words: readonly string[], depth: number): string | null {
  let start = 0;
  // Variable assignments, wrappers such as `sudo` and their options come before the program.
  while (start < words.length) {
    const word = words[start] ?? "";
    const isPrefix =
      /^\w+=/.test(word) ||
      WRAPPERS.has(programOf(word)) ||
      (start > 0 && (word.startsWith("-") || /^\d+[smhd]?$/.test(word)));
    if (!isPrefix) break;
    start += 1;
  }
  const program = programOf(words[start] ?? "");
  const args = words.slice(start + 1);
  if (SHELLS.has(program) && depth < MAX_DEPTH) {
    for (const arg of args) {
      const inner = actionOfLine(arg, depth + 1);
      if (inner) return inner;
    }
    return null;
  }
  for (const rule of RULES) {
    if (rule.program === program && matchRule(rule, args)) return rule.action;
  }
  return null;
}

function actionOfLine(line: string, depth: number): string | null {
  for (const words of splitCommands(line)) {
    const action = actionOfWords(words, depth);
    if (action) return action;
  }
  return null;
}

/**
 * What a shell command sends out of the machine, in words that finish "wants to …", or null when
 * it sends nothing. It reads the command as written: a script, an alias or a tool that pushes
 * inside is not seen.
 */
export function outwardAction(command: string): string | null {
  return actionOfLine(command, 0);
}

/** The reason a guarded agent must ask before running a shell command, or null when it may run. */
export type ShellGate = (command: string) => string | null;

export const pushGate: ShellGate = (command) => {
  const action = outwardAction(command);
  return action ? `Started from WhatsApp: the owner approves before it can ${action}.` : null;
};

/** The shell command a permission request is about, when it is about one. */
export function shellCommandOf(request: {
  input?: Record<string, unknown>;
  detail?: { type: string; command?: unknown };
}): string | null {
  if (request.detail?.type === "shell" && typeof request.detail.command === "string") {
    return request.detail.command;
  }
  const command = request.input?.["command"];
  return typeof command === "string" ? command : null;
}

// Claude Code sends a hook's ask to a person in these modes. In `auto` that is not verified, so a
// gated command is refused there, and a guarded agent starts in the fallback mode instead.
const UNGATED_MODES: Record<string, { modes: readonly string[]; fallback: string }> = {
  claude: { modes: ["auto"], fallback: "acceptEdits" },
};

export function canAskInMode(baseProvider: string, modeId: string | null | undefined): boolean {
  return !UNGATED_MODES[baseProvider]?.modes.includes(modeId ?? "");
}

/** The mode a guarded agent starts in, given the one it would otherwise use. */
export function guardedStartMode(
  baseProvider: string,
  modeId: string | undefined,
): string | undefined {
  return canAskInMode(baseProvider, modeId) ? modeId : UNGATED_MODES[baseProvider]?.fallback;
}
