import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowChildren,
  SettingsSection,
} from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { rotationModelFor, useRotation } from "./host";
import {
  formatResetTime,
  rotationRowView,
  type RotationChange,
  type RotationModel,
  type RotationRowFact,
  type RotationRowView,
} from "./model";

const WINDOW_LABEL_KEYS = {
  five_hour: "rotation.window.fiveHour",
  weekly: "rotation.window.weekly",
  weekly_model: "rotation.window.weeklyModel",
} as const;

function factText(fact: RotationRowFact, t: TFunction, now: Date): string {
  switch (fact.kind) {
    case "usage":
      return t("rotation.usage", {
        window: t(WINDOW_LABEL_KEYS[fact.window]),
        percent: fact.percent,
      });
    case "usage_unknown":
      return t("rotation.usageUnknown");
    case "held":
      return t("rotation.heldUntil", { time: formatResetTime(fact.until, now) });
    case "waiting":
      return t("rotation.waitingUntil", {
        count: fact.agents,
        time: formatResetTime(fact.until, now),
      });
  }
}

/** Host settings → Providers: the switch for account rotation and one row per login it covers. */
export function RotationSettingsBlock({
  serverId,
  model: modelProp,
}: {
  serverId: string;
  model?: RotationModel;
}) {
  const { t } = useTranslation();
  const model = modelProp ?? rotationModelFor(serverId);
  const state = useRotation(model);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A login added, removed or turned off on this page changes which rows the block has.
  const { entries } = useProvidersSnapshot(serverId);
  const logins = (entries ?? []).map((entry) => `${entry.provider}:${entry.enabled}`).join(",");
  useEffect(() => model.refresh(), [model, logins]);

  const change = useCallback(
    async (input: RotationChange) => {
      setBusy(true);
      setError(await model.change(input));
      setBusy(false);
    },
    [model],
  );
  const setEnabled = useCallback((enabled: boolean) => void change({ enabled }), [change]);

  if (state.kind === "hidden") return null;
  const now = new Date();

  return (
    <SettingsSection title={t("rotation.title")} testID="rotation-settings">
      <SettingsCard>
        <SettingsRow
          label={t("rotation.enable")}
          hint={t("rotation.enableHint")}
          error={error ? t("rotation.changeFailed", { message: error }) : undefined}
          testID="rotation-enabled"
        >
          <Switch
            value={state.enabled}
            onValueChange={setEnabled}
            disabled={busy}
            accessibilityLabel={t("rotation.enable")}
            testID="rotation-enabled-switch"
          />
        </SettingsRow>
        <SettingsRowChildren>
          {state.accounts.map((account) => (
            <LoginRow
              key={account.provider}
              view={rotationRowView(account, now)}
              now={now}
              disabled={busy || !state.enabled}
              change={change}
            />
          ))}
        </SettingsRowChildren>
      </SettingsCard>
    </SettingsSection>
  );
}

function LoginRow({
  view,
  now,
  disabled,
  change,
}: {
  view: RotationRowView;
  now: Date;
  disabled: boolean;
  change: (input: RotationChange) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { provider } = view;
  const setIncluded = useCallback(
    (included: boolean) => void change({ account: { provider, excluded: !included } }),
    [change, provider],
  );
  return (
    <SettingsRow
      label={view.label}
      hint={view.facts.map((fact) => factText(fact, t, now)).join(" · ")}
      testID={`rotation-login-${provider}`}
    >
      <Switch
        value={view.included}
        onValueChange={setIncluded}
        disabled={disabled}
        accessibilityLabel={t("rotation.include", { account: view.label })}
        testID={`rotation-login-${provider}-switch`}
      />
    </SettingsRow>
  );
}
