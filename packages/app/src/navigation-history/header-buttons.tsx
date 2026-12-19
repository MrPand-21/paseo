import { useCallback, useMemo, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import ArrowRight from "lucide-react-native/icons/arrow-right";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  iconButtonChromeGlyphSize,
  mutedIconColorMapping,
  useIconButtonChromeStyle,
} from "@/components/ui/icon-button-chrome";
import { Shortcut } from "@/components/ui/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useShortcutKeys } from "@/keyboard";
import type { WorkspaceRef } from "@/workspace/ref";
import type { NavigationDirection } from "./history";
import { stepNavigationHistory } from "./store";
import { useNavigationAvailability } from "./use-navigation-history";

const ThemedArrowLeft = withUnistyles(ArrowLeft);
const ThemedArrowRight = withUnistyles(ArrowRight);

interface NavigationHeaderButtonProps {
  workspace: WorkspaceRef;
  direction: NavigationDirection;
  label: string;
  disabled: boolean;
  children: ReactNode;
}

function NavigationHeaderButton({
  workspace,
  direction,
  label,
  disabled,
  children,
}: NavigationHeaderButtonProps): ReactElement {
  const shortcutKeys = useShortcutKeys(`paseo/navigation.${direction}`);
  const chromeStyle = useIconButtonChromeStyle({ size: "large", disabled });
  const testID = `workspace-navigation-${direction}`;
  const accessibilityState = useMemo(() => ({ disabled }), [disabled]);
  const step = useCallback(() => {
    stepNavigationHistory(direction, workspace);
  }, [direction, workspace]);

  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        testID={testID}
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={accessibilityState}
        disabled={disabled}
        onPress={step}
        style={chromeStyle}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent testID={`${testID}-tooltip`} side="bottom" align="center" offset={8}>
        <View style={styles.tooltipRow}>
          <Text style={styles.tooltipText}>{label}</Text>
          {shortcutKeys ? <Shortcut chord={shortcutKeys} /> : null}
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

/** Go back and Go forward for the workspace header, each disabled at its end of the history. */
export function NavigationHeaderButtons({ workspace }: { workspace: WorkspaceRef }): ReactElement {
  const { t } = useTranslation();
  const { canGoBack, canGoForward } = useNavigationAvailability();
  const glyphSize = iconButtonChromeGlyphSize("large");

  return (
    <View style={styles.buttons}>
      <NavigationHeaderButton
        workspace={workspace}
        direction="back"
        label={t("settings.shortcuts.help.goBack")}
        disabled={!canGoBack}
      >
        <ThemedArrowLeft size={glyphSize} uniProps={mutedIconColorMapping} />
      </NavigationHeaderButton>
      <NavigationHeaderButton
        workspace={workspace}
        direction="forward"
        label={t("settings.shortcuts.help.goForward")}
        disabled={!canGoForward}
      >
        <ThemedArrowRight size={glyphSize} uniProps={mutedIconColorMapping} />
      </NavigationHeaderButton>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  buttons: {
    flexDirection: "row",
    alignItems: "center",
  },
  tooltipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
}));
