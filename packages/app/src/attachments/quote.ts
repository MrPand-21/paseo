import type { AgentAttachment } from "@getpaseo/protocol/messages";
import type { Quote, UserComposerAttachment } from "./types";

export const QUOTE_MAX_CHARS = 20_000;
const PREVIEW_MAX_CHARS = 56;
const LIST_PREVIEW_MAX_CHARS = 600;

type QuoteInput = Omit<Quote, "omittedChars">;

/** The quote with its text cut to the cap; null when the selection holds nothing but whitespace. */
export function createQuote(input: QuoteInput): Quote | null {
  const text = input.text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  if (text.length === 0) {
    return null;
  }
  const quote: Quote = { ...input, text };
  if (text.length > QUOTE_MAX_CHARS) {
    quote.text = text.slice(0, QUOTE_MAX_CHARS);
    quote.omittedChars = text.length - QUOTE_MAX_CHARS;
  }
  if (quote.source === "code" && quote.path) {
    quote.path = quote.path.trim().replace(/^\.\//, "");
    quote.language ??= languageFromPath(quote.path);
  }
  return quote;
}

function languageFromPath(path: string): string | undefined {
  const extension = path.split("/").pop()?.split(".").slice(1).pop()?.toLowerCase();
  return extension && /^[a-z0-9+#-]{1,10}$/.test(extension) ? extension : undefined;
}

export function getQuoteKey(quote: Quote): string {
  return [
    quote.source,
    quote.path ?? "",
    quote.startLine ?? "",
    quote.endLine ?? "",
    quote.text,
  ].join("\u0000");
}

export function appendQuote(
  current: UserComposerAttachment[],
  quote: Quote,
): UserComposerAttachment[] {
  const key = getQuoteKey(quote);
  const alreadyAttached = current.some(
    (attachment) => attachment.kind === "quote" && getQuoteKey(attachment.quote) === key,
  );
  return alreadyAttached ? current : [...current, { kind: "quote", quote }];
}

/** "src/app.ts:12-18" for code, `replyLabel` for a reply. */
export function getQuoteSourceLabel(quote: Quote, replyLabel: string): string {
  if (quote.source === "reply" || !quote.path) {
    return replyLabel;
  }
  return `${quote.path}${formatLines(quote)}`;
}

/** The quote's first line, squeezed to one line of the chip. */
export function getQuotePreview(quote: Quote): string {
  const firstLine = quote.text.split("\n").find((line) => line.trim().length > 0) ?? "";
  return truncate(firstLine.trim().replace(/\s+/g, " "), PREVIEW_MAX_CHARS);
}

/** What the chip's list shows for a quote: the start of its text, with the file when it has one. */
export function getQuoteListDetail(quote: Quote, replyLabel: string): string {
  return `${getQuoteSourceLabel(quote, replyLabel)}\n${truncate(quote.text, LIST_PREVIEW_MAX_CHARS)}`;
}

function formatLines({ startLine, endLine }: Quote): string {
  if (!startLine) {
    return "";
  }
  return endLine && endLine > startLine ? `:${startLine}-${endLine}` : `:${startLine}`;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * The block the agent reads. A reply is a Markdown blockquote and code is a fenced block whose
 * header names the language and `path:start-end`, under one sentence that says what it is, so the
 * user's "this" has one meaning.
 */
export function formatQuoteForAgent(quote: Quote): string {
  const lines: string[] = [];
  if (quote.source === "reply") {
    lines.push(
      "The user quoted this passage from your earlier reply. Their message refers to it.",
      "",
    );
    lines.push(...quote.text.split("\n").map((line) => (line ? `> ${line}` : ">")));
  } else {
    const location = quote.path ? `${quote.path}${formatLines(quote)}` : "";
    lines.push(
      `The user quoted this code${quote.path ? ` from ${location}` : ""}. Their message refers to it.`,
      "",
    );
    const fence = fenceFor(quote.text);
    lines.push(
      `${fence}${[quote.language, location].filter(Boolean).join(" ")}`,
      quote.text,
      fence,
    );
  }
  if (quote.omittedChars) {
    lines.push("", `[Quote cut: ${quote.omittedChars} more characters were selected.]`);
  }
  return lines.join("\n");
}

export function quoteToAgentAttachment(quote: Quote): Extract<AgentAttachment, { type: "text" }> {
  return {
    type: "text",
    mimeType: "text/plain",
    contextKind: "quote",
    title: quote.source === "code" && quote.path ? getQuoteSourceLabel(quote, "") : null,
    text: formatQuoteForAgent(quote),
  };
}
