import type { UsageWindow } from "./policy.js";

/** The fields rotation reads from a usage source's window, in either report shape. */
export interface ReportedUsageWindow {
  id: string;
  label?: string;
  usedPct?: number | null;
  resetsAt?: string | null;
}

/** One login's usage report as the usage registry answers it for a launch target. */
export type ReportedUsage =
  | { status: "pending" }
  | {
      status: "ready";
      entry: { report: { status: string; windows?: readonly ReportedUsageWindow[] } };
    };

const MODEL_WINDOW_PREFIX = "weekly_model_";
// Usage sources label a model-scoped weekly window "Weekly · <model>".
const MODEL_LABEL_SEPARATOR = "\u00b7";

/**
 * Maps a usage source's windows to the ones rotation rules on. Windows it has no rule for (a
 * surface-scoped weekly limit, another vendor's window) and windows without a percent are left out.
 */
export function toUsageWindows(windows: readonly ReportedUsageWindow[]): UsageWindow[] {
  const mapped: UsageWindow[] = [];
  for (const window of windows) {
    if (typeof window.usedPct !== "number" || !Number.isFinite(window.usedPct)) continue;
    const reading = {
      usedPercent: window.usedPct,
      ...(window.resetsAt ? { resetsAt: window.resetsAt } : {}),
    };
    if (window.id === "five_hour") {
      mapped.push({ kind: "five_hour", ...reading });
    } else if (window.id === "weekly") {
      mapped.push({ kind: "weekly", ...reading });
    } else if (window.id.startsWith(MODEL_WINDOW_PREFIX)) {
      mapped.push({ kind: "weekly_model", model: scopedModel(window), ...reading });
    }
  }
  return mapped;
}

/** The reading of the first report that has one, or `null` when the account's usage is unknown. */
export function readingFromReports(reports: readonly ReportedUsage[]): UsageWindow[] | null {
  for (const report of reports) {
    if (report.status !== "ready" || report.entry.report.status !== "available") continue;
    return toUsageWindows(report.entry.report.windows ?? []);
  }
  return null;
}

/** A later reading replaces the windows it names and keeps the ones it leaves out. */
export function mergeUsage(
  known: UsageWindow[] | null,
  observed: UsageWindow[] | null,
): UsageWindow[] | null {
  if (!observed || observed.length === 0) return known;
  if (!known) return observed;
  const key = (window: UsageWindow) => `${window.kind}:${window.model ?? ""}`;
  const replaced = new Set(observed.map(key));
  return [...known.filter((window) => !replaced.has(key(window))), ...observed];
}

function scopedModel(window: ReportedUsageWindow): string {
  const named = window.label?.split(MODEL_LABEL_SEPARATOR).at(1)?.trim();
  return named || window.id.slice(MODEL_WINDOW_PREFIX.length);
}
