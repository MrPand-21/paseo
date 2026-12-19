import type { StreamParser } from "@codemirror/language";

const URL = /^https?:\/\/[^\s<>"'`)\]]*[^\s<>"'`)\].,;:!?]/;
const TIMESTAMP = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?/;
const NUMBER = /^\d+(?:\.\d+)*/;
const LABEL = /^[A-Za-z][\w.-]*(?: [\w.-]+){0,2}:(?=\s|$)/;
const LEVEL = /^(FATAL|ERROR|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/;
const LEVEL_TOKENS: Record<string, string> = {
  FATAL: "deleted",
  ERROR: "deleted",
  WARN: "className",
  WARNING: "className",
  INFO: "comment",
  DEBUG: "comment",
  TRACE: "comment",
};

function textMode(name: string, levels: boolean): StreamParser<null> {
  return {
    name,
    startState: () => null,
    token(stream) {
      if (stream.eatSpace()) return null;
      if (stream.match(URL)) return "url";
      if (stream.match(/^"[^"\n]*"/)) return "string";
      const previous = stream.string[stream.pos - 1];
      if (previous && /\W/.test(previous) && stream.match(/^'[^'\n]*'(?!\w)/)) return "string";
      if (stream.match(TIMESTAMP) || stream.match(NUMBER)) return "number";
      if (levels) {
        const level = stream.match(LEVEL) as RegExpMatchArray | null;
        if (level) return LEVEL_TOKENS[level[1]];
      }
      if (/^\s*$/.test(stream.string.slice(0, stream.pos)) && stream.match(LABEL)) {
        return "propertyName";
      }
      if (stream.eatWhile(/\w/)) return null;
      stream.next();
      return null;
    },
  };
}

export const plainTextMode = textMode("text", false);
export const logMode = textMode("log", true);
