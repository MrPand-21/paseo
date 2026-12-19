export interface PlaionSearchQuery {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export type PlaionSearchMatcher = { ok: true; matcher: RegExp } | { ok: false; message: string };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The JS pattern for a query. It decides which lines the Node scan keeps and where the hits sit
 * in every line, whichever engine found the line. A whole word may not touch a word character on
 * either side, which is how ripgrep's and git grep's `-w` read it.
 */
export function buildPlaionSearchMatcher(input: PlaionSearchQuery): PlaionSearchMatcher {
  const source = input.regex ? input.query : escapeRegExp(input.query);
  const wrapped = input.wholeWord ? `(?<!\\w)(?:${source})(?!\\w)` : source;
  try {
    return { ok: true, matcher: new RegExp(wrapped, input.caseSensitive ? "g" : "gi") };
  } catch (error) {
    return { ok: false, message: describeRegexError(error) };
  }
}

/** The engine's reason alone: its message also quotes the wrapped pattern, which the user never typed. */
function describeRegexError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Invalid regular expression: \/[\s\S]*\/[a-z]*: /, "");
}

/** `[start, end)` offsets of the non-empty hits of `matcher` in `text`. */
export function findPlaionSearchRanges(text: string, matcher: RegExp): [number, number][] {
  const ranges: [number, number][] = [];
  matcher.lastIndex = 0;
  for (let hit = matcher.exec(text); hit; hit = matcher.exec(text)) {
    if (hit[0].length === 0) {
      matcher.lastIndex += 1;
      continue;
    }
    ranges.push([hit.index, hit.index + hit[0].length]);
  }
  return ranges;
}
