import { describe, expect, it } from "vitest";
import { mergeUsage, readingFromReports, toUsageWindows } from "./usage.js";

const RESET = "2026-12-19T21:20:00.000Z";

describe("toUsageWindows", () => {
  it("maps the Claude usage source's windows and leaves out the ones rotation has no rule for", () => {
    expect(
      toUsageWindows([
        { id: "five_hour", label: "Session", usedPct: 42, resetsAt: RESET },
        { id: "weekly", label: "Weekly", usedPct: 7, resetsAt: null },
        { id: "weekly_model_fable", label: "Weekly \u00b7 Fable", usedPct: 99, resetsAt: RESET },
        { id: "weekly_model_opus", label: "Opus week", usedPct: 3 },
        { id: "weekly_surface_design", label: "Weekly \u00b7 Design", usedPct: 100 },
        { id: "five_hour", label: "Session", usedPct: null },
        { id: "monthly", label: "Monthly", usedPct: 100 },
      ]),
    ).toEqual([
      { kind: "five_hour", usedPercent: 42, resetsAt: RESET },
      { kind: "weekly", usedPercent: 7 },
      { kind: "weekly_model", model: "Fable", usedPercent: 99, resetsAt: RESET },
      { kind: "weekly_model", model: "opus", usedPercent: 3 },
    ]);
  });
});

describe("readingFromReports", () => {
  const available = (usedPct: number) => ({
    status: "ready" as const,
    entry: { report: { status: "available", windows: [{ id: "weekly", usedPct }] } },
  });

  it("reads the first report that has usage", () => {
    expect(readingFromReports([{ status: "pending" }, available(12), available(80)])).toEqual([
      { kind: "weekly", usedPercent: 12 },
    ]);
  });

  it("is unknown while a report is pending, failed or absent", () => {
    expect(readingFromReports([])).toBeNull();
    expect(readingFromReports([{ status: "pending" }])).toBeNull();
    expect(
      readingFromReports([{ status: "ready", entry: { report: { status: "error" } } }]),
    ).toBeNull();
  });
});

describe("mergeUsage", () => {
  it("replaces the windows a later reading names and keeps the rest", () => {
    expect(
      mergeUsage(
        [
          { kind: "five_hour", usedPercent: 60 },
          { kind: "weekly", usedPercent: 30 },
        ],
        [{ kind: "five_hour", usedPercent: 100, resetsAt: RESET }],
      ),
    ).toEqual([
      { kind: "weekly", usedPercent: 30 },
      { kind: "five_hour", usedPercent: 100, resetsAt: RESET },
    ]);
  });

  it("keeps what is known when nothing was observed", () => {
    expect(mergeUsage(null, null)).toBeNull();
    expect(mergeUsage(null, [])).toBeNull();
    expect(mergeUsage(null, [{ kind: "weekly", usedPercent: 5 }])).toEqual([
      { kind: "weekly", usedPercent: 5 },
    ]);
  });
});
