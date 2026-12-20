import { highlightTree, tagHighlighter } from "@lezer/highlight";
import { describe, expect, it } from "vitest";
import { syntaxRoleTags } from "../../highlight-style";
import { getLanguageForFile } from "..";

const roles = tagHighlighter(syntaxRoleTags.map(({ tag, role }) => ({ tag, class: role })));

function styled(code: string, filename: string): Array<Array<[string, string]>> {
  const language = getLanguageForFile(filename);
  if (!language) throw new Error(`Missing language for ${filename}`);
  const lines: Array<Array<[string, string]>> = code.split("\n").map(() => []);
  const lineStarts = [0];
  for (let index = code.indexOf("\n"); index !== -1; index = code.indexOf("\n", index + 1)) {
    lineStarts.push(index + 1);
  }
  highlightTree(language.parser.parse(code), roles, (from, to, role) => {
    let line = lineStarts.findLastIndex((start) => start <= from);
    let start = from;
    while (start < to) {
      const lineEnd = line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : code.length;
      const end = Math.min(to, lineEnd);
      if (end > start) lines[line].push([role, code.slice(start, end)]);
      start = end + 1;
      line++;
    }
  });
  return lines;
}

describe("language by filename", () => {
  it.each([
    [".env", "env"],
    [".env.local", "env"],
    [".env.production", "env"],
    [".env.example", "env"],
    ["app.env", "env"],
    ["apps/backend/env/.local.app.env", "env"],
    [".envrc", "env"],
    ["schema.prisma", "prisma"],
    ["prisma/schema.prisma", "prisma"],
    ["notes.txt", "text"],
    ["NOTES.TXT", "text"],
    ["readme.text", "text"],
    ["server.log", "log"],
    ["LICENSE", "text"],
    ["src/Makefile", "text"],
    [".gitignore", "text"],
    ["CMakeLists.txt", "cmake"],
    ["config.ini", "properties"],
    ["types.env.d.ts", ""],
    [".env.d.ts", ""],
  ])("%s is %s", (filename, name) => {
    expect(getLanguageForFile(filename)?.name ?? "").toBe(name);
  });

  it("leaves a file with an unknown extension plain", () => {
    expect(getLanguageForFile("data.xyz")).toBeNull();
  });
});

describe("env", () => {
  it("colors comments, export, keys, values and constants", () => {
    const lines = styled(
      ["# db", "export HOST=localhost", "PORT=3000 # port", "DEBUG=true", "NAME='a $b'"].join("\n"),
      ".env",
    );
    expect(lines).toEqual([
      [["comment", "# db"]],
      [
        ["keyword", "export"],
        ["property", "HOST"],
        ["operator", "="],
        ["string", "localhost"],
      ],
      [
        ["property", "PORT"],
        ["operator", "="],
        ["number", "3000"],
        ["comment", "# port"],
      ],
      [
        ["property", "DEBUG"],
        ["operator", "="],
        ["literal", "true"],
      ],
      [
        ["property", "NAME"],
        ["operator", "="],
        ["string", "'a $b'"],
      ],
    ]);
  });

  it("highlights escapes and interpolation inside double quotes and bare values", () => {
    const [quoted, bare] = styled(['A="x ${B}\\n"', "C=$HOME/bin"].join("\n"), ".env");
    expect(quoted).toContainEqual(["variable", "${B}"]);
    expect(quoted).toContainEqual(["escape", "\\n"]);
    expect(bare).toContainEqual(["variable", "$HOME"]);
  });

  it("keeps a multi-line quoted value in one string and the next key normal", () => {
    const lines = styled('KEY="one\ntwo $X\n"\nNEXT=1', ".env");
    expect(lines[1]).toEqual([
      ["string", "two "],
      ["variable", "$X"],
    ]);
    expect(lines[3][0]).toEqual(["property", "NEXT"]);
  });

  it("keeps a quoted PEM block whose last line is base64 padding in one string", () => {
    const lines = styled(
      [
        'TLS_CERT="-----BEGIN CERTIFICATE-----',
        "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj",
        "AB==",
        "ABC=",
        '-----END CERTIFICATE-----"',
        "NEXT=1",
      ].join("\n"),
      ".env",
    );
    expect(lines.slice(1, 5)).toEqual([
      [["string", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj"]],
      [["string", "AB=="]],
      [["string", "ABC="]],
      [["string", '-----END CERTIFICATE-----"']],
    ]);
    expect(lines[5][0]).toEqual(["property", "NEXT"]);
  });

  it("recovers at the next assignment when a quote is never closed", () => {
    const lines = styled('KEY="open\nNEXT=1', ".env");
    expect(lines[1]).toEqual([
      ["property", "NEXT"],
      ["operator", "="],
      ["number", "1"],
    ]);
  });
});

describe("prisma", () => {
  const schema = [
    "generator client {",
    '  provider = "prisma-client-js"',
    "}",
    "/// A user",
    "model User {",
    "  id    String  @id @default(uuid())",
    "  mail  String? @unique",
    "  posts Post[]",
    "  role  Role    @default(USER)",
    '  @@map("users")',
    "}",
  ].join("\n");

  it("colors blocks, names, types, modifiers, attributes and functions", () => {
    const lines = styled(schema, "schema.prisma");
    expect(lines[0]).toEqual([
      ["keyword", "generator"],
      ["class", "client"],
    ]);
    expect(lines[1]).toEqual([
      ["property", "provider"],
      ["operator", "="],
      ["string", '"prisma-client-js"'],
    ]);
    expect(lines[3]).toEqual([["comment", "/// A user"]]);
    expect(lines[4]).toEqual([
      ["keyword", "model"],
      ["class", "User"],
    ]);
    expect(lines[5]).toEqual([
      ["property", "id"],
      ["class", "String"],
      ["attribute", "@id"],
      ["attribute", "@default"],
      ["function", "uuid"],
    ]);
    expect(lines[6]).toContainEqual(["operator", "?"]);
    expect(lines[7]).toEqual([
      ["property", "posts"],
      ["class", "Post"],
      ["operator", "[]"],
    ]);
    expect(lines[8]).toContainEqual(["class", "Role"]);
    expect(lines[9]).toEqual([
      ["attribute", "@@map"],
      ["string", '"users"'],
    ]);
  });

  it("treats a field named like a keyword as a field", () => {
    const [, field] = styled("model A {\n  type Int\n}", "schema.prisma");
    expect(field).toEqual([
      ["property", "type"],
      ["class", "Int"],
    ]);
  });
});

describe("plain text", () => {
  it("colors urls, quoted strings, numbers, timestamps and labels, and leaves prose alone", () => {
    const lines = styled(
      [
        "Title: notes",
        'See https://example.com/a. "quoted" and don\'t 3 items',
        "2026-12-19T10:20:30Z abc123",
        "Some prose with no markup at all.",
      ].join("\n"),
      "notes.txt",
    );
    expect(lines[0]).toEqual([["property", "Title:"]]);
    expect(lines[1]).toEqual([
      ["link", "https://example.com/a"],
      ["string", '"quoted"'],
      ["number", "3"],
    ]);
    expect(lines[2]).toEqual([["number", "2026-12-19T10:20:30Z"]]);
    expect(lines[3]).toEqual([]);
  });

  it("colors log levels only in a log", () => {
    const log = "2026-12-19 10:20:30 ERROR failed\nWARN slow\nINFO ok";
    expect(styled(log, "server.log")).toEqual([
      [
        ["number", "2026-12-19 10:20:30"],
        ["diffDeletion", "ERROR"],
      ],
      [["class", "WARN"]],
      [["comment", "INFO"]],
    ]);
    expect(styled("ERROR failed", "notes.txt")).toEqual([[]]);
  });
});
