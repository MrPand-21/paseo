import { useMemo, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import MessageSquarePlus from "lucide-react-native/icons/message-square-plus";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { floatingChrome } from "@/components/ui/floating-control";
import { getOverlayRoot, OVERLAY_Z } from "@/lib/overlay-root";
import type { SelectionRect } from "./use-selection-button";

const BUTTON_WIDTH = 132;
const BUTTON_HEIGHT = 32;
const GAP = 6;
const EDGE = 8;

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

function keepSelection(event: MouseEvent) {
  event.preventDefault();
}

/**
 * The button that follows a selection. A press keeps the selection (the mouse-down is cancelled),
 * so the surface can still read it when the press lands.
 */
export function AddToChatButton({ rect, onPress }: { rect: SelectionRect; onPress: () => void }) {
  const { t } = useTranslation();
  const { left, top } = place(rect);
  const frameStyle = useMemo<CSSProperties>(
    () => ({ position: "fixed", left, top, pointerEvents: "auto", zIndex: OVERLAY_Z.floating }),
    [left, top],
  );
  return createPortal(
    <div data-add-to-chat="" style={frameStyle} onMouseDown={keepSelection}>
      <Button
        size="sm"
        leftIcon={MessageSquarePlus}
        onPress={onPress}
        style={styles.button}
        testID="add-to-chat-button"
      >
        {t("quote.addToChat")}
      </Button>
    </div>,
    getOverlayRoot(),
  );
}

const styles = StyleSheet.create((theme) => ({
  button: { ...floatingChrome(theme), ...theme.shadow.md },
}));
