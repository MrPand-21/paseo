import { describe, expect, it } from "vitest";
import { StructuredAgentFallbackError } from "../agent/agent-response-loop.js";
import type { AgentTimelineItem } from "../agent/agent-sdk-types.js";
import {
  answerSuggestNextMessageRequest,
  buildSuggestionPrompt,
  normalizeSuggestion,
  readConversationTail,
  type NextMessageGeneration,
  type NextMessageGenerationRequest,
  type SuggestNextMessageRequest,
  createOpenAiNextMessageGeneration,
  readSuggestionField,
} from "./composer-suggestion.js";

function user(text: string): AgentTimelineItem {
  return { type: "user_message", text };
}

function assistant(text: string): AgentTimelineItem {
  return { type: "assistant_message", text };
}

const REQUEST: SuggestNextMessageRequest = {
  type: "plaion.composer.suggest_next_message.request",
  agentId: "agent-1",
  requestId: "req-1",
};

const FINISHED_TURN: AgentTimelineItem[] = [
  user("Add a retry to the upload"),
  assistant("Done. The retry is in upload.ts. Want me to run the tests?"),
];

function createGeneration(reply: (request: NextMessageGenerationRequest) => string) {
  const requests: NextMessageGenerationRequest[] = [];
  const generation: NextMessageGeneration = {
    generate: async (request) => {
      requests.push(request);
      return reply(request);
    },
  };
  return { generation, requests };
}

function createLogger() {
  const warnings: Array<{ obj: object; msg?: string }> = [];
  return { warnings, logger: { warn: (obj: object, msg?: string) => warnings.push({ obj, msg }) } };
}

function answer(items: readonly AgentTimelineItem[], generation: NextMessageGeneration) {
  const { logger, warnings } = createLogger();
  const response = answerSuggestNextMessageRequest(REQUEST, {
    readSubject: async () => ({ cwd: "/repo", items }),
    generation,
    logger,
  });
  return { response, warnings };
}

describe("readConversationTail", () => {
  it("keeps the last three user messages in order and the reply that ended the turn", () => {
    const tail = readConversationTail([
      user("one"),
      assistant("reply to one"),
      user("two"),
      assistant("reply to two"),
      user("three"),
      user("four"),
      assistant("thinking out loud"),
      { type: "reasoning", text: "hidden" },
      assistant("final reply"),
    ]);

    expect(tail).toEqual({
      userMessages: ["two", "three", "four"],
      assistantMessage: "final reply",
    });
  });

  it("cuts a long user message to its opening and a long reply to its closing", () => {
    const tail = readConversationTail([
      user(`START${"u".repeat(5_000)}`),
      assistant(`${"a".repeat(5_000)}END`),
    ]);

    expect(tail?.userMessages[0]).toHaveLength(601);
    expect(tail?.userMessages[0]?.startsWith("START")).toBe(true);
    expect(tail?.userMessages[0]?.endsWith("…")).toBe(true);
    expect(tail?.assistantMessage).toHaveLength(2_401);
    expect(tail?.assistantMessage.startsWith("…")).toBe(true);
    expect(tail?.assistantMessage.endsWith("END")).toBe(true);
  });

  it("has nothing to respond to in an empty conversation", () => {
    expect(readConversationTail([])).toBeNull();
  });

  it("has nothing to respond to when the latest prompt got no reply", () => {
    expect(readConversationTail([user("one"), assistant("reply"), user("two")])).toBeNull();
  });

  it("reads a reply that has no stored prompt before it", () => {
    expect(readConversationTail([assistant("imported reply")])).toEqual({
      userMessages: [],
      assistantMessage: "imported reply",
    });
  });
});

describe("buildSuggestionPrompt", () => {
  it("puts the conversation after the rules, within a small budget", () => {
    const tail = readConversationTail([
      user("u".repeat(5_000)),
      user("second"),
      user("third"),
      assistant("a".repeat(50_000)),
    ]);
    if (!tail) throw new Error("expected a conversation tail");

    const prompt = buildSuggestionPrompt(tail);

    expect(prompt.length).toBeLessThan(5_000);
    expect(prompt).toContain("Return JSON only with a single field 'suggestion'.");
    expect(prompt.indexOf("<user_message>\nsecond\n</user_message>")).toBeGreaterThan(
      prompt.indexOf("Return JSON only"),
    );
    expect(prompt.indexOf("<agent_final_reply>")).toBeGreaterThan(
      prompt.indexOf("<user_message>\nthird\n</user_message>"),
    );
  });
});

describe("normalizeSuggestion", () => {
  it("strips quotes and keeps only the first line", () => {
    expect(normalizeSuggestion('  "Yes, run the tests"\nextra')).toBe("Yes, run the tests");
  });

  it("drops an empty, overlong, or assistant-voiced answer", () => {
    expect(normalizeSuggestion("   ")).toBeNull();
    expect(normalizeSuggestion("x".repeat(161))).toBeNull();
    expect(normalizeSuggestion("Would you like me to run the tests?")).toBeNull();
  });
});

describe("answerSuggestNextMessageRequest", () => {
  it("returns the generated suggestion for the agent's conversation", async () => {
    const { generation, requests } = createGeneration(() => "Yes, run the tests");

    const { response, warnings } = answer(FINISHED_TURN, generation);

    expect(await response).toEqual({
      type: "plaion.composer.suggest_next_message.response",
      payload: {
        requestId: "req-1",
        agentId: "agent-1",
        suggestion: "Yes, run the tests",
        error: null,
      },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.cwd).toBe("/repo");
    expect(requests[0]?.prompt).toContain("Add a retry to the upload");
    expect(requests[0]?.prompt).toContain("Want me to run the tests?");
    expect(warnings).toEqual([]);
  });

  it("returns nothing when the model sees no obvious next step", async () => {
    const { generation } = createGeneration(() => "");

    const { response } = answer(FINISHED_TURN, generation);

    expect((await response).payload).toMatchObject({ suggestion: null, error: null });
  });

  it("returns nothing without asking the model when the conversation is empty", async () => {
    const { generation, requests } = createGeneration(() => "never used");

    const { response } = answer([], generation);

    expect((await response).payload).toMatchObject({ suggestion: null, error: null });
    expect(requests).toEqual([]);
  });

  it("returns nothing and reports the reason when generation fails", async () => {
    const failure = new StructuredAgentFallbackError([
      { provider: "claude", model: "haiku", available: true, error: "rate limited" },
    ]);
    const generation: NextMessageGeneration = {
      generate: async () => {
        throw failure;
      },
    };

    const { response, warnings } = answer(FINISHED_TURN, generation);

    expect((await response).payload).toEqual({
      requestId: "req-1",
      agentId: "agent-1",
      suggestion: null,
      error: failure.message,
    });
    expect(warnings).toHaveLength(1);
  });

  it("returns nothing and reports the reason when the agent cannot be read", async () => {
    const { generation, requests } = createGeneration(() => "never used");
    const { logger } = createLogger();

    const response = await answerSuggestNextMessageRequest(REQUEST, {
      readSubject: async () => {
        throw new Error("Unknown agent 'agent-1'");
      },
      generation,
      logger,
    });

    expect(response.payload).toMatchObject({ suggestion: null, error: "Unknown agent 'agent-1'" });
    expect(requests).toEqual([]);
  });
});

describe("suggestions through the host's OpenAI key", () => {
  it.each([
    ['{"suggestion":"Yes, go ahead"}', "Yes, go ahead"],
    ['```json\n{ "suggestion": "Run the tests" }\n```', "Run the tests"],
    ['{"suggestion":""}', ""],
    ['{"other":1}', ""],
    ["Run the tests", "Run the tests"],
    ["{not json", "{not json"],
  ])("reads %j", (raw, suggestion) => {
    expect(readSuggestionField(raw)).toBe(suggestion);
  });

  it("asks the model once with the prompt and returns its suggestion", async () => {
    const inputs: string[] = [];
    const generation = createOpenAiNextMessageGeneration(() => ({
      complete: async (request) => {
        inputs.push(request.input);
        return '{"suggestion":"Ship it"}';
      },
    }));
    expect(await generation.generate({ cwd: "/repo", prompt: "the prompt" })).toBe("Ship it");
    expect(inputs).toEqual(["the prompt"]);
  });
});
