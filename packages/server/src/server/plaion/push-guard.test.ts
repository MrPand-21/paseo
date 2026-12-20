import { describe, expect, it } from "vitest";
import { claudeShellGateMatcher } from "./push-guard-claude.js";
import { isPushGuarded, outwardAction, pushGate } from "./push-guard.js";

describe("outwardAction", () => {
  it.each([
    ["git push", "push"],
    ["git push origin main --force", "push"],
    ["git -C packages/app push", "push"],
    ["git -c user.name=x --no-pager push", "push"],
    ["/usr/bin/git push", "push"],
    ["cd repo && git commit -m done && git push", "push"],
    ["git add . ; GIT_TRACE=1 git push", "push"],
    ["sudo git push", "push"],
    ["timeout 30 git push", "push"],
    ["bash -c 'git push origin HEAD'", "push"],
    ['sh -c "cd x && gh pr merge 4"', "change a pull request"],
    ["echo $(git push)", "push"],
    ["git status\ngit push", "push"],
    ["git subtree push --prefix dist origin pages", "push"],
    ["gh pr create --fill", "change a pull request"],
    ["gh pr merge 12 --squash", "change a pull request"],
    ["gh release create v1.0.0", "publish a release"],
    ["gh release upload v1 app.zip", "publish a release"],
    ["gh api repos/o/r/issues -f title=x", "write to GitHub"],
    ["gh api -X DELETE repos/o/r", "write to GitHub"],
    ["npm publish", "publish a package"],
    ["docker push registry/app", "push an image"],
    ["paseo permit allow abc", "answer a permission request"],
  ])("reads %j as %s", (command, action) => {
    expect(outwardAction(command)).toBe(action);
  });

  it.each([
    "git status",
    "git stash push",
    "git commit -m 'push the button'",
    "git log --grep push",
    "git checkout feature/push-notifications",
    "git pull --rebase",
    "gh pr view 12",
    "gh pr list",
    "gh release list",
    "gh api repos/o/r/pulls/3/comments",
    "gh api -X GET repos/o/r",
    "npm run build",
    "echo git push",
    "grep -r 'git push' docs",
  ])("lets %j run", (command) => {
    expect(outwardAction(command)).toBeNull();
  });
});

describe("the push guard", () => {
  it("covers agents started from WhatsApp only", () => {
    expect(isPushGuarded({ "plaion.source": "whatsapp" })).toBe(true);
    expect(isPushGuarded({ surface: "workspace" })).toBe(false);
    expect(isPushGuarded(undefined)).toBe(false);
  });
});

describe("the Claude hook", () => {
  async function decide(toolInput: unknown) {
    const [hook] = claudeShellGateMatcher(pushGate).hooks;
    const output = await hook!(
      { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: toolInput } as never,
      "tool-1",
      { signal: new AbortController().signal },
    );
    return (output as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput
      ?.permissionDecision;
  }

  it("asks for a push", async () => {
    expect(await decide({ command: "git push" })).toBe("ask");
  });

  it("leaves other commands and other tools alone", async () => {
    expect(await decide({ command: "npm test" })).toBeUndefined();
    expect(await decide({ file_path: "a.ts" })).toBeUndefined();
  });
});
