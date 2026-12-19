export type FindQuery =
  | { kind: "find"; text: string }
  | { kind: "line"; line: number; column?: number };

const LINE_QUERY = /^\s*:(\d+)(?::(\d*))?\s*$/;

/** `:12` and `:12:5` jump to a position, like VS Code. Anything else is a search. */
export function parseFindQuery(input: string): FindQuery {
  const match = LINE_QUERY.exec(input);
  if (!match) return { kind: "find", text: input };
  const line = toCount(match[1]);
  return match[2] ? { kind: "line", line, column: toCount(match[2]) } : { kind: "line", line };
}

function toCount(digits: string): number {
  return Math.min(Number(digits), Number.MAX_SAFE_INTEGER);
}
