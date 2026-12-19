import { createTempDirSync, removeTempDirSync } from "../../../test-utils/temp-dir.js";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, onTestFinished } from "vitest";
import { createHoldStore, holdsFilePath } from "./holds.js";
import type { Hold } from "./policy.js";

const NOW = new Date("2026-12-19T18:00:00.000Z");
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

function hold(provider: string, hours: number, source: Hold["source"] = "rotation"): Hold {
  return { provider, until: at(hours), window: "five_hour", source };
}

function createHome(): string {
  const home = createTempDirSync("paseo-rotation-holds-");
  onTestFinished(() => removeTempDirSync(home));
  return home;
}

const open = (home: string, onUnreadable?: (error: unknown) => void) =>
  createHoldStore({ file: holdsFilePath(home), onUnreadable });

describe("rotation holds", () => {
  it("has no holds before any is saved", async () => {
    expect(await open(createHome()).active(NOW)).toEqual([]);
  });

  it("keeps a hold across a restart", async () => {
    const home = createHome();
    await open(home).place(hold("claude", 3), NOW);

    expect(await open(home).active(NOW)).toEqual([hold("claude", 3)]);
    expect(JSON.parse(readFileSync(holdsFilePath(home), "utf-8"))).toEqual({
      version: 1,
      holds: [hold("claude", 3)],
    });
  });

  it("lets a hold go when its time has passed", async () => {
    const store = open(createHome());
    await store.place(hold("claude", 3), NOW);

    expect(await store.active(new Date(NOW.getTime() + 2 * 3_600_000))).toHaveLength(1);
    expect(await store.active(new Date(NOW.getTime() + 3 * 3_600_000))).toEqual([]);
  });

  it("drops expired holds from the file on the next save", async () => {
    const home = createHome();
    const store = open(home);
    await store.place(hold("claude", 1), NOW);
    await store.place(hold("claude-b", 5), new Date(NOW.getTime() + 2 * 3_600_000));

    expect(JSON.parse(readFileSync(holdsFilePath(home), "utf-8")).holds).toEqual([
      hold("claude-b", 5),
    ]);
  });

  it("never replaces a manual hold with a rotation hold", async () => {
    const store = open(createHome());
    await store.place(hold("claude", 48, "manual"), NOW);

    expect(await store.place(hold("claude", 3), NOW)).toEqual(hold("claude", 48, "manual"));
    expect(await store.active(NOW)).toEqual([hold("claude", 48, "manual")]);
  });

  it("holds an account again for rotation once its manual hold has run out", async () => {
    const store = open(createHome());
    await store.place(hold("claude", -1, "manual"), NOW);

    expect(await store.place(hold("claude", 3), NOW)).toEqual(hold("claude", 3));
    expect(await store.active(NOW)).toEqual([hold("claude", 3)]);
  });

  it("never lifts a manual hold for rotation", async () => {
    const store = open(createHome());
    await store.place(hold("claude", 48, "manual"), NOW);
    await store.place(hold("claude-b", 3), NOW);

    await store.lift("claude", "rotation");
    await store.lift("claude-b", "rotation");

    expect(await store.active(NOW)).toEqual([hold("claude", 48, "manual")]);
  });

  it("lets the user replace and lift any hold", async () => {
    const store = open(createHome());
    await store.place(hold("claude", 3), NOW);

    expect(await store.place(hold("claude", 48, "manual"), NOW)).toEqual(
      hold("claude", 48, "manual"),
    );
    await store.lift("claude", "manual");
    expect(await store.active(NOW)).toEqual([]);
  });

  it("never shortens a rotation hold that is still running", async () => {
    const store = open(createHome());
    await store.place(hold("claude", 72), NOW);

    expect(await store.place(hold("claude", 3), NOW)).toEqual(hold("claude", 72));
    expect(await store.place(hold("claude", 100), NOW)).toEqual(hold("claude", 100));
  });

  it("saves every hold when several are placed at once", async () => {
    const store = open(createHome());
    await Promise.all([
      store.place(hold("claude", 3), NOW),
      store.place(hold("claude-b", 4), NOW),
      store.place(hold("claude-c", 5), NOW),
    ]);

    expect((await store.active(NOW)).map((entry) => entry.provider).sort()).toEqual([
      "claude",
      "claude-b",
      "claude-c",
    ]);
  });

  it("starts with no holds and reports a file it cannot read", async () => {
    const home = createHome();
    writeFileSync(holdsFilePath(home), "{ not json");
    const unreadable: unknown[] = [];
    const store = open(home, (error) => unreadable.push(error));

    expect(await store.active(NOW)).toEqual([]);
    expect(unreadable).toHaveLength(1);
    await store.place(hold("claude", 3), NOW);
    expect(await store.active(NOW)).toEqual([hold("claude", 3)]);
  });
});
