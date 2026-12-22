import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import {
  decideKeepAwake,
  parsePowerState,
  startKeepAwake,
  type HelperProcess,
  type PowerState,
} from "./keep-awake.js";
import { RemoteWakeHolds, type RemoteWakeHold } from "./remote-wake-holds.js";

const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const AC: PowerState = { source: "ac" };
const working: RemoteWakeHold = { working: true, lastActiveAt: NOW - 5 * HOUR_MS };
const recent: RemoteWakeHold = { working: false, lastActiveAt: NOW - HOUR_MS };
const abandoned: RemoteWakeHold = { working: false, lastActiveAt: NOW - 13 * HOUR_MS };
const idle: RemoteWakeHold = { working: false, lastActiveAt: NOW - 3 * HOUR_MS };

function battery(percent: number): PowerState {
  return { source: "battery", percent };
}

describe("decideKeepAwake", () => {
  it.each([
    { holds: [], power: AC, awake: false, reason: "no remote chats" },
    { holds: [working], power: null, awake: false, reason: "power source unknown" },
    { holds: [idle], power: AC, awake: true, reason: "on AC power" },
    { holds: [abandoned], power: AC, awake: false, reason: "no remote chats" },
    { holds: [working], power: battery(20), awake: false, reason: "battery is low" },
    { holds: [working], power: battery(21), awake: true, reason: "a remote chat is working" },
    {
      holds: [idle, recent],
      power: battery(80),
      awake: true,
      reason: "a remote chat was active recently",
    },
    {
      holds: [idle],
      power: battery(80),
      awake: false,
      reason: "remote chats are idle on battery",
    },
  ])("$reason", ({ holds, power, awake, reason }) => {
    expect(decideKeepAwake(holds, power, NOW)).toEqual({ awake, reason });
  });
});

it("reads the power source from pmset", () => {
  const onBattery =
    "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t81%; discharging; 5:17 remaining present: true\n";
  const onAc =
    "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t9%; charging; 1:00 remaining present: true\n";
  expect(parsePowerState(onBattery)).toEqual(battery(81));
  expect(parsePowerState(onAc)).toEqual(AC);
  expect(parsePowerState("")).toBeNull();
});

describe("startKeepAwake", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs one helper at a time and always clears the lid flag", async () => {
    const events: string[] = [];
    let end: (ending: string) => void = () => {};
    let power = AC;
    const holds = new RemoteWakeHolds();
    const stop = startKeepAwake({
      helperPath: "/helper",
      holds,
      logger: pino({ level: "silent" }),
      readPower: async () => power,
      spawnHelper: (args): HelperProcess => {
        events.push(args[0] ?? "run");
        return {
          stop: () => events.push("stop"),
          ended: new Promise((resolve) => {
            end = resolve;
          }),
        };
      },
    });
    async function helperEnds(ending: string): Promise<void> {
      end(ending);
      await vi.advanceTimersByTimeAsync(0);
    }
    function takeEvents(): string[] {
      return events.splice(0);
    }

    holds.set("a", idle);
    await vi.advanceTimersByTimeAsync(0);
    expect(takeEvents()).toEqual(["--restore"]);
    await helperEnds("exit code 0");
    expect(takeEvents()).toEqual(["run"]);

    holds.set("b", working);
    await vi.advanceTimersByTimeAsync(0);
    expect(takeEvents()).toEqual([]);

    await helperEnds("SIGKILL");
    expect(takeEvents()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(takeEvents()).toEqual(["run"]);

    power = battery(15);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(takeEvents()).toEqual(["stop"]);
    power = AC;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(takeEvents()).toEqual([]);
    await helperEnds("exit code 0");
    expect(takeEvents()).toEqual(["run"]);

    await helperEnds("SIGKILL");
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(takeEvents()).toEqual(["--restore"]);
  });
});
