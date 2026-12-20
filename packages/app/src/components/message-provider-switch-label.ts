import type { ProviderSwitchCause } from "@getpaseo/protocol/plaion/rotation";
import { i18n } from "@/i18n/i18next";
import { formatResetTime } from "@/plaion/rotation/model";
import { formatMessageTimestamp } from "@/utils/time";

export interface ProviderSwitchLabelInput {
  from: string;
  to: string;
  /** Present when the daemon switched by itself. */
  cause?: ProviderSwitchCause;
  now?: Date;
}

/** The marker line: "Switched from A to B", or the account switch with the limit that caused it. */
export function getProviderSwitchLabel({ from, to, cause, now }: ProviderSwitchLabelInput): string {
  if (!cause) return i18n.t("message.providerSwitch.switched", { from, to });
  const limit = limitName(cause.window);
  const resets = cause.resetsAt ? new Date(cause.resetsAt) : null;
  const detail =
    resets && Number.isFinite(resets.getTime())
      ? i18n.t("message.providerSwitch.limitResets", {
          limit,
          time: formatMessageTimestamp(resets, now),
        })
      : limit;
  return i18n.t("message.providerSwitch.switchedAccount", { from, to, detail });
}

/** A notification line in the app's language when the daemon said why it wrote it. */
export function getNotificationMessage(input: {
  message: string;
  cause?: ProviderSwitchCause;
  now?: Date;
}): string {
  const { message, cause, now } = input;
  if (cause?.kind !== "usage_wait" || !cause.account || !cause.resetsAt) return message;
  const resets = new Date(cause.resetsAt);
  if (!Number.isFinite(resets.getTime())) return message;
  return i18n.t("message.providerSwitch.waitingForReset", {
    time: formatResetTime(resets, now),
    account: cause.account,
  });
}

function limitName(window: string | undefined): string {
  if (window === "five_hour") return i18n.t("message.providerSwitch.limitFiveHour");
  if (window === "weekly") return i18n.t("message.providerSwitch.limitWeekly");
  if (window === "weekly_model") return i18n.t("message.providerSwitch.limitWeeklyModel");
  return i18n.t("message.providerSwitch.limitUsage");
}
