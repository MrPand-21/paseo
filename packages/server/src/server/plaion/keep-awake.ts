import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { Logger } from "pino";
import {
  REMOTE_IDLE_LIMIT_MS,
  type RemoteWakeHold,
  type RemoteWakeHolds,
} from "./remote-wake-holds.js";

/** Plaion fork: keeps the Mac awake, lid closed included, while a chat has Remote Control on. */

const MIN_BATTERY_PERCENT = 20;
const BATTERY_IDLE_LIMIT_MS = 2 * 60 * 60 * 1000;
const POWER_POLL_MS = 60_000;
const PMSET_TIMEOUT_MS = 10_000;
const RESTART_MAX_DELAY_MS = 60_000;

export type PowerState = { source: "ac" } | { source: "battery"; percent: number };

export interface KeepAwakeDecision {
  awake: boolean;
  reason:
    | "no remote chats"
    | "power source unknown"
    | "on AC power"
    | "battery is low"
    | "a remote chat is working"
    | "a remote chat was active recently"
    | "remote chats are idle on battery";
}

export function decideKeepAwake(
  holds: RemoteWakeHold[],
  power: PowerState | null,
  now: number,
): KeepAwakeDecision {
  const reachable = holds.filter(
    (hold) => hold.working || now - hold.lastActiveAt < REMOTE_IDLE_LIMIT_MS,
  );
  if (reachable.length === 0) return { awake: false, reason: "no remote chats" };
  if (!power) return { awake: false, reason: "power source unknown" };
  if (power.source === "ac") return { awake: true, reason: "on AC power" };
  if (power.percent <= MIN_BATTERY_PERCENT) return { awake: false, reason: "battery is low" };
  if (reachable.some((hold) => hold.working))
    return { awake: true, reason: "a remote chat is working" };
  if (reachable.some((hold) => now - hold.lastActiveAt <= BATTERY_IDLE_LIMIT_MS)) {
    return { awake: true, reason: "a remote chat was active recently" };
  }
  return { awake: false, reason: "remote chats are idle on battery" };
}

/** Reads the output of `pmset -g batt`. */
export function parsePowerState(output: string): PowerState | null {
  if (output.includes("'AC Power'")) return { source: "ac" };
  const percent = /(\d+)%/.exec(output)?.[1];
  return percent ? { source: "battery", percent: Number(percent) } : null;
}

async function readPowerState(): Promise<PowerState | null> {
  const { stdout } = await promisify(execFile)("/usr/bin/pmset", ["-g", "batt"], {
    timeout: PMSET_TIMEOUT_MS,
  });
  return parsePowerState(stdout);
}

export interface HelperProcess {
  stop(): void;
  /** Resolves with how it ended, whether it ran or could not be started. */
  ended: Promise<string>;
}

function spawnHelperProcess(helperPath: string, args: string[], logger: Logger): HelperProcess {
  // The helper stops when its stdin closes, which is how it notices that the daemon died.
  const child = spawn(helperPath, args, { stdio: ["pipe", "ignore", "pipe"] });
  child.stderr.on("data", (chunk: Buffer) => {
    logger.warn({ output: chunk.toString().trim() }, "Keep-awake helper reported a problem");
  });
  return {
    stop: () => child.kill("SIGTERM"),
    ended: new Promise((resolve) => {
      child.once("error", (error) => resolve(error.message));
      child.once("exit", (code, signal) => resolve(signal ?? `exit code ${code}`));
    }),
  };
}

export interface KeepAwakeOptions {
  helperPath: string | undefined;
  holds: RemoteWakeHolds;
  logger: Logger;
  spawnHelper?: (args: string[]) => HelperProcess;
  readPower?: () => Promise<PowerState | null>;
}

/** Returns the function that stops it. */
export function startKeepAwake(options: KeepAwakeOptions): () => void {
  const { helperPath, holds, logger } = options;
  if (!helperPath) return () => {};
  const spawnHelper =
    options.spawnHelper ?? ((args) => spawnHelperProcess(helperPath, args, logger));
  const readPower = options.readPower ?? readPowerState;

  let awake = false;
  let stopped = false;
  let power: PowerState | null = null;
  let pollTimer: NodeJS.Timeout | null = null;
  let restartTimer: NodeJS.Timeout | null = null;
  let crashes = 0;
  // An earlier daemon's helper may have been killed before it could clear the lid flag.
  let lidMayBeBlocked = true;
  let helper: { process: HelperProcess; isLeaving: boolean } | null = null;

  async function launch(args: string[], isLeaving: boolean): Promise<void> {
    const launched = { process: spawnHelper(args), isLeaving };
    const startedAt = Date.now();
    helper = launched;
    const ending = await launched.process.ended;
    helper = null;
    if (!launched.isLeaving) scheduleRestart(ending, Date.now() - startedAt);
    syncHelper();
  }

  function scheduleRestart(ending: string, ranForMs: number): void {
    lidMayBeBlocked = true;
    crashes = ranForMs > RESTART_MAX_DELAY_MS ? 1 : crashes + 1;
    const delayMs = Math.min(1000 * 2 ** (crashes - 1), RESTART_MAX_DELAY_MS);
    logger.warn({ ending, delayMs }, "Keep-awake helper ended unexpectedly, restarting it");
    restartTimer = setTimeout(() => {
      restartTimer = null;
      syncHelper();
    }, delayMs);
  }

  // A helper clears the lid flag as it leaves, so the next one starts only after it is gone.
  function syncHelper(): void {
    if (helper) {
      if (awake || helper.isLeaving) return;
      helper.isLeaving = true;
      helper.process.stop();
      return;
    }
    if (awake) {
      if (!restartTimer) void launch([], false);
      return;
    }
    if (lidMayBeBlocked) {
      lidMayBeBlocked = false;
      void launch(["--restore"], true);
    }
  }

  function decide(): void {
    const decision = decideKeepAwake(holds.values(), power, Date.now());
    if (decision.awake !== awake) {
      awake = decision.awake;
      logger.info(
        { reason: decision.reason, power },
        awake ? "Keeping the Mac awake" : "Letting the Mac sleep",
      );
    }
    syncHelper();
  }

  async function poll(): Promise<void> {
    const reading = await readPower().catch((err: unknown) => {
      logger.warn({ err }, "Could not read the power source");
      return null;
    });
    if (stopped || !pollTimer) return;
    power = reading;
    decide();
  }

  function onHoldsChanged(): void {
    const hasHolds = holds.values().length > 0;
    if (hasHolds && !pollTimer) {
      pollTimer = setInterval(() => void poll(), POWER_POLL_MS);
      void poll();
      return;
    }
    if (!hasHolds && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
      power = null;
    }
    decide();
  }

  syncHelper();
  const unsubscribe = holds.subscribe(onHoldsChanged);
  onHoldsChanged();

  return () => {
    stopped = true;
    unsubscribe();
    if (pollTimer) clearInterval(pollTimer);
    if (restartTimer) clearTimeout(restartTimer);
    awake = false;
    syncHelper();
  };
}
