import { describe, expect, it } from "vitest";

import { i18n } from "@/i18n/i18next";
import { formatMessageTimestamp } from "@/utils/time";
import { getNotificationMessage, getProviderSwitchLabel } from "./message-provider-switch-label";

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

describe("getNotificationMessage", () => {
  const message = "Waiting for usage reset at 21:20 on Profile 2";
  const cause = { kind: "usage_wait", resetsAt: RESETS.toISOString(), account: "Profile 2" };

  it("words a wait for a usage reset in the app, with the reset in the viewer's time", () => {
    const time = formatMessageTimestamp(RESETS, NOW);
    expect(getNotificationMessage({ message, cause, now: NOW })).toBe(
      `Waiting for usage reset at ${time} on Profile 2`,
    );
  });

  it("keeps the daemon's line when it gives no cause, an unknown one, or a broken time", () => {
    expect(getNotificationMessage({ message })).toBe(message);
    expect(getNotificationMessage({ message, cause: { kind: "later" } })).toBe(message);
    expect(getNotificationMessage({ message, cause: { ...cause, resetsAt: "soon" } })).toBe(
      message,
    );
  });

  it("renders in the active app language", async () => {
    await i18n.changeLanguage("es");
    try {
      expect(getNotificationMessage({ message, cause, now: NOW })).toMatch(
        /^Esperando el restablecimiento de uso a las .+ en Profile 2$/,
      );
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
