import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveSyntaxColors } from "@getpaseo/highlight/themes";
import { expect, test, type Page } from "../support/fixtures";
import {
  openFileExplorer,
  openFileFromExplorer,
  expectFileTabOpen,
} from "../support/helpers/file-explorer";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { openChangesPanel } from "../support/helpers/workspace-tabs";

const APP_SETTINGS_KEY = "@paseo:app-settings";

/** A `#rrggbb` theme color in the form the browser reports a computed color. */
function cssColor(hex: string): string {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${red}, ${green}, ${blue})`;
}

const DIFF_FIXTURE = [
  "Here is a diff block:",
  "",
  "```diff",
  "diff --git a/src/greet.ts b/src/greet.ts",
  "--- a/src/greet.ts",
  "+++ b/src/greet.ts",
  "@@ -1,3 +1,4 @@ export function greet(name: string) {",
  "   const prefix = 'Hello';",
  "-  return `${prefix}, ${name}`;",
  "+  const trimmed = name.trim();",
  "+  return `${prefix}, ${trimmed}!`;",
  "```",
  "",
  "And a patch block:",
  "",
  "```patch",
  "--- a/README.md",
  "+++ b/README.md",
  "@@ -1,2 +1,2 @@",
  " # Paseo",
  "-Old description",
  "+New description",
  "```",
  "",
  "Plus Ruby, Kotlin, TOML, and SQL:",
  "",
  "```ruby",
  "class Greeter",
  '  def hi(name) = "Hello #{name}"',
  "end",
  "```",
  "",
  "```kotlin",
  'val message: String = "Kotlin ready"',
  "```",
  "",
  "```toml",
  "[server]",
  'host = "localhost"',
  "```",
  "",
  "```sql",
  "SELECT id, name FROM users WHERE active = TRUE;",
  "```",
  "",
  "Zig and a JSX component:",
  "",
  "```zig",
  "comptime var total: u32 = 0;",
  "```",
  "",
  "```tsx",
  'export const Page = () => <HeaderBadge tone="new" />;',
  "```",
].join("\n");

const FILE_DIFF_CONTENT = [
  "diff --git a/app.py b/app.py",
  "index 1111111..2222222 100644",
  "--- a/app.py",
  "+++ b/app.py",
  "@@ -1,3 +1,3 @@ def greet():",
  " print('hello')",
  "-old_value = 1",
  "+new_value = 2",
].join("\n");

async function saveScreenshot(page: Page, name: string): Promise<void> {
  const dir = process.env.PASEO_QA_SCREENSHOT_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name), fullPage: true });
}

function assistantMessages(page: Page) {
  return page.locator("[data-message-id]").filter({ has: page.getByTestId("assistant-message") });
}

test.describe("diff and patch syntax highlighting", () => {
  for (const theme of ["dark", "light"] as const) {
    test(`highlights diff and patch fences in chat (${theme} theme)`, async ({ page }) => {
      await page.addInitScript(
        ({ key, mode }) => {
          localStorage.setItem(key, JSON.stringify({ theme: mode }));
        },
        { key: APP_SETTINGS_KEY, mode: theme },
      );

      const agent = await seedMockAgentWorkspace({
        repoPrefix: `diff-chat-${theme}-`,
        title: `Diff highlight (${theme})`,
        initialPrompt: "Show me the diff and patch.",
        featureValues: { mockAssistantResponse: DIFF_FIXTURE },
      });

      try {
        await agent.client.waitForAgentUpsert(
          agent.agentId,
          (snapshot) => snapshot.status === "idle",
          30_000,
        );
        await openAgentRoute(page, agent);

        const message = assistantMessages(page);
        const expectedColors =
          theme === "dark"
            ? {
                addition: "rgb(152, 195, 121)",
                deletion: "rgb(224, 108, 117)",
                meta: "rgb(92, 99, 112)",
              }
            : {
                addition: "rgb(52, 130, 51)",
                deletion: "rgb(214, 59, 47)",
                meta: "rgb(160, 161, 167)",
              };

        const diffAdd = message.getByText("+  const trimmed = name.trim();", { exact: true });
        const diffDel = message.getByText("-  return `${prefix}, ${name}`;", { exact: true });
        const diffMeta = message.getByText(
          "@@ -1,3 +1,4 @@ export function greet(name: string) {",
          {
            exact: true,
          },
        );
        const patchAdd = message.getByText("+New description", { exact: true });
        const patchDel = message.getByText("-Old description", { exact: true });

        await expect(diffAdd).toBeVisible({ timeout: 30_000 });
        await expect(diffAdd).toHaveCSS("color", expectedColors.addition);
        await expect(diffDel).toHaveCSS("color", expectedColors.deletion);
        await expect(diffMeta).toHaveCSS("color", expectedColors.meta);
        await expect(patchAdd).toHaveCSS("color", expectedColors.addition);
        await expect(patchDel).toHaveCSS("color", expectedColors.deletion);

        const rubyDef = message.getByText("def", { exact: true });
        const kotlinVal = message.getByText("val", { exact: true });
        const tomlHost = message.getByText("host", { exact: true });
        const sqlSelect = message.getByText("SELECT", { exact: true });
        const expectedKeyword = theme === "dark" ? "rgb(198, 120, 221)" : "rgb(166, 38, 164)";
        const expectedProperty = theme === "dark" ? "rgb(209, 154, 102)" : "rgb(152, 104, 1)";
        await expect(rubyDef).toHaveCSS("color", expectedKeyword);
        await expect(kotlinVal).toHaveCSS("color", expectedKeyword);
        await expect(tomlHost).toHaveCSS("color", expectedProperty);
        await expect(sqlSelect).toHaveCSS("color", expectedKeyword);

        const zigKeyword = message.getByText("comptime", { exact: true });
        const jsxComponent = message.getByText("HeaderBadge", { exact: true });
        // "one" is the syntax theme a new install uses.
        const expectedClass = cssColor(resolveSyntaxColors("one", theme).class);
        await expect(zigKeyword).toHaveCSS("color", expectedKeyword);
        await expect(jsxComponent).toHaveCSS("color", expectedClass);

        await saveScreenshot(page, `chat-diff-patch-${theme}.png`);
      } finally {
        await agent.cleanup();
      }
    });
  }

  test("highlights a .diff file in the Files viewer", async ({ page, withWorkspace }) => {
    await page.addInitScript(
      ({ key }) => {
        localStorage.setItem(key, JSON.stringify({ theme: "dark" }));
      },
      { key: APP_SETTINGS_KEY },
    );
    const workspace = await withWorkspace({ prefix: "diff-file-viewer-" });
    await writeFile(path.join(workspace.repoPath, "changes.diff"), FILE_DIFF_CONTENT);

    await workspace.navigateTo();
    await openFileExplorer(page);
    await openFileFromExplorer(page, "changes.diff");
    await expectFileTabOpen(page, "changes.diff");

    const editor = page.getByTestId("file-source-editor").filter({ visible: true });
    await expect(editor).toBeVisible({ timeout: 30_000 });

    const addLine = editor
      .locator(".cm-line", { hasText: "+new_value = 2" })
      .locator("span")
      .first();
    const delLine = editor
      .locator(".cm-line", { hasText: "-old_value = 1" })
      .locator("span")
      .first();
    const metaLine = editor
      .locator(".cm-line", { hasText: "@@ -1,3 +1,3 @@ def greet():" })
      .locator("span")
      .first();

    await expect(addLine).toHaveCSS("color", "rgb(152, 195, 121)");
    await expect(delLine).toHaveCSS("color", "rgb(224, 108, 117)");
    await expect(metaLine).toHaveCSS("color", "rgb(92, 99, 112)");

    await saveScreenshot(page, "files-viewer-diff-dark.png");
  });

  test("highlights a .patch file in the Files viewer (light theme)", async ({
    page,
    withWorkspace,
  }) => {
    await page.addInitScript(
      ({ key }) => {
        localStorage.setItem(key, JSON.stringify({ theme: "light" }));
      },
      { key: APP_SETTINGS_KEY },
    );
    const workspace = await withWorkspace({ prefix: "patch-file-viewer-" });
    await writeFile(path.join(workspace.repoPath, "fix.patch"), FILE_DIFF_CONTENT);

    await workspace.navigateTo();
    await openFileExplorer(page);
    await openFileFromExplorer(page, "fix.patch");
    await expectFileTabOpen(page, "fix.patch");

    const editor = page.getByTestId("file-source-editor").filter({ visible: true });
    await expect(editor).toBeVisible({ timeout: 30_000 });

    const addLine = editor
      .locator(".cm-line", { hasText: "+new_value = 2" })
      .locator("span")
      .first();
    const delLine = editor
      .locator(".cm-line", { hasText: "-old_value = 1" })
      .locator("span")
      .first();
    const metaLine = editor
      .locator(".cm-line", { hasText: "@@ -1,3 +1,3 @@ def greet():" })
      .locator("span")
      .first();

    await expect(addLine).toHaveCSS("color", "rgb(52, 130, 51)");
    await expect(delLine).toHaveCSS("color", "rgb(214, 59, 47)");
    await expect(metaLine).toHaveCSS("color", "rgb(160, 161, 167)");

    await saveScreenshot(page, "files-viewer-patch-light.png");
  });
});

type Rgb = readonly [number, number, number];
type SyntaxRole = "keyword" | "property" | "string" | "comment" | "class" | "deletion";

// The default syntax theme, One, in each app theme.
const SYNTAX_COLORS: Record<"dark" | "light", Record<SyntaxRole, Rgb>> = {
  dark: {
    keyword: [198, 120, 221],
    property: [209, 154, 102],
    string: [152, 195, 121],
    comment: [92, 99, 112],
    class: [229, 192, 123],
    deletion: [224, 108, 117],
  },
  light: {
    keyword: [166, 38, 164],
    property: [152, 104, 1],
    string: [80, 161, 79],
    comment: [160, 161, 167],
    class: [193, 132, 1],
    deletion: [214, 59, 47],
  },
};

const ENV_FILE = [
  "# Database",
  'export DATABASE_URL="postgres://app:${DB_PASSWORD}@localhost:5432/app"',
  "PORT=3000",
  "DEBUG=true",
  "API_HOST=api.example.com # staging",
  'TLS_CERT="-----BEGIN CERTIFICATE-----',
  "MIIDdzCCAl+gAwIBAgIEAgAAuTANBgkqhkiG9w0BAQUFADBaMQswCQYDVQQGEwJJ",
  "AB==",
  '-----END CERTIFICATE-----"',
  "LOG_LEVEL=info",
  "",
].join("\n");

const PRISMA_FILE = [
  "datasource db {",
  '  provider = "postgresql"',
  '  url      = env("DATABASE_URL")',
  "}",
  "",
  "/// A person who can sign in.",
  "model User {",
  "  id    String  @id @default(uuid())",
  "  email String  @unique",
  "  age   Int?",
  "  posts Post[]",
  "  role  Role    @default(USER)",
  "",
  '  @@map("users")',
  "}",
  "",
  "enum Role {",
  "  USER",
  "  ADMIN",
  "}",
  "",
].join("\n");

const LOG_FILE = [
  "2026-12-19 10:20:30 INFO  server listening on http://localhost:6767",
  "2026-12-19 10:20:31 DEBUG loaded 12 plugins",
  "2026-12-19 10:20:35 WARN  slow request took 1532 ms",
  '2026-12-19 10:20:36 ERROR failed to read "config.json"',
  "2026-12-19 10:20:36 FATAL shutting down",
  "",
].join("\n");

const NOTES_FILE = [
  "Release: notes for the next build",
  "",
  'Rename the "Files" tab before 2026-12-24 and close 3 open issues.',
  "Details live at https://example.com/release/notes.",
  "",
].join("\n");

const LICENSE_FILE = [
  "MIT License",
  "",
  "Copyright (c) 2026 Example Authors",
  "",
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction.',
  "",
  "Source: https://opensource.org/license/mit",
  "",
].join("\n");

const EDITOR_CASES: Array<{
  file: string;
  content: string;
  tokens: Array<[text: string, role: SyntaxRole]>;
}> = [
  {
    file: ".env",
    content: ENV_FILE,
    tokens: [
      ["# Database", "comment"],
      ["export", "keyword"],
      ["DATABASE_URL", "property"],
      ["AB==", "string"],
      ["LOG_LEVEL", "property"],
    ],
  },
  {
    file: "schema.prisma",
    content: PRISMA_FILE,
    tokens: [
      ["model", "keyword"],
      ["User", "class"],
      ["email", "property"],
      ["Int", "class"],
      ['"postgresql"', "string"],
      ["/// A person who can sign in.", "comment"],
    ],
  },
  {
    file: "server.log",
    content: LOG_FILE,
    tokens: [
      ["ERROR", "deletion"],
      ["FATAL", "deletion"],
      ["WARN", "class"],
      ["INFO", "comment"],
      ["http://localhost:6767", "string"],
    ],
  },
  {
    file: "notes.txt",
    content: NOTES_FILE,
    tokens: [
      ["Release:", "property"],
      ['"Files"', "string"],
      ["https://example.com/release/notes", "string"],
    ],
  },
  {
    file: "LICENSE",
    content: LICENSE_FILE,
    tokens: [
      ['"Software"', "string"],
      ["https://opensource.org/license/mit", "string"],
    ],
  },
];

const DIFF_CASES: Array<{
  file: string;
  before: string;
  after: string;
  roles: SyntaxRole[];
}> = [
  {
    file: ".env",
    before: ENV_FILE,
    after: ENV_FILE.replace("PORT=3000", "PORT=4000").replace(
      "LOG_LEVEL=info",
      "export LOG_LEVEL=debug",
    ),
    roles: ["keyword", "property"],
  },
  {
    file: "schema.prisma",
    before: PRISMA_FILE,
    after: PRISMA_FILE.replace("  age   Int?", "  name  String?\n  age   Int"),
    roles: ["keyword", "class", "property"],
  },
];

function rgbColor([red, green, blue]: Rgb): string {
  return `rgb(${red}, ${green}, ${blue})`;
}

async function useAppTheme(page: Page, theme: "dark" | "light"): Promise<void> {
  await page.addInitScript(
    ({ key, mode }) => {
      localStorage.setItem(key, JSON.stringify({ theme: mode }));
    },
    { key: APP_SETTINGS_KEY, mode: theme },
  );
}

/** Pixels of the diff canvas painted in `color`, allowing for glyph edge blending. */
async function diffCanvasPixelsPainted(page: Page, color: Rgb): Promise<number> {
  return page
    .getByTestId("git-diff-canvas")
    .filter({ visible: true })
    .first()
    .evaluate((element, [red, green, blue]) => {
      const canvas = element as HTMLCanvasElement;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Diff canvas has no 2D context");
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let painted = 0;
      for (let index = 0; index < data.length; index += 4) {
        const distance = Math.hypot(
          data[index] - red,
          data[index + 1] - green,
          data[index + 2] - blue,
        );
        if (distance < 30) painted += 1;
      }
      return painted;
    }, color);
}

test.describe("env, Prisma and text syntax highlighting", () => {
  for (const theme of ["dark", "light"] as const) {
    test(`colors env, Prisma, log and text files in the Files viewer (${theme} theme)`, async ({
      page,
      withWorkspace,
    }) => {
      test.setTimeout(120_000);
      await useAppTheme(page, theme);
      const workspace = await withWorkspace({ prefix: `syntax-files-${theme}-` });
      for (const { file, content } of EDITOR_CASES) {
        await writeFile(path.join(workspace.repoPath, file), content);
      }

      await workspace.navigateTo();
      await openFileExplorer(page);

      for (const { file, tokens } of EDITOR_CASES) {
        await openFileFromExplorer(page, file);
        await expectFileTabOpen(page, file);
        const editor = page.getByTestId("file-source-editor").filter({ visible: true });
        await expect(editor).toBeVisible({ timeout: 30_000 });
        for (const [text, role] of tokens) {
          await expect(
            editor.locator(".cm-line").getByText(text, { exact: true }).first(),
            `${file}: ${text} is colored as ${role}`,
          ).toHaveCSS("color", rgbColor(SYNTAX_COLORS[theme][role]));
        }
        await saveScreenshot(page, `editor-${file.replace(/^\./, "")}-${theme}.png`);
      }
    });

    for (const { file, before, after, roles } of DIFF_CASES) {
      test(`highlights a ${file} diff in Changes (${theme} theme)`, async ({
        page,
        withWorkspace,
      }) => {
        await useAppTheme(page, theme);
        const workspace = await withWorkspace({ prefix: `syntax-diff-${theme}-` });
        const git = (...args: string[]) =>
          execFileSync("git", args, { cwd: workspace.repoPath, stdio: "ignore" });
        await writeFile(path.join(workspace.repoPath, file), before);
        git("add", "--force", file);
        git("commit", "-m", `Add ${file}`);
        await writeFile(path.join(workspace.repoPath, file), after);

        await workspace.navigateTo();
        await openChangesPanel(page);
        await expect(page.getByTestId("git-diff-canvas").filter({ visible: true })).toBeVisible({
          timeout: 30_000,
        });

        for (const role of roles) {
          await expect
            .poll(() => diffCanvasPixelsPainted(page, SYNTAX_COLORS[theme][role]), {
              message: `${file} diff paints ${role} tokens`,
              timeout: 30_000,
            })
            .toBeGreaterThan(5);
        }
        await saveScreenshot(page, `diff-${file.replace(/^\./, "")}-${theme}.png`);
      });
    }
  }
});
