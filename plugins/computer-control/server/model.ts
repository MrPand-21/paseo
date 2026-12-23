import { z } from "zod";
import { readKey } from "./key.js";
import type { Decide } from "./task.js";

const MODEL = "gpt-6-luna";
const REPLY_TIMEOUT_MS = 8_000;
const ATTEMPTS = 2;

const DecisionSchema = z.object({
  status: z.enum(["working", "done", "stuck"]),
  actions: z.array(z.object({ cmd: z.string(), ref: z.string(), text: z.string() })),
  sensitive: z.boolean(),
  answer: z.string(),
});
export type Decision = z.infer<typeof DecisionSchema>;

const ReplySchema = z.object({
  output: z.array(z.object({ type: z.string(), arguments: z.string().optional() })),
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

/** Trying again cannot help. */
class FinalError extends Error {}

async function ask(...[hands, input]: Parameters<Decide>): Promise<Decision> {
  const key = await readKey();
  if (!key) {
    throw new FinalError(
      "No OpenAI key. The user can add one in Plaion under Settings, Computer control.",
    );
  }
  const timeout = AbortSignal.timeout(REPLY_TIMEOUT_MS);
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
    headers: { authorization: `Bearer ${key.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      store: false,
      instructions: hands.instructions,
      input: [
        `Goal: ${input.goal}`,
        `Already done:\n${input.done.map((line) => `- ${line}`).join("\n") || "- nothing yet"}`,
        input.screen,
      ].join("\n\n"),
      reasoning: { effort: "none" },
      max_output_tokens: 700,
      tools: [
        {
          type: "function",
          name: "act",
          description: "The next step.",
          strict: true,
          parameters: parameters(hands.commands),
        },
      ],
      tool_choice: { type: "function", name: "act" },
    }),
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const failure = FailureSchema.safeParse(body).data?.error;
    // OpenAI quotes part of a rejected key.
    const reason = response.status === 401 ? "it rejected the API key" : failure?.message;
    const message = `OpenAI: ${reason ?? `error ${response.status}`}`;
    const temporary = response.status >= 500 || response.status === 429;
    throw temporary && failure?.code !== "credit_balance_exhausted"
      ? new Error(message)
      : new FinalError(message);
  }
  const call = ReplySchema.parse(body).output.find((item) => item.type === "function_call");
  return DecisionSchema.parse(JSON.parse(call?.arguments ?? "{}"));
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
