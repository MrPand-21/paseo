import { createPortal } from "react-dom";
import { Pressable, Text } from "react-native";
import MessageSquarePlus from "lucide-react-native/icons/message-square-plus";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { getOverlayRoot, OVERLAY_Z } from "@/lib/overlay-root";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import type { SelectionRect } from "./use-selection-button";

const BUTTON_WIDTH = 132;
const BUTTON_HEIGHT = 32;
const GAP = 6;
const EDGE = 8;

const ThemedIcon = withUnistyles(MessageSquarePlus);
const iconMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function place(rect: SelectionRect): { left: number; top: number } {
  const below = rect.bottom + GAP;
  const top =
    below + BUTTON_HEIGHT > window.innerHeight - EDGE ? rect.top - GAP - BUTTON_HEIGHT : below;
  const left = Math.min(
    Math.max(rect.right - BUTTON_WIDTH / 2, EDGE),
    window.innerWidth - BUTTON_WIDTH - EDGE,
  );
  return { left, top: Math.max(top, EDGE) };
}

/**
 * The button that follows a selection. A press keeps the selection (the mouse-down is cancelled),
 * so the surface can still read it when the press lands.
 */
export function AddToChatButton({ rect, onPress }: { rect: SelectionRect; onPress: () => void }) {
  const { t } = useTranslation();
  const { left, top } = place(rect);
  return createPortal(
    <div
      data-add-to-chat=""
      style={{ position: "fixed", left, top, pointerEvents: "auto", zIndex: OVERLAY_Z.floating }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("quote.addToChat")}
        testID="add-to-chat-button"
        onPress={onPress}
        style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [
          styles.button,
          (hovered || pressed) && styles.active,
        ]}
      >
        <ThemedIcon size={ICON_SIZE.sm} uniProps={iconMapping} />
        <Text style={styles.label}>{t("quote.addToChat")}</Text>
      </Pressable>
    </div>,
    getOverlayRoot(),
  );
}

const styles = StyleSheet.create((theme) => ({
  button: {
    height: BUTTON_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.popover,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.borderAccent,
    ...theme.shadow.md,
  },
  active: { backgroundColor: theme.colors.surface2 },
  label: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
}));
