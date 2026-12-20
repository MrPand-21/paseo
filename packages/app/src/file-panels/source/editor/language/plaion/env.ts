import type { StreamParser, StringStream } from "@codemirror/language";

interface EnvState {
  value: boolean;
  quote: string | null;
}

const ASSIGNMENT = /^\s*(?:export\s+)?[A-Za-z_][\w.-]*=/;
// The padded last line of a base64 block, such as a PEM key, reads like `NAME=`.
const BASE64_TAIL = /^\s*[A-Za-z0-9+/]+={1,2}\s*$/;
const INTERPOLATION = /^\$(?:\{[^}\s]*\}|\w+)/;

export const envMode: StreamParser<EnvState> = {
  name: "env",
  startState: () => ({ value: false, quote: null }),
  languageData: { commentTokens: { line: "#" } },
  token(stream, state) {
    // A quote left open would swallow the file, so an assignment line ends it.
    if (stream.sol() && state.quote && startsAssignment(stream.string)) state.quote = null;
    if (stream.sol() && !state.quote) state.value = false;
    if (state.quote) return quoted(stream, state, state.quote);
    if (stream.eatSpace()) return null;
    if (stream.peek() === "#" && (stream.pos === 0 || /\s/.test(stream.string[stream.pos - 1]))) {
      stream.skipToEnd();
      return "comment";
    }
    return state.value ? value(stream, state) : key(stream, state);
  },
};

function startsAssignment(line: string): boolean {
  if (!ASSIGNMENT.test(line)) return false;
  return !(BASE64_TAIL.test(line) && line.trim().length % 4 === 0);
}

function key(stream: StringStream, state: EnvState): string | null {
  if (stream.match(/^export(?=\s)/)) return "keyword";
  if (stream.match(/^[\w.-]+/)) return "propertyName";
  if (stream.eat("=")) {
    state.value = true;
    return "operator";
  }
  stream.next();
  return null;
}

function value(stream: StringStream, state: EnvState): string {
  const quote = stream.peek();
  if (quote === '"' || quote === "'") {
    stream.next();
    state.quote = quote;
    return "string";
  }
  if (stream.match(INTERPOLATION)) return "variableName.special";
  stream.next();
  stream.eatWhile(/[^\s$]/);
  const word = stream.current();
  if (/^-?\d+(?:\.\d+)?$/.test(word)) return "number";
  if (/^(?:true|false)$/i.test(word)) return "bool";
  if (/^null$/i.test(word)) return "null";
  return "string";
}

function quoted(stream: StringStream, state: EnvState, quote: string): string {
  if (stream.eat(quote)) {
    state.quote = null;
    return "string";
  }
  if (quote === '"') {
    if (stream.peek() === "\\") {
      stream.next();
      stream.next();
      return "escape";
    }
    if (stream.match(INTERPOLATION)) return "variableName.special";
  }
  stream.next();
  stream.eatWhile(quote === '"' ? /[^"\\$]/ : /[^']/);
  return "string";
}
