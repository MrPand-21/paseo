import ArrowDownLeft from "lucide-react-native/icons/arrow-down-left";
import ArrowUpRight from "lucide-react-native/icons/arrow-up-right";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type {
  PlaionConnection,
  PlaionConnectionActivityEvent,
  PlaionConnectionStats,
} from "@getpaseo/protocol/plaion/connections";
import { AppearanceText as Text } from "@/appearance/text";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSelect } from "@/components/settings";
import { Alert as InlineAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { formatMessageTimestamp } from "@/utils/time";
import { useConnectionUpdate, type RunConnectionUpdate } from "./host";
import {
  OWN_CHAT,
  activityKeys,
  activityRowView,
  activitySignature,
  countRows,
  formatAllowedNumbers,
  parseAllowedNumbers,
  sendTargets,
  updatesChoices,
  type ActivityLoad,
  type ConnectionsModel,
} from "./model";

const ThemedArrowDownLeft = withUnistyles(ArrowDownLeft);
const ThemedArrowUpRight = withUnistyles(ArrowUpRight);
const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const DIRECTION_ICON = {
  in: <ThemedArrowDownLeft size={ICON_SIZE.sm} uniProps={mutedColorMapping} />,
  out: <ThemedArrowUpRight size={ICON_SIZE.sm} uniProps={mutedColorMapping} />,
};

function useNumberFormat(): (value: number) => string {
  const { i18n } = useTranslation();
  return useMemo(() => {
    const format = new Intl.NumberFormat(i18n.resolvedLanguage);
    return (value: number) => format.format(value);
  }, [i18n.resolvedLanguage]);
}

function formatWhen(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : formatMessageTimestamp(date);
}

/** What a linked connection is doing, what went through it, a way to write to it, its settings. */
export function ConnectionDetailSheet({
  connection,
  model,
  visible,
  onClose,
}: {
  connection: PlaionConnection;
  model: ConnectionsModel;
  visible: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { id, stats } = connection;
  const { run, busy, error } = useConnectionUpdate(id, model.update);
  const header = useMemo<SheetHeader>(() => ({ title: connection.label }), [connection.label]);

  useEffect(() => (visible ? model.watch() : undefined), [model, visible]);

  const [activity, setActivity] = useState<ActivityLoad | null>(null);
  const signature = activitySignature(stats);
  useEffect(() => {
    if (!visible) return undefined;
    let current = true;
    void model.loadActivity(id).then((load) => {
      if (current) setActivity(load);
      return undefined;
    });
    return () => {
      current = false;
    };
  }, [id, model, signature, visible]);

  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={onClose}
      desktopMaxWidth={560}
      testID={`connection-${id}-detail`}
    >
      {stats ? <StatusSection connection={connection} stats={stats} /> : null}
      <SendSection connection={connection} send={model.send} />
      <SettingsSection title={t("connections.detail.sections.settings")}>
        <SettingsCard>
          <AllowedNumbers connection={connection} run={run} busy={busy} />
          <UpdatesInterval connection={connection} run={run} busy={busy} />
        </SettingsCard>
        {error ? (
          <InlineAlert
            size="sm"
            variant="error"
            title={t("connections.actionFailed", { message: error })}
          />
        ) : null}
      </SettingsSection>
      <PickedSection connection={connection} />
      <ActivitySection connectionId={id} activity={activity} />
    </AdaptiveModalSheet>
  );
}

function StatusSection({
  connection,
  stats,
}: {
  connection: PlaionConnection;
  stats: PlaionConnectionStats;
}) {
  const { t } = useTranslation();
  const formatNumber = useNumberFormat();
  const { id } = connection;
  const never = t("connections.detail.never");
  return (
    <SettingsSection title={t("connections.detail.sections.status")}>
      <View style={styles.cards}>
        <SettingsCard testID={`connection-${id}-status-card`}>
          <SettingsRow label={t("connections.detail.connection")}>
            <StatusBadge
              label={t(
                stats.online ? "connections.detail.connected" : "connections.detail.reconnecting",
              )}
              variant={stats.online ? "success" : "warning"}
              testID={`connection-${id}-online`}
            />
          </SettingsRow>
          <ValueRow
            label={t("connections.detail.number")}
            value={stats.number ? `+${stats.number}` : (connection.detail ?? "")}
            testID={`connection-${id}-number`}
          />
          <ValueRow
            label={t("connections.detail.linkedSince")}
            value={formatWhen(stats.linkedSince) ?? never}
          />
          <ValueRow
            label={t("connections.detail.lastIn")}
            value={formatWhen(stats.lastInAt) ?? never}
          />
          <ValueRow
            label={t("connections.detail.lastOut")}
            value={formatWhen(stats.lastOutAt) ?? never}
          />
        </SettingsCard>
        <View style={styles.counts} testID={`connection-${id}-counts`}>
          <View style={styles.countRow}>
            <View style={styles.countLabel} />
            <Text style={styles.countHead}>{t("connections.counts.today")}</Text>
            <Text style={styles.countHead}>{t("connections.counts.total")}</Text>
          </View>
          {countRows(stats).map((row) => (
            <View key={row.key} style={styles.countRow}>
              <Text style={styles.countLabel} numberOfLines={2}>
                {t(row.labelKey)}
              </Text>
              <Text style={styles.countValue} testID={`connection-${id}-${row.key}-today`}>
                {formatNumber(row.today)}
              </Text>
              <Text style={styles.countValue} testID={`connection-${id}-${row.key}-total`}>
                {formatNumber(row.total)}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </SettingsSection>
  );
}

function ValueRow({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <SettingsRow label={label}>
      <Text style={styles.value} numberOfLines={1} testID={testID}>
        {value}
      </Text>
    </SettingsRow>
  );
}

type SendResult = { kind: "sent" } | { kind: "failed"; message: string };

function SendSection({
  connection,
  send,
}: {
  connection: PlaionConnection;
  send: ConnectionsModel["send"];
}) {
  const { t } = useTranslation();
  const { id } = connection;
  const input = useRef<EditingTextInputHandle>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(OWN_CHAT);
  const [busy, setBusy] = useState<"text" | "test" | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);

  const targets = sendTargets(connection);
  // A number taken off the list while it was picked falls back to the owner's own chat.
  const target = targets.includes(picked) ? picked : OWN_CHAT;
  const options = useMemo(
    () =>
      targets.map((value) => ({
        value,
        label: value === OWN_CHAT ? t("connections.send.ownChat") : `+${value}`,
      })),
    [t, targets],
  );

  const deliver = useCallback(
    async (which: "text" | "test", body: string) => {
      setBusy(which);
      setResult(null);
      const error = await send({
        connectionId: id,
        text: body,
        ...(target === OWN_CHAT ? {} : { to: target }),
      });
      setBusy(null);
      setResult(error ? { kind: "failed", message: error } : { kind: "sent" });
      if (!error && which === "text") {
        input.current?.reset();
        setText("");
      }
    },
    [id, send, target],
  );
  const sendText = useCallback(() => deliver("text", text), [deliver, text]);
  const sendTest = useCallback(() => deliver("test", t("connections.send.testText")), [deliver, t]);

  return (
    <SettingsSection title={t("connections.detail.sections.send")}>
      <SettingsCard>
        {targets.length > 1 ? (
          <SettingsSelect
            label={t("connections.send.to")}
            value={target}
            options={options}
            onValueChange={setPicked}
          />
        ) : null}
        <View style={styles.block}>
          <FormTextInput
            ref={input}
            onChangeText={setText}
            placeholder={t("connections.send.placeholder")}
            accessibilityLabel={t("connections.detail.sections.send")}
            multiline
            numberOfLines={3}
            testID={`connection-${id}-send-text`}
          />
          <View style={styles.actions}>
            {result?.kind === "sent" ? (
              <Text style={styles.sent} testID={`connection-${id}-send-result`}>
                {t("connections.send.sent")}
              </Text>
            ) : null}
            <Button
              variant="ghost"
              onPress={sendTest}
              loading={busy === "test"}
              disabled={busy !== null}
              testID={`connection-${id}-send-test`}
            >
              {t("connections.send.sendTest")}
            </Button>
            <Button
              variant="secondary"
              onPress={sendText}
              loading={busy === "text"}
              disabled={busy !== null || text.trim() === ""}
              testID={`connection-${id}-send`}
            >
              {t("connections.send.send")}
            </Button>
          </View>
          {result?.kind === "failed" ? (
            <InlineAlert
              size="sm"
              variant="error"
              title={t("connections.send.failed", { message: result.message })}
              testID={`connection-${id}-send-error`}
            />
          ) : null}
        </View>
      </SettingsCard>
    </SettingsSection>
  );
}

interface SettingProps {
  connection: PlaionConnection;
  run: RunConnectionUpdate;
  busy: boolean;
}

export function AllowedNumbers({ connection, run, busy }: SettingProps) {
  const { t } = useTranslation();
  const saved = formatAllowedNumbers(connection.allowed);
  const input = useRef<EditingTextInputHandle>(null);
  const [text, setText] = useState(saved);
  // The host keeps numbers as digits and drops what is not one; the field shows what it kept.
  useEffect(() => {
    input.current?.replaceText(saved);
    setText(saved);
  }, [saved]);
  const save = useCallback(
    () => run({ action: "set_allowed", allowed: parseAllowedNumbers(text) }),
    [run, text],
  );
  return (
    <View style={styles.block}>
      <Field
        label={t("connections.whatsapp.allowedLabel")}
        hint={t("connections.whatsapp.allowedHint")}
      >
        <FormTextInput
          ref={input}
          initialValue={saved}
          onChangeText={setText}
          placeholder={t("connections.whatsapp.allowedPlaceholder")}
          accessibilityLabel={t("connections.whatsapp.allowedLabel")}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="phone-pad"
          testID={`connection-${connection.id}-allowed`}
        />
      </Field>
      <View style={styles.actions}>
        <Button
          variant="outline"
          onPress={save}
          loading={busy}
          disabled={busy || text.trim() === saved}
          testID={`connection-${connection.id}-allowed-save`}
        >
          {t("connections.actions.save")}
        </Button>
      </View>
    </View>
  );
}

function UpdatesInterval({ connection, run, busy }: SettingProps) {
  const { t } = useTranslation();
  const formatNumber = useNumberFormat();
  const minutes = connection.updatesMinutes;
  const options = useMemo(
    () =>
      updatesChoices(minutes).map((choice) => ({
        value: String(choice),
        label:
          choice === 0
            ? t("connections.updates.off")
            : t("connections.updates.every", { value: formatNumber(choice) }),
      })),
    [formatNumber, minutes, t],
  );
  const change = useCallback(
    (value: string) => run({ action: "set_updates", updatesMinutes: Number(value) }),
    [run],
  );
  if (minutes === undefined) return null;
  return (
    <SettingsSelect
      label={t("connections.updates.label")}
      hint={t("connections.updates.hint")}
      value={String(minutes)}
      options={options}
      onValueChange={change}
      disabled={busy}
      testID={`connection-${connection.id}-updates`}
    />
  );
}

function PickedSection({ connection }: { connection: PlaionConnection }) {
  const { t } = useTranslation();
  const picked = connection.picked ?? [];
  if (picked.length === 0) return null;
  return (
    <SettingsSection title={t("connections.detail.sections.picked")}>
      <SettingsCard testID={`connection-${connection.id}-picked`}>
        {picked.map((one) => (
          <ValueRow
            key={one.number ?? OWN_CHAT}
            label={one.number ? `+${one.number}` : t("connections.send.ownChat")}
            value={one.agentTitle ?? t("connections.picked.none")}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

function ActivitySection({
  connectionId,
  activity,
}: {
  connectionId: string;
  activity: ActivityLoad | null;
}) {
  const { t } = useTranslation();
  return (
    <SettingsSection title={t("connections.detail.sections.activity")}>
      <ActivityList connectionId={connectionId} activity={activity} />
    </SettingsSection>
  );
}

function ActivityList({
  connectionId,
  activity,
}: {
  connectionId: string;
  activity: ActivityLoad | null;
}) {
  const { t } = useTranslation();
  const events = activity?.kind === "ready" ? activity.value : null;
  const keys = useMemo(() => (events ? activityKeys(events) : []), [events]);
  if (activity === null) {
    return (
      <View style={styles.loading}>
        <LoadingSpinner size="small" color={styles.spinnerColor.color} />
      </View>
    );
  }
  if (activity.kind === "error") {
    return (
      <InlineAlert
        size="sm"
        variant="error"
        title={t("connections.activity.loadFailed", { message: activity.message })}
      />
    );
  }
  if (activity.value.length === 0) {
    return (
      <SettingsCard>
        <SettingsRow
          hint={t("connections.activity.empty")}
          testID={`connection-${connectionId}-activity-empty`}
        />
      </SettingsCard>
    );
  }
  return (
    <SettingsCard testID={`connection-${connectionId}-activity`}>
      {activity.value.map((event, index) => (
        <ActivityRow key={keys[index]} event={event} />
      ))}
    </SettingsCard>
  );
}

function ActivityRow({ event }: { event: PlaionConnectionActivityEvent }) {
  const { t } = useTranslation();
  const formatNumber = useNumberFormat();
  const view = activityRowView(event);
  return (
    <View style={styles.activityRow} testID={`connection-activity-${event.kind}`}>
      <View style={styles.activityIcon}>{DIRECTION_ICON[view.direction]}</View>
      <View style={styles.activityText}>
        <Text style={styles.activityLabel} numberOfLines={1}>
          {t(view.labelKey)}
          {view.count ? (
            <Text style={styles.activityCount}> ×{formatNumber(view.count)}</Text>
          ) : null}
        </Text>
        {view.detail ? (
          <Text style={styles.activityDetail} numberOfLines={2}>
            {view.detail}
          </Text>
        ) : null}
      </View>
      <Text style={styles.activityTime} numberOfLines={1}>
        {formatWhen(event.at) ?? ""}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  cards: {
    gap: theme.spacing[3],
  },
  value: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontVariant: ["tabular-nums"],
  },
  counts: {
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[3],
  },
  countRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: theme.spacing[3],
  },
  countLabel: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  countHead: {
    width: 72,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  countValue: {
    width: 72,
    textAlign: "right",
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontVariant: ["tabular-nums"],
  },
  block: {
    padding: theme.spacing[4],
    gap: theme.spacing[3],
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
  },
  sent: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    marginRight: theme.spacing[1],
  },
  loading: {
    paddingVertical: theme.spacing[6],
    alignItems: "center",
  },
  spinnerColor: {
    color: theme.colors.foregroundMuted,
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
  },
  activityIcon: {
    // Optical: centres the arrow on the label's first line.
    paddingTop: 3,
  },
  activityText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  activityLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  activityCount: {
    color: theme.colors.foregroundMuted,
  },
  activityDetail: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  activityTime: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
}));
