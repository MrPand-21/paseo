import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "../support/fixtures";
import { openFileExplorer, openFileFromExplorer } from "../support/helpers/file-explorer";

const LINES = 340;
const NEEDLES = 7;

/** 340 lines, a needle every 50th line, and one line that contains the literal text ":12". */
function numberedSource(): string {
  return Array.from({ length: LINES }, (_, index) => {
    const line = index + 1;
    if (line === 200) return `line ${line} ratio 3:12`;
    return index % 50 === 6 ? `line ${line} needle` : `line ${line}`;
  }).join("\n");
}

function source(page: Page) {
  return page.getByTestId("file-source-editor").filter({ visible: true }).locator(".cm-content");
}
function query(page: Page) {
  return page.getByRole("textbox", { name: "Find in pane", exact: true });
}
function status(page: Page) {
  return page.getByRole("status", { name: "Find matches" });
}
function widget(page: Page) {
  return page.getByLabel("Find", { exact: true }).filter({ visible: true });
}

async function openSource(page: Page, filename: string) {
  await openFileExplorer(page);
  await openFileFromExplorer(page, filename);
  await expect(source(page)).toBeVisible();
}

async function openFind(page: Page, shortcut = "ControlOrMeta+f") {
  await source(page).focus();
  await source(page).press(shortcut);
  await expect(query(page)).toBeFocused();
}

/** Opening Find selects the query, so typing replaces it one key at a time like a user does. */
async function typeQuery(page: Page, text: string) {
  await query(page).press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await expect(query(page)).toHaveValue(text);
}

async function expectQuerySelected(page: Page, text: string) {
  await expect(query(page)).toBeFocused();
  await expect(query(page)).toHaveValue(text);
  await expect
    .poll(() =>
      query(page).evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]),
    )
    .toEqual([0, text.length]);
}

/** The target line is on screen and the floating Find bar does not sit on top of it. */
async function expectLineRevealedBelowFind(page: Page, text: string) {
  const line = source(page).locator(".cm-line").filter({ hasText: text }).first();
  await expect(line).toBeInViewport();
  await expect
    .poll(async () => {
      const lineBox = await line.boundingBox();
      const findBox = await widget(page).boundingBox();
      if (!lineBox || !findBox) return "missing";
      return lineBox.y >= findBox.y + findBox.height ? "below Find" : "under Find";
    })
    .toBe("below Find");
}

async function qaScreenshot(page: Page, name: string) {
  const directory = process.env.PASEO_QA_SCREENSHOT_DIR;
  if (!directory) return;
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

test("typing :line in Find jumps there, and the earlier search comes back afterwards", async ({
  page,
  withWorkspace,
}) => {
  const workspace = await withWorkspace({ prefix: "find-line-" });
  await writeFile(path.join(workspace.repoPath, "lines.txt"), numberedSource());
  await workspace.navigateTo();
  await openSource(page, "lines.txt");

  await openFind(page);
  await typeQuery(page, "needle");
  await expect(status(page)).toHaveText(`1 of ${NEEDLES}`);

  await test.step(":N jumps live, flashes the line and drops the old highlights", async () => {
    await typeQuery(page, ":120");
    await expect(status(page)).toHaveText(`Go to line 120 of ${LINES}`);
    await expect(source(page).locator(".paseo-line-flash")).toHaveText("line 120");
    await qaScreenshot(page, "go-to-line-light");
    await expectLineRevealedBelowFind(page, "line 120");
    await expect(source(page).locator(".cm-searchMatch")).toHaveCount(0);
    await expect(query(page)).toBeFocused();
    await page.emulateMedia({ colorScheme: "dark" });
    await typeQuery(page, ":121");
    await expect(source(page).locator(".paseo-line-flash")).toHaveText("line 121");
    await qaScreenshot(page, "go-to-line-dark");
    await page.emulateMedia({ colorScheme: "light" });
  });

  await test.step(":N:C sets the column, Enter closes Find with the editor on that position", async () => {
    await typeQuery(page, ":120:5");
    await expect(status(page)).toHaveText(`Go to line 120 of ${LINES}`);
    await query(page).press("Enter");
    await expect(query(page)).toBeHidden();
    await expect(source(page)).toBeFocused();
    await expect(page.getByLabel("Line 120, column 5")).toBeVisible();
    await page.keyboard.type("X");
    await expect(source(page).locator(".cm-line").filter({ hasText: "lineX 120" })).toBeVisible();
    await source(page).press("ControlOrMeta+z");
    await expect(source(page).locator(".cm-line").filter({ hasText: "lineX 120" })).toHaveCount(0);
  });

  await test.step("the search from before the jump is back when Find reopens", async () => {
    await source(page).press("ControlOrMeta+f");
    await expectQuerySelected(page, "needle");
    await expect(status(page)).toHaveText(`${NEEDLES} matches`);
  });

  await test.step("an out-of-range line says so, and Escape closes without moving focus away", async () => {
    await typeQuery(page, ":999");
    await expect(status(page)).toHaveText(`Out of range (1–${LINES})`);
    await qaScreenshot(page, "out-of-range-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await qaScreenshot(page, "out-of-range-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await query(page).press("Escape");
    await expect(query(page)).toBeHidden();
    await expect(source(page)).toBeFocused();
    await expect(page.getByLabel(`Line ${LINES}, column 1`)).toBeVisible();
  });

  await test.step("normal searches still work, including ones that start with a colon", async () => {
    await source(page).press("ControlOrMeta+f");
    await expectQuerySelected(page, "needle");
    await query(page).press("Enter");
    await expect(status(page)).toHaveText(`1 of ${NEEDLES}`);
    await query(page).press("Enter");
    await expect(status(page)).toHaveText(`2 of ${NEEDLES}`);
    await typeQuery(page, ":abc");
    await expect(status(page)).toHaveText("No matches");
    await typeQuery(page, ":");
    await expect(status(page)).toHaveText("1 of 1");
    await typeQuery(page, ":12:5:3");
    await expect(status(page)).toHaveText("No matches");
    await typeQuery(page, "line 33");
    await expect(status(page)).toHaveText("1 of 11");
    await qaScreenshot(page, "normal-search-after-go-to-line");
  });
});

test("editing Replace during a :line query leaves the query and the file alone", async ({
  page,
  withWorkspace,
}) => {
  const workspace = await withWorkspace({ prefix: "find-line-replace-" });
  const file = path.join(workspace.repoPath, "lines.txt");
  await writeFile(file, numberedSource());
  await workspace.navigateTo();
  await openSource(page, "lines.txt");

  await openFind(page);
  await typeQuery(page, "needle");
  await typeQuery(page, ":12");
  await expect(status(page)).toHaveText(`Go to line 12 of ${LINES}`);
  await page.getByRole("button", { name: "Toggle replace" }).click();
  await page.getByRole("textbox", { name: "Replace with" }).fill("leaked");

  // The file holds the literal text ":12", so a leaked query would find a match to replace.
  await expect(query(page)).toHaveValue(":12");
  await expect(status(page)).toHaveText(`Go to line 12 of ${LINES}`);
  await expect(source(page).locator(".cm-searchMatch")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replace", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Replace all", exact: true })).toBeDisabled();
  await qaScreenshot(page, "replace-during-go-to-line");

  await page.getByRole("textbox", { name: "Replace with" }).press("Escape");
  await expect(query(page)).toBeHidden();
  await source(page).press("ControlOrMeta+f");
  await expectQuerySelected(page, "needle");
  expect(await readFile(file, "utf8")).toBe(numberedSource());
});

test("go to line works in a read-only source view", async ({ page, withWorkspace }) => {
  const workspace = await withWorkspace({ prefix: "find-line-readonly-" });
  const rows = 70_000;
  await writeFile(
    path.join(workspace.repoPath, "large.txt"),
    Array.from({ length: rows }, (_, index) => `row ${index + 1} plain src`).join("\n"),
  );
  await workspace.navigateTo();
  await openSource(page, "large.txt");
  await expect(source(page)).toHaveAttribute("contenteditable", "false");

  await openFind(page);
  await typeQuery(page, ":35000");
  await expect(status(page)).toHaveText(`Go to line 35000 of ${rows}`);
  await expect(source(page).locator(".paseo-line-flash")).toHaveText("row 35000 plain src");
  await expectLineRevealedBelowFind(page, "row 35000 plain src");
  await qaScreenshot(page, "read-only-go-to-line");
  await typeQuery(page, ":70001");
  await expect(status(page)).toHaveText(`Out of range (1–${rows})`);
  await typeQuery(page, ":35000");
  await query(page).press("Enter");
  await expect(query(page)).toBeHidden();
  await expect(source(page)).toBeFocused();
  await expect(source(page).locator(".cm-line").filter({ hasText: "row 35000 " })).toBeInViewport();
});

test.describe("macOS", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  });

  test("Command+F opens Find for a :line jump", async ({ page, withWorkspace }) => {
    const workspace = await withWorkspace({ prefix: "find-line-mac-" });
    await writeFile(path.join(workspace.repoPath, "lines.txt"), numberedSource());
    await workspace.navigateTo();
    await openSource(page, "lines.txt");

    await openFind(page, "Meta+f");
    await page.keyboard.type(":42:3");
    await expect(status(page)).toHaveText(`Go to line 42 of ${LINES}`);
    await query(page).press("Enter");
    await expect(query(page)).toBeHidden();
    await expect(page.getByLabel("Line 42, column 3")).toBeVisible();
  });
});
