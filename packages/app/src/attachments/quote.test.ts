import { describe, expect, it } from "vitest";
import { splitComposerAttachmentsForSubmit } from "@/composer/attachments/submit";
import {
  appendQuote,
  createQuote,
  formatQuoteForAgent,
  getQuoteListDetail,
  getQuotePreview,
  getQuoteSourceLabel,
  getSentQuoteSource,
  QUOTE_MAX_CHARS,
  quoteToAgentAttachment,
} from "./quote";
import type { Quote } from "./types";

const code: Quote = {
  source: "code",
  path: "src/app.ts",
  startLine: 12,
  endLine: 18,
  language: "ts",
  text: "const a = 1;",
};

describe("createQuote", () => {
  it("drops a selection of only whitespace", () => {
    expect(createQuote({ source: "reply", text: " \n\t " })).toBeNull();
  });

  it("keeps the first line's indentation and drops surrounding blank space", () => {
    expect(createQuote({ source: "reply", text: "\n  indented\nnext\n\n" })?.text).toBe(
      "  indented\nnext",
    );
  });

  it("cuts text past the cap and says how much was left out", () => {
    const quote = createQuote({ source: "reply", text: "a".repeat(QUOTE_MAX_CHARS + 5) });
    expect(quote?.text).toHaveLength(QUOTE_MAX_CHARS);
    expect(quote?.omittedChars).toBe(5);
  });

  it("names the language after the file's extension and cleans the path", () => {
    expect(createQuote({ source: "code", path: "./src/app.ts", text: "x" })).toMatchObject({
      path: "src/app.ts",
      language: "ts",
    });
    expect(
      createQuote({ source: "code", path: "Dockerfile", text: "x" })?.language,
    ).toBeUndefined();
  });
});

describe("appendQuote", () => {
  it("adds a quote once, and keeps the same quote of other lines", () => {
    const once = appendQuote([], code);
    expect(appendQuote(once, { ...code })).toBe(once);
    expect(appendQuote(once, { ...code, startLine: 1, endLine: 2 })).toHaveLength(2);
    expect(appendQuote(once, { ...code, text: "other" })).toHaveLength(2);
  });
});

describe("quote labels", () => {
  it("labels code by path and lines and a reply by its own word", () => {
    expect(getQuoteSourceLabel(code, "Reply")).toBe("src/app.ts:12-18");
    expect(getQuoteSourceLabel({ ...code, endLine: 12 }, "Reply")).toBe("src/app.ts:12");
    expect(getQuoteSourceLabel({ source: "reply", text: "hi" }, "Reply")).toBe("Reply");
  });

  it("lists the source alone when the first line is the whole quote", () => {
    expect(getQuoteListDetail(code, "Reply")).toBe("src/app.ts:12-18");
    expect(getQuoteListDetail({ source: "reply", text: "one\ntwo" }, "Reply")).toBe(
      "Reply\none\ntwo",
    );
  });

  it("previews the first line that has text", () => {
    expect(getQuotePreview({ source: "reply", text: "\n\n  Hello   world\nsecond" })).toBe(
      "Hello world",
    );
    expect(getQuotePreview({ source: "reply", text: "x".repeat(200) })).toHaveLength(56);
  });
});

describe("formatQuoteForAgent", () => {
  it("writes code as a fence whose header names the language and path:lines", () => {
    expect(formatQuoteForAgent(code)).toBe(
      [
        "The user quoted this code from src/app.ts:12-18. Their message refers to it.",
        "",
        "```ts src/app.ts:12-18",
        "const a = 1;",
        "```",
      ].join("\n"),
    );
  });

  it("opens a longer fence than any run of backticks in the code", () => {
    const block = formatQuoteForAgent({ ...code, text: "```\nnested\n```" });
    expect(block).toContain("````ts src/app.ts:12-18\n```\nnested\n```\n````");
  });

  it("writes a reply as a Markdown blockquote", () => {
    expect(formatQuoteForAgent({ source: "reply", text: "one\n\ntwo" })).toBe(
      [
        "The user quoted this passage from your earlier reply. Their message refers to it.",
        "",
        "> one",
        ">",
        "> two",
      ].join("\n"),
    );
  });

  it("notes a cut quote", () => {
    expect(formatQuoteForAgent({ source: "reply", text: "one", omittedChars: 9 })).toContain(
      "[Quote cut: 9 more characters were selected.]",
    );
  });
});

describe("submitting quotes", () => {
  it("sends each quote as its own text attachment that goes ahead of the user's text", () => {
    const reply: Quote = { source: "reply", text: "hello" };
    const { attachments, images } = splitComposerAttachmentsForSubmit([
      { kind: "quote", quote: code },
      { kind: "quote", quote: reply },
    ]);
    expect(images).toEqual([]);
    expect(attachments).toEqual([quoteToAgentAttachment(code), quoteToAgentAttachment(reply)]);
    expect(
      attachments.map((attachment) => attachment.type === "text" && attachment.contextKind),
    ).toEqual(["quote", "quote"]);
    expect(attachments[0]).toMatchObject({ title: "const a = 1;" });
    expect(attachments[1]).toMatchObject({ title: "hello" });
  });

  it("tells a sent quote of code from one of a reply by where it came from", () => {
    expect(getSentQuoteSource(quoteToAgentAttachment(code))).toBe("src/app.ts:12-18");
    expect(getSentQuoteSource(quoteToAgentAttachment({ source: "reply", text: "hi" }))).toBeNull();
  });
});
