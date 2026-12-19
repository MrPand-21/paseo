import type { PlaionCommitRecapRequest } from "@getpaseo/protocol/plaion/ai";
import type { SessionOutboundMessage } from "../messages.js";
import { OpenAiError, truncateForPrompt, type OpenAiClient } from "./ai/openai-client.js";

/**
 * Plaion fork: words a commit message for the workspace's uncommitted changes with the OpenAI
 * client. Only the app's button asks for it, so a failure reaches the user as one line.
 */

export type CommitRecapResponse = Extract<
  SessionOutboundMessage,
  { type: "plaion.ai.commit_recap.response" }
>;

export interface CommitRecapDiff {
  files: string[];
  patch: string;
}

export interface CommitRecapDeps {
  readDiff(cwd: string): Promise<CommitRecapDiff>;
  /** Built per request, so a key added to the environment or `plaion.json` applies at once. */
  createClient(): OpenAiClient;
  logger: { warn: (obj: object, msg?: string) => void };
}

export const COMMIT_RECAP_MAX_PATCH_CHARS = 60_000;
// Reasoning tokens count against the limit, so it leaves room for them before the message.
const MAX_OUTPUT_TOKENS = 4_000;
const MAX_MESSAGE_CHARS = 2_000;

const INSTRUCTIONS = [
  "You write git commit messages.",
  "Reply with the message only: a subject line of at most 72 characters in the imperative mood and without a trailing period.",
  "Add a blank line and a short body of plain sentences only when the change needs a why. Most changes do not.",
  "No markdown, no code fences, no quotes around the message.",
].join(" ");

function buildInput(diff: CommitRecapDiff): string {
  const patch = truncateForPrompt(diff.patch, COMMIT_RECAP_MAX_PATCH_CHARS);
  return [
    `Files changed:\n${diff.files.join("\n")}`,
    patch.truncated
      ? `Note: the diff below was cut to its first ${COMMIT_RECAP_MAX_PATCH_CHARS} characters. Later changes are not shown.`
      : null,
    `Diff:\n${patch.text}`,
  ]
    .filter((part) => part !== null)
    .join("\n\n");
}

/** Drops fences and wrapping quotes the model adds despite the instructions. */
export function cleanCommitMessage(raw: string): string {
  const unfenced = raw.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "");
  const unquoted = unfenced.trim().replace(/^(["'`])([\s\S]*)\1$/, "$2");
  return unquoted.trim().slice(0, MAX_MESSAGE_CHARS);
}

export async function answerCommitRecapRequest(
  request: PlaionCommitRecapRequest,
  deps: CommitRecapDeps,
): Promise<CommitRecapResponse> {
  const { requestId } = request;
  const respond = (message: string | null, error: string | null): CommitRecapResponse => ({
    type: "plaion.ai.commit_recap.response",
    payload: { requestId, message, error },
  });

  try {
    const diff = await deps.readDiff(request.cwd);
    if (diff.patch.trim().length === 0) {
      return respond(null, "There are no uncommitted changes to summarize.");
    }
    const raw = await deps.createClient().complete({
      instructions: INSTRUCTIONS,
      input: buildInput(diff),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
    const message = cleanCommitMessage(raw);
    return message
      ? respond(message, null)
      : respond(null, "The model returned an empty commit message.");
  } catch (error) {
    if (error instanceof OpenAiError) return respond(null, error.message);
    deps.logger.warn({ err: error, cwd: request.cwd }, "Commit recap failed");
    return respond(null, "Could not write a commit recap.");
  }
}
