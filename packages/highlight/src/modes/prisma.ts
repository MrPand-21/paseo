import type { StreamParser, StringStream } from "@codemirror/language";

interface PrismaState {
  depth: number;
  block: string | null;
  naming: boolean;
  parens: number;
  words: number;
}

const BLOCKS = new Set(["generator", "datasource", "model", "enum", "type", "view"]);
const SCALARS = new Set([
  "String",
  "Int",
  "BigInt",
  "Float",
  "Decimal",
  "Boolean",
  "DateTime",
  "Json",
  "Bytes",
  "Unsupported",
]);

export const prismaMode: StreamParser<PrismaState> = {
  name: "prisma",
  startState: () => ({
    depth: 0,
    block: null,
    naming: false,
    parens: 0,
    words: 0,
  }),
  languageData: { commentTokens: { line: "//" } },
  token(stream, state) {
    if (stream.sol()) state.words = 0;
    if (stream.eatSpace()) return null;
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^-?\d+(?:\.\d+)?/)) return "number";
    if (stream.match(/^@@?[A-Za-z_][\w.]*/)) return "attributeName";
    if (stream.match(/^(?:\[\]|[?!])/)) return "operator";
    if (stream.match(/^[A-Za-z_]\w*/)) return word(stream, state, stream.current());
    const char = stream.next();
    if (char === "{") state.depth++;
    else if (char === "}" && --state.depth <= 0) Object.assign(state, { depth: 0, block: null });
    else if (char === "(") state.parens++;
    else if (char === ")") state.parens = Math.max(0, state.parens - 1);
    else if (char === "=") return "operator";
    return null;
  },
};

function word(stream: StringStream, state: PrismaState, text: string): string | null {
  if (state.depth === 0) {
    if (BLOCKS.has(text)) {
      state.block = text;
      state.naming = true;
      return "keyword";
    }
    if (state.naming) {
      state.naming = false;
      return "className";
    }
    return null;
  }
  const config = state.block === "generator" || state.block === "datasource";
  if (state.parens > 0 || config) {
    if (stream.peek() === "(") return "variableName.function";
    if (text === "true" || text === "false") return "bool";
    if (text === "null") return "null";
    if (stream.match(/^\s*:/, false)) return "propertyName";
    return config && state.parens === 0 && state.words++ === 0 ? "propertyName" : "variableName";
  }
  const position = state.words++;
  if (position === 0) return "propertyName";
  if (position === 1 && state.block !== "enum") return SCALARS.has(text) ? "typeName" : "className";
  return null;
}
