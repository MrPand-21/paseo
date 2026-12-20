import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTempDirSync, removeTempDirSync } from "../../../../test-utils/temp-dir.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workLine } from "./chat.js";
import { parseGitStatus, readWorkState } from "./work-state.js";

describe("parseGitStatus", () => {
  it("reads the branch, the commits ahead and the changes", () => {
    const output = [
      "# branch.oid 1234",
      "# branch.head fix-login",
      "# branch.upstream origin/fix-login",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb src/a.ts",
      "? notes.txt",
      "",
    ].join("\n");
    expect(parseGitStatus(output)).toEqual({ branch: "fix-login", ahead: 2, uncommitted: 2 });
  });

  it("knows a branch that has no upstream", () => {
    expect(parseGitStatus("# branch.oid 1\n# branch.head new-idea\n")).toEqual({
      branch: "new-idea",
      ahead: null,
      uncommitted: 0,
    });
  });
});

describe("workLine", () => {
  it.each([
    [
      { branch: "main", ahead: 0, uncommitted: 0 },
      "Branch main · 0 commits ahead · 0 uncommitted changes · pushed",
    ],
    [
      { branch: "fix", ahead: 1, uncommitted: 0 },
      "Branch fix · 1 commit ahead · 0 uncommitted changes · not pushed",
    ],
    [
      { branch: "fix", ahead: 0, uncommitted: 3 },
      "Branch fix · 0 commits ahead · 3 uncommitted changes · not pushed",
    ],
    [
      { branch: "idea", ahead: null, uncommitted: 1 },
      "Branch idea · not on the remote yet · 1 uncommitted change · not pushed",
    ],
  ])("writes %j", (state, line) => {
    expect(workLine(state)).toBe(line);
  });
});

describe("readWorkState", () => {
  let root: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd,
      stdio: "pipe",
    });

  beforeEach(() => {
    root = createTempDirSync("plaion-work-state-");
  });

  afterEach(() => {
    removeTempDirSync(root);
  });

  it("follows a checkout from pushed to not pushed", async () => {
    const remote = join(root, "remote.git");
    const work = join(root, "work");
    git(root, "init", "--bare", "-b", "main", remote);
    git(root, "clone", remote, work);
    git(work, "checkout", "-B", "main");
    writeFileSync(join(work, "a.txt"), "one");
    git(work, "add", ".");
    git(work, "commit", "-m", "one");
    git(work, "push", "-u", "origin", "main");
    expect(await readWorkState(work)).toEqual({ branch: "main", ahead: 0, uncommitted: 0 });

    writeFileSync(join(work, "a.txt"), "two");
    git(work, "commit", "-am", "two");
    writeFileSync(join(work, "b.txt"), "new");
    expect(await readWorkState(work)).toEqual({ branch: "main", ahead: 1, uncommitted: 1 });
  });

  it("is null outside a git checkout", async () => {
    expect(await readWorkState(root)).toBeNull();
  });
});
