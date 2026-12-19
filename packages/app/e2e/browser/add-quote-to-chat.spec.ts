import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gateNextAgentMessage } from "../support/helpers/agent-message-gate";
import { submitMessage } from "../support/helpers/composer";
import { test, expect, type Page } from "../support/fixtures";
import {
  expectFileTabOpen,
  expandFolder,
  openFileExplorer,
  openFileFromExplorer,
} from "../support/helpers/file-explorer";
import {
  openAgentRoute,
  seedMockAgentWorkspace,
  type MockAgentWorkspace,
} from "../support/helpers/mock-agent";
import { openChangesPanel } from "../support/helpers/workspace-tabs";

const QUOTED = "The retry budget resets after every success.";
const OTHER = "That is all.";
const SOURCE = [
  "export const first = 1;",
  "export const second = 2;",
  "export const third = 3;",
  "export const fourth = 4;",
  "",
].join("\n");

const LARGE_SOURCE = `${"// padding\n".repeat(100_000)}export const last = true;\n`;

async function seedQuoteWorkspace(
  input: { preamble?: string; files?: Record<string, string> } = {},
): Promise<MockAgentWorkspace> {
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "add-quote-to-chat-",
    title: "Quote target",
    initialPrompt: "Explain the retry budget.",
    featureValues: {
      mockAssistantResponse: `${input.preamble ?? ""}Short answer.\n\n${QUOTED}\n\n${OTHER}`,
    },
  });
  await mkdir(path.join(agent.cwd, "src"), { recursive: true });
  for (const [name, content] of Object.entries({ "src/app.ts": SOURCE, ...input.files })) {
    await writeFile(path.join(agent.cwd, name), content);
  }
  await agent.client.checkoutRefresh(agent.cwd);
  await agent.client.waitForAgentUpsert(
    agent.agentId,
    (snapshot) => snapshot.status === "idle",
    30_000,
  );
  return agent;
}

function reply(page: Page) {
  return page.locator("[data-message-id]").filter({ has: page.getByTestId("assistant-message") });
}

/** Selects text of the reply without releasing a key or pointer, as a right-click on macOS does. */
async function setReplySelection(page: Page, text: string): Promise<void> {
  await reply(page)
    .getByText(text)
    .evaluate((element, selected) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const offset = node.textContent?.indexOf(selected) ?? -1;
        if (offset < 0) continue;
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + selected.length);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        return;
      }
      throw new Error(`Could not find ${selected}`);
    }, text);
}

async function selectInReply(page: Page, text: string): Promise<void> {
  await setReplySelection(page, text);
  // The button appears when a key or pointer is released.
  await page.keyboard.press("Shift");
}

function quoteChips(page: Page) {
  return page.getByTestId("composer-quote-attachment-pill").filter({ visible: true });
}

function addButton(page: Page) {
  return page.getByTestId("add-to-chat-button");
}

function editorContent(page: Page) {
  return page.getByTestId("file-source-editor").filter({ visible: true }).locator(".cm-content");
}

async function openSourceFile(page: Page, name = "app.ts"): Promise<void> {
  await openFileExplorer(page);
  await expandFolder(page, "src");
  await openFileFromExplorer(page, name);
  await expectFileTabOpen(page, `src/${name}`);
  await expect(editorContent(page)).toBeVisible({ timeout: 30_000 });
}

/** Selects the second and third lines of the source file with the keyboard. */
async function selectMiddleLines(page: Page): Promise<void> {
  await editorContent(page).locator(".cm-line").nth(1).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
}

/** Whether the next right-click was left to the browser's own menu. */
async function watchNativeContextMenu(page: Page): Promise<() => Promise<boolean>> {
  await page.evaluate(() => {
    const state = window as unknown as { nativeContextMenu?: boolean };
    state.nativeContextMenu = undefined;
    window.addEventListener(
      "contextmenu",
      (event) => setTimeout(() => (state.nativeContextMenu = !event.defaultPrevented), 0),
      { capture: true, once: true },
    );
  });
  return async () => {
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { nativeContextMenu?: boolean }).nativeContextMenu,
        ),
      )
      .not.toBeUndefined();
    return page.evaluate(
      () => (window as unknown as { nativeContextMenu?: boolean }).nativeContextMenu === true,
    );
  };
}

test("adds a selection of a reply to the chat and sends it as a quote", async ({ page }) => {
  const gate = await gateNextAgentMessage(page);
  const agent = await seedQuoteWorkspace();

  try {
    await openAgentRoute(page, agent);

    await selectInReply(page, QUOTED);
    await addButton(page).click();

    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText(QUOTED.slice(0, 20));
    await expect(quoteChips(page)).toContainText("Reply");
    await expect(addButton(page)).toHaveCount(0);

    // The same passage again adds nothing; another passage adds a second chip.
    await selectInReply(page, QUOTED);
    await addButton(page).click();
    await expect(quoteChips(page)).toHaveCount(1);
    await selectInReply(page, OTHER);
    await addButton(page).click();
    await expect(quoteChips(page)).toHaveCount(2);

    await page
      .getByRole("button", { name: "Remove quote" })
      .filter({ visible: true })
      .last()
      .click();
    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText(QUOTED.slice(0, 20));

    await submitMessage(page, "Why does this reset?");
    const request = await gate.waitForRequest();
    expect(request.text).toBe("Why does this reset?");
    expect(request.attachments).toEqual([
      expect.objectContaining({
        type: "text",
        contextKind: "quote",
        text: expect.stringContaining(`> ${QUOTED}`),
      }),
    ]);
    gate.accept();

    await expect(quoteChips(page)).toHaveCount(0);
    const sent = page.getByTestId("user-message").filter({ hasText: "Why does this reset?" });
    await expect(sent).toContainText(QUOTED.slice(0, 20));
    await expect(sent).toContainText("Reply");
  } finally {
    await agent.cleanup();
  }
});

test("the right-click menu quotes what is selected when the click lands", async ({ page }) => {
  const agent = await seedQuoteWorkspace();

  try {
    await openAgentRoute(page, agent);
    await expect(reply(page).getByText(QUOTED)).toBeVisible();

    // With nothing selected the browser's own menu stays.
    const leftToBrowser = await watchNativeContextMenu(page);
    await reply(page).getByText(QUOTED).click({ button: "right" });
    expect(await leftToBrowser()).toBe(true);
    await expect(page.getByTestId("assistant-selection-context-menu")).toHaveCount(0);

    // A selection made by the right-click itself is the one the menu acts on.
    await selectInReply(page, OTHER);
    await expect(addButton(page)).toBeVisible();
    await setReplySelection(page, QUOTED);
    const takenByApp = await watchNativeContextMenu(page);
    await reply(page).getByText(QUOTED).click({ button: "right" });
    expect(await takenByApp()).toBe(false);
    await expect(page.getByTestId("assistant-selection-context-menu")).toBeVisible();
    await expect(addButton(page)).toHaveCount(0);
    await page.getByTestId("assistant-selection-add-to-chat").click();

    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText(QUOTED.slice(0, 20));
  } finally {
    await agent.cleanup();
  }
});

test("the button leaves when the selection does", async ({ page }) => {
  const agent = await seedQuoteWorkspace({ preamble: "Filler paragraph.\n\n".repeat(60) });

  try {
    await openAgentRoute(page, agent);
    await expect(reply(page).getByText(QUOTED)).toBeVisible();

    await selectInReply(page, QUOTED);
    await expect(addButton(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addButton(page)).toHaveCount(0);

    await selectInReply(page, QUOTED);
    await expect(addButton(page)).toBeVisible();
    await reply(page).getByText(QUOTED).hover();
    await page.mouse.wheel(0, -200);
    await expect(addButton(page)).toHaveCount(0);

    await selectInReply(page, QUOTED);
    await expect(addButton(page)).toBeVisible();
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await expect(addButton(page)).toHaveCount(0);

    await selectInReply(page, QUOTED);
    await expect(addButton(page)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(addButton(page)).toHaveCount(0);

    await selectInReply(page, QUOTED);
    await expect(addButton(page)).toBeVisible();
    await reply(page).getByText("Short answer.").click();
    await expect(addButton(page)).toHaveCount(0);
    await expect(quoteChips(page)).toHaveCount(0);
  } finally {
    await agent.cleanup();
  }
});

test("adds lines of the file editor to the chat and opens them from the chip", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const agent = await seedQuoteWorkspace();

  try {
    await openAgentRoute(page, agent);
    await openSourceFile(page);
    await expect(editorContent(page)).toContainText("export const second = 2;");

    await selectMiddleLines(page);
    await addButton(page).click();

    // The chat comes back with the quote, and the file's tab keeps the draft's chip.
    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText("export const second = 2;");
    await expect(quoteChips(page)).toContainText("src/app.ts:2-3");

    await page
      .getByRole("button", { name: "Go to src/app.ts:2-3" })
      .filter({ visible: true })
      .click();
    await expect(editorContent(page)).toBeVisible();
    await expect(
      page
        .getByTestId("file-source-editor")
        .filter({ visible: true })
        .locator(".cm-selectionBackground")
        .first(),
    ).toBeVisible();

    // The shortcut adds the selection too, and the same lines are not added twice.
    await selectMiddleLines(page);
    await page.keyboard.press("ControlOrMeta+Shift+L");
    await expect(quoteChips(page)).toHaveCount(1);

    await page.getByTestId("workspace-tab-file_src/app.ts").first().click();
    await editorContent(page).getByText("fourth").dblclick();
    await expect(addButton(page)).toBeVisible();
    await editorContent(page).getByText("fourth").click({ button: "right" });
    const menu = page.getByTestId("editor-selection-context-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText(["Add to chat", "Cut", "Copy", "Paste"]);

    await page.getByTestId("editor-selection-cut").click();
    await expect(editorContent(page)).not.toContainText("fourth");
    await editorContent(page).getByText("third").dblclick();
    await editorContent(page).getByText("third").click({ button: "right" });
    await page.getByTestId("editor-selection-paste").click();
    await expect(editorContent(page)).toContainText("export const fourth = 3;");

    await editorContent(page).getByText("first").dblclick();
    await editorContent(page).getByText("first").click({ button: "right" });
    await page.getByTestId("editor-selection-add-to-chat").click();
    await expect(quoteChips(page)).toHaveCount(2);
    await expect(quoteChips(page).last()).toContainText("src/app.ts:1");

    // With nothing selected the editor keeps the browser's own menu.
    await page.getByTestId("workspace-tab-file_src/app.ts").first().click();
    await editorContent(page).locator(".cm-line").nth(1).click();
    const leftToBrowser = await watchNativeContextMenu(page);
    await editorContent(page).locator(".cm-line").nth(1).click({ button: "right" });
    expect(await leftToBrowser()).toBe(true);
    await expect(menu).toHaveCount(0);
  } finally {
    await agent.cleanup();
  }
});

test("adds a selection of the read-only view of a large file to the chat", async ({ page }) => {
  const agent = await seedQuoteWorkspace({ files: { "src/large.ts": LARGE_SOURCE } });

  try {
    await openAgentRoute(page, agent);
    await openSourceFile(page, "large.ts");
    await expect(editorContent(page)).toHaveAttribute("contenteditable", "false");

    await editorContent(page).locator(".cm-line").nth(2).dblclick();
    await expect(addButton(page)).toBeVisible();
    await editorContent(page).locator(".cm-line").nth(2).click({ button: "right" });
    const menu = page.getByTestId("editor-selection-context-menu");
    await expect(menu.getByRole("menuitem")).toHaveText(["Add to chat", "Copy"]);
    await page.getByTestId("editor-selection-add-to-chat").click();

    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText("padding");
    await expect(quoteChips(page)).toContainText("src/large.ts:3");
  } finally {
    await agent.cleanup();
  }
});

test("adds a selection of a diff to the chat with the file's lines", async ({ page }) => {
  const agent = await seedQuoteWorkspace();

  try {
    await openAgentRoute(page, agent);
    await openChangesPanel(page);

    const diff = page.getByTestId("git-diff-scroll").filter({ visible: true });
    await diff.click({ position: { x: 200, y: 80 } });
    await page.keyboard.press("ControlOrMeta+A");
    await expect(addButton(page)).toBeVisible();
    await addButton(page).click();

    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText("export const first = 1;");
    await expect(quoteChips(page)).toContainText("src/app.ts:1-4");
    await expect(addButton(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Remove quote" }).filter({ visible: true }).click();
    await expect(quoteChips(page)).toHaveCount(0);

    // Adding the quote brought the chat back, so the diff is opened again.
    await openChangesPanel(page);
    await diff.click({ position: { x: 200, y: 80 } });
    await page.keyboard.press("ControlOrMeta+A");
    await diff.click({ button: "right", position: { x: 200, y: 80 } });
    await page.getByTestId("diff-source-add-to-chat").click();
    await expect(quoteChips(page)).toHaveCount(1);
    await expect(quoteChips(page)).toContainText("src/app.ts:1-4");
  } finally {
    await agent.cleanup();
  }
});
