import { gateNextAgentMessage } from "../support/helpers/agent-message-gate";
import { submitMessage } from "../support/helpers/composer";
import { test, expect, type Page } from "../support/fixtures";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

const QUOTED = "The retry budget resets after every success.";

async function selectInReply(page: Page, text: string): Promise<void> {
  await page
    .locator("[data-message-id]")
    .filter({ has: page.getByTestId("assistant-message") })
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
  // The offer appears when a key or pointer is released.
  await page.keyboard.press("Shift");
}

test("adds a selection of a reply to the chat and sends it as a quote", async ({ page }) => {
  const gate = await gateNextAgentMessage(page);
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "add-quote-to-chat-",
    title: "Quote target",
    initialPrompt: "Explain the retry budget.",
    featureValues: { mockAssistantResponse: `Short answer.\n\n${QUOTED}\n\nThat is all.` },
  });

  try {
    await agent.client.waitForAgentUpsert(
      agent.agentId,
      (snapshot) => snapshot.status === "idle",
      30_000,
    );
    await openAgentRoute(page, agent);

    await selectInReply(page, QUOTED);
    await page.getByTestId("add-to-chat-button").click();

    const chip = page.getByTestId("composer-quote-attachment-pill");
    await expect(chip).toContainText(QUOTED.slice(0, 20));
    await expect(chip).toContainText("Reply");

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
  } finally {
    await agent.cleanup();
  }
});
