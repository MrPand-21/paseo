import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/**
 * Plaion fork: a small OpenAI client over `fetch`, for features that need one quick completion
 * (commit recaps now, inline suggestions later). The key stays in this module: it is sent as the
 * Authorization header and appears in no error message, log line or response to the app.
 */

/** Change it with `PLAION_OPENAI_MODEL` or `openai.model` in `plaion.json`. */
export const DEFAULT_OPENAI_MODEL = "gpt-5.6-luna";
/**
 * Each model accepts its own subset of efforts: the default model rejects "minimal" and the first
 * GPT-5 models reject "none". "low" is in every subset.
 */
export const DEFAULT_OPENAI_REASONING_EFFORT = "low";
export const DEFAULT_OPENAI_TIMEOUT_MS = 30_000;
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const MAX_API_MESSAGE_CHARS = 200;

export type OpenAiErrorCode =
  | "no_api_key"
  | "unauthorized"
  | "model_not_found"
  | "rate_limited"
  | "timeout"
  | "aborted"
  | "request_failed"
  | "bad_response";

/** Every message is one line the app can show to the user as is. */
export class OpenAiError extends Error {
  constructor(
    readonly code: OpenAiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "OpenAiError";
  }
}

export interface OpenAiConfig {
  apiKey?: string;
  model?: string;
  /** Sent as is. OpenAI names the values a model accepts when it rejects one. */
  reasoningEffort?: string;
  /** An OpenAI-compatible endpoint, up to and including its `/v1`. */
  baseUrl?: string;
}

const PlaionConfigFileSchema = z.object({
  openai: z
    .object({
      apiKey: z.string().optional(),
      model: z.string().optional(),
      reasoningEffort: z.string().optional(),
      baseUrl: z.string().optional(),
    })
    .optional(),
});

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

async function readConfigFile(paseoHome: string): Promise<OpenAiConfig> {
  try {
    const raw = await readFile(path.join(paseoHome, "plaion.json"), "utf8");
    const parsed = PlaionConfigFileSchema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data.openai ?? {}) : {};
  } catch {
    return {};
  }
}

/**
 * Environment wins over the file. The file is `plaion.json` in the Paseo home, kept apart from
 * the daemon's own config so the key never travels with the settings the app can read.
 */
export async function readOpenAiConfig(input: {
  paseoHome: string;
  env?: NodeJS.ProcessEnv;
}): Promise<OpenAiConfig> {
  const env = input.env ?? process.env;
  const file = await readConfigFile(input.paseoHome);
  return {
    apiKey: nonEmpty(env.OPENAI_API_KEY) ?? nonEmpty(file.apiKey),
    model: nonEmpty(env.PLAION_OPENAI_MODEL) ?? nonEmpty(file.model),
    reasoningEffort:
      nonEmpty(env.PLAION_OPENAI_REASONING_EFFORT) ?? nonEmpty(file.reasoningEffort),
    baseUrl: nonEmpty(env.PLAION_OPENAI_BASE_URL) ?? nonEmpty(file.baseUrl),
  };
}

export interface OpenAiClientOptions extends OpenAiConfig {
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface OpenAiCompletionRequest {
  instructions?: string;
  input: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface OpenAiClient {
  readonly model: string;
  complete(request: OpenAiCompletionRequest): Promise<string>;
}

/** Cuts `text` to `maxChars`. The caller tells the model when `truncated` is true. */
export function truncateForPrompt(
  text: string,
  maxChars: number,
): { text: string; truncated: boolean } {
  return text.length <= maxChars
    ? { text, truncated: false }
    : { text: text.slice(0, maxChars), truncated: true };
}

const ResponseSchema = z.object({
  output: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
      }),
    )
    .optional(),
});

const ErrorBodySchema = z.object({
  error: z.object({ message: z.string().optional(), code: z.string().nullish() }).optional(),
});

export function createOpenAiClient(options: OpenAiClientOptions): OpenAiClient {
  const apiKey = nonEmpty(options.apiKey);
  const model = nonEmpty(options.model) ?? DEFAULT_OPENAI_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_OPENAI_TIMEOUT_MS;
  const baseUrl = (nonEmpty(options.baseUrl) ?? DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? fetch;
  const reasoningEffort = nonEmpty(options.reasoningEffort) ?? DEFAULT_OPENAI_REASONING_EFFORT;

  function safeMessage(message: string | undefined): string {
    let line = (message ?? "").replace(/\s+/g, " ").trim();
    if (apiKey) line = line.split(apiKey).join("[key]");
    return line.slice(0, MAX_API_MESSAGE_CHARS);
  }

  async function failureFor(response: Response): Promise<OpenAiError> {
    let body: z.infer<typeof ErrorBodySchema> = {};
    try {
      const parsed = ErrorBodySchema.safeParse(await response.json());
      if (parsed.success) body = parsed.data;
    } catch {
      // The body is only for the message.
    }
    const { status } = response;
    if (status === 401) {
      return new OpenAiError("unauthorized", "OpenAI rejected the API key.");
    }
    if (status === 404 || body.error?.code === "model_not_found") {
      return new OpenAiError(
        "model_not_found",
        `OpenAI has no model "${model}". Set PLAION_OPENAI_MODEL or openai.model in plaion.json.`,
      );
    }
    const detail = safeMessage(body.error?.message);
    if (status === 429) {
      return new OpenAiError(
        "rate_limited",
        `OpenAI rate limit or quota reached.${detail ? ` ${detail}` : ""}`,
      );
    }
    return new OpenAiError(
      "request_failed",
      `OpenAI error ${status}${detail ? `: ${detail}` : "."}`,
    );
  }

  return {
    model,
    async complete(request) {
      if (!apiKey) {
        throw new OpenAiError(
          "no_api_key",
          "No OpenAI API key. Set OPENAI_API_KEY or add openai.apiKey to plaion.json.",
        );
      }
      if (request.signal?.aborted) {
        throw new OpenAiError("aborted", "The request was cancelled.");
      }

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      const abort = () => controller.abort();
      request.signal?.addEventListener("abort", abort, { once: true });

      try {
        const response = await fetchImpl(`${baseUrl}/responses`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            instructions: request.instructions,
            input: request.input,
            reasoning: { effort: reasoningEffort },
            ...(request.maxOutputTokens ? { max_output_tokens: request.maxOutputTokens } : {}),
            store: false,
          }),
          signal: controller.signal,
        });
        if (!response.ok) throw await failureFor(response);
        const parsed = ResponseSchema.safeParse(await response.json());
        const text = parsed.success
          ? (parsed.data.output ?? [])
              .filter((item) => item.type === "message")
              .flatMap((item) => item.content ?? [])
              .filter((part) => part.type === "output_text")
              .map((part) => part.text ?? "")
              .join("")
              .trim()
          : "";
        if (!text)
          throw new OpenAiError("bad_response", `OpenAI returned no text from "${model}".`);
        return text;
      } catch (error) {
        if (error instanceof OpenAiError) throw error;
        if (timedOut) {
          throw new OpenAiError(
            "timeout",
            `OpenAI did not answer within ${Math.round(timeoutMs / 1000)}s.`,
          );
        }
        if (request.signal?.aborted) {
          throw new OpenAiError("aborted", "The request was cancelled.");
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new OpenAiError("request_failed", `Could not reach OpenAI: ${safeMessage(reason)}`);
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener("abort", abort);
      }
    },
  };
}
