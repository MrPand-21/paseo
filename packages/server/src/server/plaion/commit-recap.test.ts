import { describe, expect, it, vi } from "vitest";
import {
  COMMIT_RECAP_MAX_PATCH_CHARS,
  answerCommitRecapRequest,
  cleanCommitMessage,
  type CommitRecapDeps,
} from "./commit-recap.js";
import { OpenAiError, type OpenAiClient } from "./ai/openai-client.js";

const REQUEST = { type: "plaion.ai.commit_recap.request", cwd: "/repo", requestId: "r1" } as const;

function deps(overrides: Partial<CommitRecapDeps> & { complete?: OpenAiClient["complete"] }) {
  const complete = overrides.complete ?? vi.fn(async () => "Count two");
  return {
    complete,
    deps: {
      readDiff: async () => ({ files: ["src/total.ts"], patch: "diff --git a/x b/x\n+1" }),
      createClient: () => ({ model: "m", complete }),
      logger: { warn: vi.fn() },
      ...overrides,
    } satisfies CommitRecapDeps,
  };
}

describe("answerCommitRecapRequest", () => {
  it("returns the model's message and sends the files and the diff", async () => {
    const { deps: d, complete } = deps({});

    const response = await answerCommitRecapRequest(REQUEST, d);

    expect(response.payload).toEqual({ requestId: "r1", message: "Count two", error: null });
    const sent = (complete as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(sent.input).toContain("src/total.ts");
    expect(sent.input).toContain("diff --git a/x b/x");
    expect(sent.input).not.toContain("was cut");
  });

  it("tells the model when the diff was truncated and sends no more than the cap", async () => {
    const patch = "+".repeat(COMMIT_RECAP_MAX_PATCH_CHARS + 500);
    const { deps: d, complete } = deps({ readDiff: async () => ({ files: ["a"], patch }) });

    await answerCommitRecapRequest(REQUEST, d);

    const { input } = (complete as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(input).toContain(`cut to its first ${COMMIT_RECAP_MAX_PATCH_CHARS} characters`);
    expect(input.length).toBeLessThan(COMMIT_RECAP_MAX_PATCH_CHARS + 500);
  });

  it("does not call the model when nothing changed", async () => {
    const { deps: d, complete } = deps({ readDiff: async () => ({ files: [], patch: "  \n" }) });

    const response = await answerCommitRecapRequest(REQUEST, d);

    expect(response.payload.error).toBe("There are no uncommitted changes to summarize.");
    expect(complete).not.toHaveBeenCalled();
  });

  it("passes a client failure on as one line", async () => {
    const { deps: d } = deps({
      complete: async () => {
        throw new OpenAiError("no_api_key", "No OpenAI API key.");
      },
    });

    const response = await answerCommitRecapRequest(REQUEST, d);

    expect(response.payload).toEqual({
      requestId: "r1",
      message: null,
      error: "No OpenAI API key.",
    });
  });

  it("logs and hides an unexpected failure", async () => {
    const { deps: d } = deps({
      readDiff: async () => {
        throw new Error("git exploded");
      },
    });

    const response = await answerCommitRecapRequest(REQUEST, d);

    expect(response.payload.error).toBe("Could not write a commit recap.");
    expect(d.logger.warn).toHaveBeenCalled();
  });
});

describe("cleanCommitMessage", () => {
  it("drops fences and wrapping quotes and keeps a body", () => {
    expect(cleanCommitMessage('```\n"Count two\n\nIt was off by one."\n```')).toBe(
      "Count two\n\nIt was off by one.",
    );
  });
});
