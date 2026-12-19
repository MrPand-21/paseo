import { execFileSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { ensureExplorerSidebar, openChangesTreePanel } from "../support/helpers/workspace-tabs";

const FILE = "src/total.ts";

let workspace: SeededWorkspace;

test.beforeAll(async () => {
  workspace = await seedWorkspace({
    repoPrefix: "fork-changes-commit-",
    repo: { withRemote: true, files: [{ path: FILE, content: "export const total = 1;\n" }] },
  });
  // The helper puts the bare remote inside the project; keep it out of the status.
  await writeFile(path.join(workspace.repoPath, ".git/info/exclude"), "remote.git/\n");
});

test.afterAll(async () => {
  await workspace?.cleanup();
});

function git(args: string[], cwd = workspace.repoPath): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function lastCommitSubject(): string {
  return git(["log", "-1", "--format=%s"]);
}

function remoteCommitSubject(): string {
  return git(["log", "-1", "--format=%s", "main"], path.join(workspace.repoPath, "remote.git"));
}

async function edit(content: string): Promise<void> {
  await writeFile(path.join(workspace.repoPath, FILE), content);
}

interface CommitSection {
  explorer: Locator;
  section: Locator;
  message: Locator;
  commit: Locator;
  files: Locator;
}

async function openCommitSection(page: Page): Promise<CommitSection> {
  await page.setViewportSize({ width: 1500, height: 900 });
  await gotoWorkspace(page, workspace.workspaceId);
  await openChangesTreePanel(page);
  const explorer = await ensureExplorerSidebar(page);
  const section = explorer.getByTestId("changes-commit-section");
  await expect(section).toBeVisible({ timeout: 30_000 });
  return {
    explorer,
    section,
    message: section.getByTestId("changes-commit-message"),
    commit: section.getByTestId("changes-commit-button"),
    files: explorer.getByTestId(/^diff-tree-file-\d+$/),
  };
}

test("Changes pane commits with a typed message and pushes, and the header has no git button", async ({
  page,
}, testInfo) => {
  const { explorer, section, message, commit, files } = await openCommitSection(page);
  const uncommittedCount = explorer
    .getByTestId("workspace-tab-changes_tree")
    .getByTestId("workspace-tab-count");

  await test.step("The header no longer carries the git split button", async () => {
    await expect(page.getByTestId("changes-primary-cta")).toHaveCount(0);
    await expect(page.getByTestId("changes-primary-cta-caret")).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("header-without-git-button.png"),
      clip: { x: 0, y: 0, width: 1500, height: 120 },
    });
  });

  await test.step("A clean, synced workspace shows a disabled Up to date button", async () => {
    await expect(files).toHaveCount(0);
    await expect(commit).toBeDisabled();
    await expect(commit).toContainText("Up to date");
  });

  await test.step("Pull, Push and the other git actions sit in the section's menu", async () => {
    await section.getByTestId("changes-commit-more").click();
    const menu = page.getByTestId("changes-commit-more-menu");
    await expect(menu.getByTestId("changes-menu-pull")).toBeVisible();
    await expect(menu.getByTestId("changes-menu-push")).toBeVisible();
    await expect(menu.getByTestId("changes-menu-pull-and-push")).toBeVisible();
    await expect(menu.getByTestId("workspace-archive-action")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });

  await test.step("Commit sends the typed message and clears the field", async () => {
    await edit("export const total = 2;\n");
    await expect(files).toHaveCount(1, { timeout: 30_000 });
    await expect(uncommittedCount).toHaveText("1", { timeout: 30_000 });
    await expect(commit).toBeEnabled();
    await expect(commit).toContainText("Commit");

    await message.fill("Count two\n\nThe total was off by one.");
    await explorer.screenshot({ path: testInfo.outputPath("changes-commit-section.png") });
    await page.screenshot({ path: testInfo.outputPath("changes-commit-section-page.png") });
    await commit.click();

    await expect(message).toHaveValue("", { timeout: 30_000 });
    await expect(uncommittedCount).toHaveCount(0, { timeout: 30_000 });
    await expect(commit).toContainText("Push ↑1", { timeout: 30_000 });
    expect(lastCommitSubject()).toBe("Count two");
    expect(git(["log", "-1", "--format=%b"])).toBe("The total was off by one.");
    expect(git(["status", "--porcelain"])).toBe("");
  });

  await test.step("Push sends the commit to the remote and empties the list", async () => {
    // "All changes" still lists the commit, because the remote does not have it yet.
    await expect(files).toHaveCount(1);
    expect(remoteCommitSubject()).toBe("Initial commit");
    await expect(commit).toBeEnabled({ timeout: 30_000 });
    await commit.click();
    await expect.poll(remoteCommitSubject, { timeout: 30_000 }).toBe("Count two");
    await expect(files).toHaveCount(0, { timeout: 30_000 });
    await expect(commit).toBeDisabled({ timeout: 30_000 });
    await expect(commit).toContainText("Up to date");
  });
});

test("Cmd+Enter in the message field commits", async ({ page }) => {
  const { explorer, message, commit, files } = await openCommitSection(page);
  await explorer.getByTestId("changes-diff-status-trigger").click();
  await page.getByTestId("changes-diff-mode-uncommitted").click();
  await expect(explorer.getByTestId("changes-diff-status-trigger")).toContainText("Uncommitted");

  await edit("export const total = 3;\n");
  await expect(files).toHaveCount(1, { timeout: 30_000 });
  await expect(commit).toBeEnabled();

  await message.fill("Count three");
  await message.press("ControlOrMeta+Enter");

  await expect(message).toHaveValue("", { timeout: 30_000 });
  await expect(files).toHaveCount(0, { timeout: 30_000 });
  expect(lastCommitSubject()).toBe("Count three");
});

interface FakeOpenAi {
  baseUrl: string;
  requests: { authorization: string | undefined; body: { input?: string } }[];
  answerWith(status: number, body: unknown): void;
  close(): Promise<void>;
}

async function startFakeOpenAi(): Promise<FakeOpenAi> {
  let answer: (response: ServerResponse) => void = (response) => response.end();
  const requests: FakeOpenAi["requests"] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      requests.push({
        authorization: request.headers.authorization,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      answer(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    answerWith(status, body) {
      answer = (response) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

test("Generate recap writes the commit message and reports a rejected key", async ({ page }) => {
  const paseoHome = process.env.E2E_PASEO_HOME;
  if (!paseoHome) throw new Error("The e2e daemon has no home to configure.");
  const configPath = path.join(paseoHome, "plaion.json");
  const openAi = await startFakeOpenAi();
  await writeFile(
    configPath,
    JSON.stringify({ openai: { apiKey: "sk-e2e-recap", baseUrl: openAi.baseUrl } }),
  );

  try {
    const { section, message, commit } = await openCommitSection(page);
    const recap = section.getByTestId("changes-commit-recap");

    await test.step("Recap is unavailable with nothing to commit", async () => {
      await expect(recap).toBeDisabled();
    });

    await test.step("Recap replaces the message with the model's answer", async () => {
      await edit("export const total = 4;\n");
      await expect(commit).toContainText("Commit", { timeout: 30_000 });
      await expect(recap).toBeEnabled();
      await message.fill("wip");
      openAi.answerWith(200, {
        output: [
          { type: "reasoning" },
          {
            type: "message",
            content: [{ type: "output_text", text: "Count four\n\nThe total grew again." }],
          },
        ],
      });

      await recap.click();

      await expect(message).toHaveValue("Count four\n\nThe total grew again.", {
        timeout: 30_000,
      });
      expect(openAi.requests).toHaveLength(1);
      expect(openAi.requests[0].authorization).toBe("Bearer sk-e2e-recap");
      expect(openAi.requests[0].body.input).toContain("+export const total = 4;");
    });

    await test.step("A rejected key shows one line and keeps the message", async () => {
      openAi.answerWith(401, { error: { message: "Incorrect API key provided" } });

      await recap.click();

      await expect(page.getByTestId("app-toast-message")).toHaveText(
        "OpenAI rejected the API key.",
        { timeout: 30_000 },
      );
      await expect(message).toHaveValue("Count four\n\nThe total grew again.");
      await expect(recap).toBeEnabled();
    });
  } finally {
    await rm(configPath, { force: true });
    await openAi.close();
  }
});
