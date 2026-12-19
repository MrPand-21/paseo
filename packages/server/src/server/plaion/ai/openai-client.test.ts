import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTempDir, removeTempDir } from "../../../test-utils/temp-dir.js";
import {
  DEFAULT_OPENAI_MODEL,
  OpenAiError,
  createOpenAiClient,
  readOpenAiConfig,
  truncateForPrompt,
} from "./openai-client.js";

const KEY = "sk-test-secret-key";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function textBody(text: string) {
  return { output: [{ type: "message", content: [{ type: "output_text", text }] }] };
}

async function failureOf(promise: Promise<unknown>): Promise<OpenAiError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(OpenAiError);
  return error as OpenAiError;
}

describe("createOpenAiClient", () => {
  it("sends the model, minimal reasoning and the key, and returns the text", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, textBody("  Fix the total  ")));
    const client = createOpenAiClient({ apiKey: KEY, fetch: fetchMock as typeof fetch });

    await expect(client.complete({ instructions: "Be brief", input: "diff" })).resolves.toBe(
      "Fix the total",
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: DEFAULT_OPENAI_MODEL,
      reasoning: { effort: "minimal" },
      instructions: "Be brief",
      input: "diff",
    });
  });

  it("uses the configured model", () => {
    expect(createOpenAiClient({ apiKey: KEY, model: "gpt-x" }).model).toBe("gpt-x");
  });

  it("fails with a clear message and no request when there is no key", async () => {
    const fetchMock = vi.fn();
    const client = createOpenAiClient({
      apiKey: "  ",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const error = await failureOf(client.complete({ input: "x" }));

    expect(error.code).toBe("no_api_key");
    expect(error.message).toBe(
      "No OpenAI API key. Set OPENAI_API_KEY or add openai.apiKey to plaion.json.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a rejected key on 401 without echoing it", async () => {
    const client = createOpenAiClient({
      apiKey: KEY,
      fetch: (async () =>
        jsonResponse(401, { error: { message: `Incorrect API key ${KEY}` } })) as typeof fetch,
    });

    const error = await failureOf(client.complete({ input: "x" }));

    expect(error.code).toBe("unauthorized");
    expect(error.message).not.toContain(KEY);
  });

  it("names the model on 404 and says how to change it", async () => {
    const client = createOpenAiClient({
      apiKey: KEY,
      model: "gpt-5.6-luna",
      fetch: (async () =>
        jsonResponse(404, { error: { message: "no such model" } })) as typeof fetch,
    });

    const error = await failureOf(client.complete({ input: "x" }));

    expect(error.code).toBe("model_not_found");
    expect(error.message).toBe(
      'OpenAI has no model "gpt-5.6-luna". Set PLAION_OPENAI_MODEL or openai.model in plaion.json.',
    );
  });

  it("treats a 400 model_not_found like a missing model", async () => {
    const client = createOpenAiClient({
      apiKey: KEY,
      fetch: (async () =>
        jsonResponse(400, { error: { code: "model_not_found", message: "x" } })) as typeof fetch,
    });

    expect((await failureOf(client.complete({ input: "x" }))).code).toBe("model_not_found");
  });

  it("keeps a failure body to one line, with the key removed", async () => {
    const client = createOpenAiClient({
      apiKey: KEY,
      fetch: (async () =>
        jsonResponse(500, { error: { message: `boom\n${KEY}\nagain` } })) as typeof fetch,
    });

    const error = await failureOf(client.complete({ input: "x" }));

    expect(error.code).toBe("request_failed");
    expect(error.message).toBe("OpenAI error 500: boom [key] again");
  });

  it("times out when OpenAI does not answer", async () => {
    const hangs = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("x", "AbortError")));
      })) as unknown as typeof fetch;
    const client = createOpenAiClient({ apiKey: KEY, timeoutMs: 20, fetch: hangs });

    const error = await failureOf(client.complete({ input: "x" }));

    expect(error.code).toBe("timeout");
  });

  it("stops when the caller aborts", async () => {
    const hangs = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("x", "AbortError")));
      })) as unknown as typeof fetch;
    const client = createOpenAiClient({ apiKey: KEY, timeoutMs: 5_000, fetch: hangs });
    const controller = new AbortController();

    const pending = failureOf(client.complete({ input: "x", signal: controller.signal }));
    controller.abort();

    expect((await pending).code).toBe("aborted");
  });

  it("refuses to start when the signal is already aborted", async () => {
    const fetchMock = vi.fn();
    const client = createOpenAiClient({ apiKey: KEY, fetch: fetchMock as unknown as typeof fetch });

    const error = await failureOf(client.complete({ input: "x", signal: AbortSignal.abort() }));

    expect(error.code).toBe("aborted");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails when the answer has no text", async () => {
    const client = createOpenAiClient({
      apiKey: KEY,
      fetch: (async () => jsonResponse(200, { output: [] })) as typeof fetch,
    });

    expect((await failureOf(client.complete({ input: "x" }))).code).toBe("bad_response");
  });

  it("reports a network failure without the key", async () => {
    const client = createOpenAiClient({
      apiKey: KEY,
      fetch: (async () => {
        throw new Error(`connect ECONNREFUSED with ${KEY}`);
      }) as typeof fetch,
    });

    const error = await failureOf(client.complete({ input: "x" }));

    expect(error.code).toBe("request_failed");
    expect(error.message).not.toContain(KEY);
  });
});

describe("readOpenAiConfig", () => {
  const homes: string[] = [];

  async function homeWith(config?: unknown): Promise<string> {
    const home = await createTempDir("plaion-openai-");
    homes.push(home);
    if (config !== undefined) {
      await writeFile(path.join(home, "plaion.json"), JSON.stringify(config));
    }
    return home;
  }

  afterEach(async () => {
    await Promise.all(homes.splice(0).map(removeTempDir));
  });

  it("prefers the environment over plaion.json", async () => {
    const home = await homeWith({ openai: { apiKey: "file-key", model: "file-model" } });

    expect(
      await readOpenAiConfig({
        paseoHome: home,
        env: { OPENAI_API_KEY: "env-key", PLAION_OPENAI_MODEL: "env-model" },
      }),
    ).toEqual({ apiKey: "env-key", model: "env-model" });
    expect(await readOpenAiConfig({ paseoHome: home, env: {} })).toEqual({
      apiKey: "file-key",
      model: "file-model",
    });
  });

  it("reads nothing when the file is missing or broken", async () => {
    const empty = { apiKey: undefined, model: undefined };
    expect(await readOpenAiConfig({ paseoHome: await homeWith(), env: {} })).toEqual(empty);
    expect(await readOpenAiConfig({ paseoHome: await homeWith({ openai: 3 }), env: {} })).toEqual(
      empty,
    );
  });
});

describe("truncateForPrompt", () => {
  it("cuts long text and says so", () => {
    expect(truncateForPrompt("abcdef", 4)).toEqual({ text: "abcd", truncated: true });
    expect(truncateForPrompt("abcd", 4)).toEqual({ text: "abcd", truncated: false });
  });
});
