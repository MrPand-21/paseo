import { describe, expect, it } from "vitest";

import { i18n } from "@/i18n/i18next";
import { formatMessageTimestamp } from "@/utils/time";
import { getProviderSwitchLabel } from "./message-provider-switch-label";

const NOW = new Date(2026, 11, 19, 18, 0);
const RESETS = new Date(2026, 11, 19, 21, 20);

describe("getProviderSwitchLabel", () => {
  it("keeps the plain line for a switch the user asked for", () => {
    expect(getProviderSwitchLabel({ from: "Claude", to: "Codex" })).toBe(
      "Switched from Claude to Codex",
    );
  });

  it("names the limit and its reset time for a switch at a usage limit", () => {
    const time = formatMessageTimestamp(RESETS, NOW);
    expect(
      getProviderSwitchLabel({
        from: "Profile 3",
        to: "Profile 2",
        cause: { kind: "usage_limit", window: "five_hour", resetsAt: RESETS.toISOString() },
        now: NOW,
      }),
    ).toBe(`Switched account: Profile 3 → Profile 2 (5-hour limit, resets ${time})`);
  });

  it("names each known limit, and a plain usage limit for one it does not know", () => {
    const label = (window: string | undefined) =>
      getProviderSwitchLabel({ from: "A", to: "B", cause: { kind: "usage_limit", window } });
    expect(label("weekly")).toBe("Switched account: A → B (weekly limit)");
    expect(label("weekly_model")).toBe("Switched account: A → B (weekly model limit)");
    expect(label("unknown")).toBe("Switched account: A → B (usage limit)");
    expect(label(undefined)).toBe("Switched account: A → B (usage limit)");
  });

  it("renders in the active app language", async () => {
    await i18n.changeLanguage("fr");
    try {
      expect(getProviderSwitchLabel({ from: "A", to: "B", cause: { kind: "usage_limit" } })).toBe(
        "Compte changé : A → B (limite d’utilisation)",
      );
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
