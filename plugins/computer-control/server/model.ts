import { z } from "zod";
import { PROVIDER_NAME } from "../shared/settings.js";
import { readKeys } from "./key.js";
import type { Decide } from "./task.js";

const REPLY_TIMEOUT_MS = 8_000;
const ATTEMPTS = 2;
const MAX_TOKENS = 700;

const DecisionSchema = z.object({
  status: z.enum(["working", "done", "stuck"]),
  actions: z.array(z.object({ cmd: z.string(), ref: z.string(), text: z.string() })),
  sensitive: z.boolean(),
  answer: z.string(),
});
export type Decision = z.infer<typeof DecisionSchema>;

type AnyHands = Pick<Parameters<Decide>[0], "instructions" | "commands">;
const act = { name: "act", description: "The next step." };

const OpenAiReplySchema = z.object({
  output: z.array(z.object({ type: z.string(), arguments: z.string().optional() })),
});
const ClaudeReplySchema = z.object({
  content: z.array(z.object({ type: z.string(), input: z.unknown() })),
});
const FailureSchema = z.object({
  error: z.object({ message: z.string().optional(), code: z.string().nullish() }).optional(),
});

const parameters = (commands: readonly string[]) => ({
  type: "object",
  additionalProperties: false,
  required: ["status", "actions", "sensitive", "answer"],
  properties: {
    status: { type: "string", enum: ["working", "done", "stuck"] },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["cmd", "ref", "text"],
        properties: {
          cmd: { type: "string", enum: commands },
          ref: { type: "string" },
          text: { type: "string" },
        },
      },
    },
    sensitive: { type: "boolean" },
    answer: { type: "string" },
  },
});

/** Claude fills fields in order and says "working" by reflex unless it first writes down what it sees. */
function checkedParameters(commands: readonly string[]) {
  const { properties, required, ...rest } = parameters(commands);
  const check = {
    type: "string",
    description:
      "First: in under 15 words, what the screen shows now and whether the goal is already reached.",
  };
  return { ...rest, required: ["check", ...required], properties: { check, ...properties } };
}

/** Trying again cannot help. */
class FinalError extends Error {}

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  /** The arguments the model gave to `act`, from a reply that arrived whole. */
  read(reply: unknown): unknown;
}

function openaiCall(apiKey: string, hands: AnyHands, message: string): Call {
  return {
    url: "https://api.openai.com/v1/responses",
    headers: { authorization: `Bearer ${apiKey}` },
    body: {
      model: "gpt-6-luna",
      store: false,
      instructions: hands.instructions,
      input: message,
      reasoning: { effort: "none" },
      max_output_tokens: MAX_TOKENS,
      tools: [{ type: "function", ...act, strict: true, parameters: parameters(hands.commands) }],
      tool_choice: { type: "function", name: act.name },
    },
    read(reply) {
      const call = OpenAiReplySchema.parse(reply).output.find((o) => o.type === "function_call");
      return JSON.parse(call?.arguments ?? "{}");
    },
  };
}

function claudeCall(apiKey: string, hands: AnyHands, message: string): Call {
  return {
    url: "https://api.anthropic.com/v1/messages",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: {
      model: "claude-haiku-5-5",
      max_tokens: MAX_TOKENS,
      thinking: { type: "disabled" },
      system: hands.instructions,
      messages: [{ role: "user", content: message }],
      tools: [{ ...act, input_schema: checkedParameters(hands.commands) }],
      tool_choice: { type: "tool", name: act.name },
    },
    read: (reply) =>
      ClaudeReplySchema.parse(reply).content.find((block) => block.type === "tool_use")?.input,
  };
}

const CALLS = { openai: openaiCall, claude: claudeCall };

async function ask(...[hands, input]: Parameters<Decide>): Promise<Decision> {
  const [key] = await readKeys();
  if (!key) {
    throw new FinalError(
      "No API key. The user can add an OpenAI or Claude key in Plaion under Settings, Plugins, Computer control.",
    );
  }
  const message = [
    `Goal: ${input.goal}`,
    `Already done:\n${input.done.map((line) => `- ${line}`).join("\n") || "- nothing yet"}`,
    input.screen,
  ].join("\n\n");
  const call = CALLS[key.provider](key.apiKey, hands, message);
  const timeout = AbortSignal.timeout(REPLY_TIMEOUT_MS);
  const response = await fetch(call.url, {
    method: "POST",
    signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
    headers: { ...call.headers, "content-type": "application/json" },
    body: JSON.stringify(call.body),
  });
  const reply: unknown = await response.json();
  if (!response.ok) {
    const failure = FailureSchema.safeParse(reply).data?.error;
    // A rejected key may be quoted in part.
    const reason = response.status === 401 ? "it rejected the API key" : failure?.message;
    const text = `${PROVIDER_NAME[key.provider]}: ${reason ?? `error ${response.status}`}`;
    const temporary = response.status >= 500 || response.status === 429;
    throw temporary && failure?.code !== "credit_balance_exhausted"
      ? new Error(text)
      : new FinalError(text);
  }
  return DecisionSchema.parse(call.read(reply));
}

export const decide: Decide = async (hands, input) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask(hands, input);
    } catch (error) {
      if (error instanceof FinalError || input.signal?.aborted || attempt === ATTEMPTS) throw error;
    }
  }
};
