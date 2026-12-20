import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, onTestFinished } from "vitest";
import { createTempDirSync, removeTempDirSync } from "../../../test-utils/temp-dir.js";
import { createWaitStore, waitsFilePath, type Wait } from "./waits.js";

function createHome(): string {
  const home = createTempDirSync("paseo-rotation-waits-");
  onTestFinished(() => removeTempDirSync(home));
  return home;
}

const wait = (agentId: string, provider = "claude-b"): Wait => ({
  agentId,
  provider,
  until: "2026-12-19T21:21:00.000Z",
  model: "claude-opus-5-5",
});

const open = (home: string, onUnreadable?: (error: unknown) => void) =>
  createWaitStore({ file: waitsFilePath(home), onUnreadable });

describe("rotation waits", () => {
  it("has no waits before any is saved", async () => {
    expect(await open(createHome()).all()).toEqual([]);
  });

  it("keeps a wait across a restart", async () => {
    const home = createHome();
    await open(home).save(wait("agent-1"));

    expect(await open(home).all()).toEqual([wait("agent-1")]);
    expect(JSON.parse(readFileSync(waitsFilePath(home), "utf-8"))).toEqual({
      version: 1,
      waits: [wait("agent-1")],
    });
  });

  it("keeps one wait per agent, the latest", async () => {
    const store = open(createHome());
    await store.save(wait("agent-1"));
    await store.save(wait("agent-2"));
    await store.save(wait("agent-1", "claude-c"));

    expect(await store.all()).toEqual([wait("agent-2"), wait("agent-1", "claude-c")]);
  });

  it("removes a cancelled wait and leaves the others", async () => {
    const home = createHome();
    const store = open(home);
    await Promise.all([store.save(wait("agent-1")), store.save(wait("agent-2"))]);
    await store.remove("agent-1");
    await store.remove("agent-missing");

    expect(await open(home).all()).toEqual([wait("agent-2")]);
  });

  it("starts with no waits when the file is unreadable, and says so", async () => {
    const home = createHome();
    writeFileSync(waitsFilePath(home), "{ not json");
    const unreadable: unknown[] = [];

    expect(await open(home, (error) => unreadable.push(error)).all()).toEqual([]);
    expect(unreadable).toHaveLength(1);
  });
});
