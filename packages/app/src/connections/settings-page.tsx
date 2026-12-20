import { useCallback, useMemo, useState } from "react";
import { Image, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { PlaionConnection } from "@getpaseo/protocol/plaion/connections";
import { SettingsCard, SettingsDetailRow, SettingsRow } from "@/components/settings";
import { Alert as InlineAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { settingsStyles } from "@/styles/settings";
import { AllowedNumbers, ConnectionDetailSheet } from "./detail-sheet";
import { connectionsModelFor, useConnectionUpdate, useConnections } from "./host";
import { connectionRowView, type ConnectionsModel } from "./model";

/** Settings → Connections for one host. */
export function ConnectionsSettings({
  serverId,
  model: modelProp,
}: {
  serverId: string;
  model?: ConnectionsModel;
}) {
  const { t } = useTranslation();
  const model = modelProp ?? connectionsModelFor(serverId);
  const state = useConnections(model);

  if (state.host === "offline" || state.host === "unsupported") {
    return (
      <SettingsCard>
        <SettingsRow
          hint={t(state.host === "offline" ? "connections.unavailable" : "connections.unsupported")}
          testID="connections-unavailable"
        />
      </SettingsCard>
    );
  }
  if (state.connections.kind === "error") {
    return (
      <InlineAlert
        size="sm"
        variant="error"
        title={t("connections.loadFailed", { message: state.connections.message })}
      />
    );
  }
  if (state.connections.kind === "loading") {
    return (
      <View style={styles.loading} testID="connections-loading">
        <LoadingSpinner size="large" color={styles.spinnerColor.color} />
      </View>
    );
  }
  return (
    <SettingsCard testID="connections-list">
      {state.connections.value.map((connection) => (
        <ConnectionRow key={connection.id} connection={connection} model={model} />
      ))}
    </SettingsCard>
  );
}

function ConnectionRow({
  connection,
  model,
}: {
  connection: PlaionConnection;
  model: ConnectionsModel;
}) {
  const { t } = useTranslation();
  const view = connectionRowView(connection);
  const { id, status } = connection;
  const { run, busy, error } = useConnectionUpdate(id, model.update);
  const [detailOpen, setDetailOpen] = useState(false);
  const openDetail = useCallback(() => setDetailOpen(true), []);
  const closeDetail = useCallback(() => setDetailOpen(false), []);
  // A host from before the detail view reports no stats; its one setting stays on the row.
  const hasDetail = status === "linked" && connection.stats !== undefined;
  const qrSource = useMemo(() => ({ uri: connection.qr ?? "" }), [connection.qr]);
  const link = useCallback(() => run({ action: "link" }), [run]);
  const unlink = useCallback(() => run({ action: "unlink" }), [run]);

  return (
    <View>
      <SettingsRow
        label={connection.label}
        hint={view.hint}
        hintStatus={view.hintStatus}
        testID={`connection-${id}`}
      >
        <View style={styles.rowEnd}>
          <StatusBadge
            label={t(view.statusLabelKey)}
            variant={view.badge}
            testID={`connection-${id}-status`}
          />
          {status === "not_linked" || status === "error" ? (
            <Button
              variant="outline"
              onPress={link}
              loading={busy}
              disabled={busy}
              testID={`connection-${id}-link`}
            >
              {t("connections.actions.link")}
            </Button>
          ) : (
            <Button
              variant="outline"
              onPress={unlink}
              loading={busy}
              disabled={busy}
              testID={`connection-${id}-unlink`}
            >
              {t(
                status === "linking" ? "connections.actions.cancel" : "connections.actions.unlink",
              )}
            </Button>
          )}
        </View>
      </SettingsRow>
      {status === "linking" ? (
        <View style={styles.detail} testID={`connection-${id}-linking`}>
          {connection.qr ? (
            <Image
              source={qrSource}
              style={styles.qr}
              accessibilityLabel={t("connections.whatsapp.scanHint")}
              testID={`connection-${id}-qr`}
            />
          ) : (
            <LoadingSpinner size="small" color={styles.spinnerColor.color} />
          )}
          <Text style={styles.hint}>{t("connections.whatsapp.scanHint")}</Text>
        </View>
      ) : null}
      {hasDetail ? (
        <View style={settingsStyles.rowBorder}>
          <SettingsDetailRow
            label={t("connections.detail.open")}
            onPress={openDetail}
            testID={`connection-${id}-open-detail`}
          />
        </View>
      ) : null}
      {status === "linked" && !hasDetail ? (
        <AllowedNumbers connection={connection} run={run} busy={busy} />
      ) : null}
      <ConnectionDetailSheet
        connection={connection}
        model={model}
        visible={detailOpen && hasDetail}
        onClose={closeDetail}
      />
      {error ? (
        <View style={styles.detail}>
          <InlineAlert
            size="sm"
            variant="error"
            title={t("connections.actionFailed", { message: error })}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  loading: {
    paddingVertical: theme.spacing[8],
    alignItems: "center",
  },
  spinnerColor: {
    color: theme.colors.foregroundMuted,
  },
  rowEnd: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  detail: {
    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[4],
    gap: theme.spacing[3],
  },
  qr: {
    width: 220,
    height: 220,
    borderRadius: theme.borderRadius.md,
    backgroundColor: "#ffffff",
  },
  hint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
