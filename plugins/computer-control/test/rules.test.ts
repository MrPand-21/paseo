import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { readKeys, saveKey } from "../server/key.js";
import { Listing } from "../server/mac-screen.js";
import { isSensitiveInApp } from "../server/mac.js";
import type { Decision } from "../server/model.js";
import { type Action, type Hands, type Screen, Task } from "../server/task.js";

const click = (ref: string): Action => ({ cmd: "click", ref, text: "" });
const press = (text: string): Action => ({ cmd: "press", ref: "", text });

test("sending, deleting and approving in an app need a yes, whatever the model says", () => {
  const button = (name: string) => ({ name, role: "button" });
  expect(isSensitiveInApp("Mail", click("Send"), button("Send"), false)).toBe(true);
  expect(isSensitiveInApp("TextEdit", click("Delete"), button("Delete"), false)).toBe(true);
  expect(isSensitiveInApp("Plaion", click("Allow"), button("Allow once"), false)).toBe(true);
  expect(isSensitiveInApp("WhatsApp", press("return"), undefined, false)).toBe(true);
  expect(isSensitiveInApp("Terminal", press("Enter"), undefined, false)).toBe(true);
  expect(isSensitiveInApp("Calculator", click("7"), button("7"), false)).toBe(false);
  expect(isSensitiveInApp("Calculator", click("7"), button("7"), true)).toBe(true);
  const chat = { name: "Ann: please send it", role: "row" };
  expect(isSensitiveInApp("WhatsApp", click("Ann"), chat, false)).toBe(false);
});

test("controls are called by what they say, and the Apple menu is left out", () => {
  const listing = new Listing();
  const button = (ref: string, name: string) => ({
    role: "button",
    name,
    ref_id: ref,
    available_actions: ["Click"],
  });
  const lines = listing.window({
    role: "window",
    name: "Demo",
    children: [button("e6", "7"), button("e7", "Play"), button("e8", "Play")],
  });
  expect(lines).toEqual(["window Demo", 'button "7"', 'button "Play"', 'button "Play #2"']);
  expect(listing.targets.get("7")?.ref).toBe("e6");
  expect(listing.targets.get("play #2")?.ref).toBe("e8");

  const item = (name: string, children?: object[]) => ({
    role: "menuitem",
    name,
    ref_id: name,
    children,
  });
  const menus = listing.menus({
    role: "menu",
    children: [item("Apple", [item("Shut Down…")]), item("File", [item("New")])],
  } as never);
  expect(menus).toEqual(['"File > New"']);
});

test("a held action runs only after the task is advanced again", async () => {
  const performed: string[] = [];
  const hands: Hands<Screen> = {
    instructions: "",
    commands: ["click"],
    look: async () => ({ at: "app", text: "" }),
    async perform(action) {
      performed.push(action.ref);
      return { ok: true, text: "" };
    },
    settle: async () => {},
    describe: (action) => action.ref,
    sensitive: (action) => action.ref === "Send",
  };
  const decisions: Decision[] = [
    { status: "working", actions: [click("Write"), click("Send")], sensitive: false, answer: "" },
    { status: "done", actions: [], sensitive: false, answer: "Sent." },
  ];
  const task = new Task(hands, "goal", async () => decisions.shift()!);
  expect(await task.advance()).toEqual({ status: "needs_confirmation", answer: "Send" });
  expect(performed).toEqual(["Write"]);
  expect(await task.advance()).toEqual({ status: "done", answer: "Sent." });
  expect(performed).toEqual(["Write", "Send"]);
});

test("saving a key keeps the rest of plaion.json and stays private to the user", async () => {
  const env = { PASEO_HOME: await mkdtemp(path.join(tmpdir(), "plaion-key-")) };
  const file = path.join(env.PASEO_HOME, "plaion.json");
  expect(await readKeys(env)).toEqual([]);
  await writeFile(file, JSON.stringify({ openai: { apiKey: "old", model: "m" }, other: 1 }));
  await saveKey("claude", "second", env);
  await saveKey("openai", "new", env);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
    openai: { apiKey: "new", model: "m" },
    anthropic: { apiKey: "second" },
    other: 1,
  });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await readKeys(env)).toEqual([
    { provider: "openai", apiKey: "new", source: "file" },
    { provider: "claude", apiKey: "second", source: "file" },
  ]);
  await writeFile(file, "{ broken");
  await expect(saveKey("openai", "newer", env)).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe("{ broken");
});
