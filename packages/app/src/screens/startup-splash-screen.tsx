import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import MaskedView from "@react-native-masked-view/masked-view";
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from "react-native-svg";
import * as Clipboard from "expo-clipboard";
import { useTranslation } from "react-i18next";
import { openBugReport } from "@/utils/bug-report";
import { openExternalUrl } from "@/utils/open-external-url";
import BookOpen from "lucide-react-native/icons/book-open";
import Copy from "lucide-react-native/icons/copy";
import RotateCw from "lucide-react-native/icons/rotate-cw";
import TriangleAlert from "lucide-react-native/icons/triangle-alert";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { PaseoLogo } from "@/components/icons/paseo-logo";
import { Button } from "@/components/ui/button";
import { getDesktopDaemonLogs, type DesktopDaemonLogs } from "@/desktop/daemon/desktop-daemon";
import { TitlebarDragSurface } from "@/components/desktop/titlebar-drag-surface";
import { isNative, isWeb } from "@/constants/platform";
import { useNativeSplashHold } from "@/native-splash";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";

interface StartupSplashScreenProps {
  bootstrapState?: {
    splashError: string | null;
    retry: () => void;
  };
}

const DOCS_URL = "https://paseo.sh/docs";

// On native this screen sits under the launch splash and takes over when it fades, so its logo
// matches the launch logo: 135dp wide, which the glyph reaches at this SVG size.
const LOGO_SIZE = isNative ? 182 : 96;
const SHIMMER_PEAK_WIDTH = 120;
const SHIMMER_DURATION_MS = 1800;

function openDocs(): void {
  void openExternalUrl(DOCS_URL);
}

const WEB_SPLASH_SHIMMER_KEYFRAME_ID = "paseo-splash-shimmer-keyframes";
const WEB_SPLASH_SHIMMER_ANIMATION_NAME = "paseo-splash-shimmer";

const WEB_SPLASH_SHIMMER_KEYFRAME_CSS = `
  @keyframes ${WEB_SPLASH_SHIMMER_ANIMATION_NAME} {
    0% {
      background-position: -${LOGO_SIZE + SHIMMER_PEAK_WIDTH}px 0;
    }
    100% {
      background-position: ${LOGO_SIZE + SHIMMER_PEAK_WIDTH}px 0;
    }
  }
`;

let webSplashShimmerRegistered = false;

function ensureWebSplashShimmerKeyframes() {
  if (isNative) {
    return;
  }
  if (webSplashShimmerRegistered) {
    return;
  }
  const existing = document.getElementById(WEB_SPLASH_SHIMMER_KEYFRAME_ID);
  if (existing) {
    webSplashShimmerRegistered = true;
    return;
  }
  const styleElement = document.createElement("style");
  styleElement.id = WEB_SPLASH_SHIMMER_KEYFRAME_ID;
  styleElement.textContent = WEB_SPLASH_SHIMMER_KEYFRAME_CSS;
  document.head.appendChild(styleElement);
  webSplashShimmerRegistered = true;
}

function LogoShimmer() {
  const { theme } = useUnistyles();

  if (isWeb) {
    return <WebLogoShimmer color={theme.colors.foreground} />;
  }

  return <NativeLogoShimmer color={theme.colors.foreground} />;
}

function WebLogoShimmer({ color }: { color: string }) {
  useEffect(() => {
    ensureWebSplashShimmerKeyframes();
  }, []);

  const shimmerStyle = useMemo(
    () => ({
      width: LOGO_SIZE,
      height: LOGO_SIZE,
      WebkitMaskImage: `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${LOGO_SIZE}' height='${LOGO_SIZE}' viewBox='0 0 700 700'><path fill='black' fill-rule='evenodd' d='M613.32 350C613.32 353.82 613.08 357.67 612.63 361.47C612.19 365.27 611.54 369.07 610.67 372.81C609.8 376.54 608.7 380.26 607.42 383.89C606.13 387.52 604.65 391.12 602.94 394.6C601.22 398.08 599.27 401.5 597.13 404.79C594.99 408.08 592.64 411.28 590.1 414.33C587.56 417.39 584.83 420.34 581.91 423.12C578.99 425.9 575.86 428.55 572.56 431.01C569.27 433.46 565.78 435.77 562.14 437.87C558.49 439.97 554.59 441.85 550.69 443.58C546.79 445.31 542.48 446.7 538.74 448.25C534.99 449.8 531.46 451.3 528.19 452.88C524.92 454.46 521.96 456.08 519.09 457.73C516.23 459.37 513.56 461.02 511.01 462.74C508.45 464.45 506.09 466.21 503.79 468.01C501.49 469.81 499.32 471.64 497.22 473.53C495.11 475.42 493.11 477.35 491.16 479.35C489.22 481.36 487.37 483.41 485.56 485.56C483.75 487.7 482 489.89 480.31 492.21C478.62 494.52 476.98 496.91 475.39 499.44C473.8 501.97 472.27 504.59 470.77 507.4C469.28 510.2 467.82 513.11 466.42 516.26C465.01 519.42 463.67 522.74 462.34 526.35C461.02 529.96 459.9 534.04 458.5 537.92C457.09 541.8 455.63 545.84 453.92 549.63C452.21 553.41 450.31 557.13 448.23 560.65C446.15 564.17 443.87 567.55 441.44 570.76C439.01 573.96 436.4 576.99 433.66 579.86C430.93 582.74 428.04 585.47 425.05 588.01C422.05 590.55 418.91 592.93 415.68 595.11C412.44 597.28 409.08 599.26 405.66 601.04C402.23 602.83 398.69 604.44 395.11 605.83C391.53 607.22 387.85 608.38 384.15 609.38C380.45 610.38 376.68 611.2 372.91 611.82C369.13 612.44 365.3 612.86 361.49 613.1C357.67 613.34 353.82 613.4 350 613.26C346.18 613.11 342.34 612.78 338.55 612.24C334.76 611.71 330.97 610.97 327.25 610.05C323.52 609.13 319.82 608.03 316.2 606.74C312.58 605.44 309 603.96 305.52 602.26C302.04 600.56 298.63 598.64 295.34 596.55C292.05 594.45 288.85 592.14 285.78 589.67C282.72 587.19 279.75 584.52 276.94 581.7C274.14 578.88 271.44 575.9 268.93 572.74C266.42 569.58 264.05 566.23 261.87 562.75C259.7 559.28 257.68 555.63 255.86 551.88C254.04 548.13 252.51 544.03 250.97 540.23C249.43 536.43 248.09 532.55 246.61 529.07C245.14 525.59 243.64 522.41 242.11 519.35C240.59 516.29 239.05 513.45 237.46 510.72C235.88 507.99 234.26 505.45 232.61 502.98C230.96 500.51 229.29 498.18 227.56 495.91C225.84 493.64 224.09 491.48 222.29 489.37C220.48 487.27 218.64 485.25 216.73 483.27C214.83 481.28 212.9 479.36 210.87 477.49C208.85 475.61 206.75 473.81 204.57 472.03C202.39 470.25 200.15 468.51 197.78 466.8C195.4 465.1 192.96 463.43 190.32 461.81C187.68 460.19 184.91 458.62 181.94 457.07C178.97 455.51 175.88 453.98 172.48 452.49C169.08 451 165.4 449.59 161.53 448.11C157.66 446.63 153.23 445.3 149.26 443.61C145.29 441.91 141.37 440.02 137.71 437.93C134.05 435.84 130.6 433.51 127.31 431.05C124.01 428.59 120.87 425.95 117.94 423.17C115.01 420.39 112.25 417.44 109.7 414.39C107.15 411.33 104.79 408.13 102.64 404.84C100.49 401.55 98.53 398.13 96.8 394.65C95.07 391.16 93.57 387.57 92.28 383.93C90.98 380.29 89.9 376.57 89.03 372.83C88.16 369.09 87.5 365.29 87.05 361.48C86.61 357.68 86.36 353.83 86.36 350C86.36 346.17 86.62 342.33 87.07 338.52C87.52 334.72 88.18 330.91 89.04 327.17C89.91 323.43 90.98 319.71 92.26 316.07C93.53 312.43 94.99 308.83 96.69 305.33C98.39 301.84 100.34 298.42 102.46 295.12C104.58 291.82 106.9 288.6 109.42 285.54C111.94 282.47 114.68 279.51 117.58 276.72C120.48 273.92 123.56 271.25 126.82 268.77C130.08 266.29 133.53 263.95 137.13 261.82C140.72 259.7 144.58 257.78 148.41 256C152.23 254.21 156.36 252.72 160.07 251.13C163.78 249.54 167.34 248.03 170.66 246.46C173.99 244.89 177.07 243.32 180.03 241.71C182.98 240.11 185.74 238.49 188.39 236.84C191.04 235.19 193.52 233.5 195.94 231.79C198.36 230.07 200.66 228.34 202.89 226.56C205.13 224.78 207.27 222.98 209.34 221.11C211.42 219.24 213.39 217.32 215.34 215.34C217.29 213.37 219.19 211.36 221.04 209.26C222.89 207.16 224.68 205.01 226.44 202.75C228.2 200.49 229.92 198.16 231.62 195.72C233.32 193.28 234.98 190.76 236.63 188.1C238.29 185.44 239.93 182.71 241.54 179.75C243.15 176.79 244.73 173.72 246.28 170.35C247.83 166.98 249.28 163.3 250.85 159.54C252.42 155.78 253.92 151.62 255.7 147.77C257.48 143.92 259.41 140.06 261.55 136.46C263.68 132.85 266.03 129.39 268.52 126.14C271.01 122.88 273.7 119.81 276.52 116.94C279.33 114.07 282.32 111.4 285.4 108.92C288.49 106.44 291.72 104.16 295.04 102.08C298.35 99.99 301.79 98.09 305.29 96.42C308.79 94.74 312.39 93.28 316.04 92.03C319.68 90.77 323.41 89.73 327.16 88.89C330.9 88.06 334.71 87.44 338.52 87.02C342.33 86.59 346.17 86.35 350 86.35C353.83 86.35 357.67 86.6 361.48 87.03C365.29 87.46 369.1 88.08 372.84 88.93C376.59 89.78 380.31 90.85 383.95 92.11C387.59 93.38 391.2 94.86 394.69 96.54C398.19 98.23 401.62 100.14 404.93 102.23C408.24 104.33 411.46 106.63 414.54 109.12C417.62 111.61 420.6 114.31 423.41 117.19C426.21 120.07 428.9 123.14 431.39 126.39C433.88 129.65 436.21 133.11 438.34 136.72C440.48 140.33 442.4 144.18 444.17 148.04C445.94 151.9 447.4 156.13 448.97 159.89C450.53 163.65 452.02 167.25 453.58 170.6C455.14 173.95 456.71 177.02 458.32 179.97C459.92 182.93 461.55 185.67 463.21 188.32C464.86 190.98 466.53 193.49 468.23 195.91C469.94 198.34 471.67 200.65 473.43 202.9C475.2 205.14 477 207.29 478.85 209.39C480.7 211.48 482.59 213.49 484.54 215.46C486.48 217.44 488.46 219.35 490.54 221.22C492.61 223.09 494.74 224.9 496.97 226.67C499.2 228.45 501.5 230.18 503.92 231.9C506.33 233.61 508.8 235.3 511.46 236.95C514.11 238.6 516.9 240.19 519.86 241.78C522.83 243.38 525.92 244.95 529.24 246.51C532.57 248.08 536.11 249.6 539.82 251.18C543.54 252.77 547.71 254.24 551.54 256.02C555.36 257.8 559.17 259.74 562.74 261.88C566.32 264.02 569.73 266.36 572.96 268.85C576.2 271.33 579.28 274 582.17 276.8C585.06 279.59 587.8 282.54 590.31 285.61C592.82 288.67 595.12 291.89 597.23 295.19C599.35 298.49 601.3 301.9 603 305.39C604.69 308.88 606.15 312.47 607.42 316.11C608.7 319.74 609.77 323.46 610.63 327.2C611.5 330.94 612.17 334.73 612.62 338.53C613.06 342.33 613.32 346.18 613.32 350ZM490.5 350C490.5 427.6 427.6 490.5 350 490.5C272.4 490.5 209.5 427.6 209.5 350C209.5 272.4 272.4 209.5 350 209.5C427.6 209.5 490.5 272.4 490.5 350Z'/></svg>`)}")`,
      WebkitMaskSize: "contain",
      WebkitMaskRepeat: "no-repeat",
      WebkitMaskPosition: "center",
      background: `linear-gradient(90deg, ${color} 0%, ${color}88 40%, ${color}FF 50%, ${color}88 60%, ${color} 100%)`,
      backgroundSize: `${LOGO_SIZE + SHIMMER_PEAK_WIDTH * 2}px ${LOGO_SIZE}px`,
      animationName: WEB_SPLASH_SHIMMER_ANIMATION_NAME,
      animationDuration: `${SHIMMER_DURATION_MS}ms`,
      animationTimingFunction: "linear",
      animationIterationCount: "infinite",
    }),
    [color],
  );

  return <View style={shimmerStyle as never} />;
}

function NativeLogoShimmer({ color }: { color: string }) {
  const shimmerTranslateX = useSharedValue(-SHIMMER_PEAK_WIDTH);

  useEffect(() => {
    shimmerTranslateX.value = -SHIMMER_PEAK_WIDTH;
    shimmerTranslateX.value = withRepeat(
      withTiming(LOGO_SIZE + SHIMMER_PEAK_WIDTH, {
        duration: SHIMMER_DURATION_MS,
        easing: Easing.linear,
      }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(shimmerTranslateX);
    };
  }, [shimmerTranslateX]);

  const peakStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shimmerTranslateX.value }],
  }));

  const trackStyle = useMemo(
    () => [styles.nativeShimmerTrack, { width: LOGO_SIZE, height: LOGO_SIZE }],
    [],
  );

  const peakCombinedStyle = useMemo(
    () => [styles.nativeShimmerPeak, peakStyle, { width: SHIMMER_PEAK_WIDTH, height: LOGO_SIZE }],
    [peakStyle],
  );

  const maskElement = useMemo(
    () => (
      <View style={styles.shimmerMask}>
        <PaseoLogo size={LOGO_SIZE} color="#000000" />
      </View>
    ),
    [],
  );

  return (
    <MaskedView style={trackStyle} maskElement={maskElement}>
      <View style={trackStyle}>
        <View style={styles.nativeShimmerBase}>
          <PaseoLogo size={LOGO_SIZE} color={color} />
        </View>
        <Animated.View style={peakCombinedStyle}>
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <SvgLinearGradient id="splashShimmer" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                <Stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0.4" />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
              </SvgLinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#splashShimmer)" />
          </Svg>
        </Animated.View>
      </View>
    </MaskedView>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    position: "relative",
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface0,
    paddingHorizontal: theme.spacing[8],
    paddingVertical: theme.spacing[8],
  },
  errorScreen: {
    position: "relative",
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  errorScrollView: {
    flex: 1,
    ...(isWeb
      ? {
          overflowX: "auto",
          overflowY: "auto",
          WebkitAppRegion: "no-drag",
        }
      : null),
  },
  errorScrollContent: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "flex-start",
    paddingHorizontal: theme.spacing[8],
    paddingVertical: theme.spacing[8],
    paddingTop: theme.spacing[16],
  },
  errorContent: {
    alignItems: "stretch",
    maxWidth: 720,
    width: "100%",
    gap: theme.spacing[6],
  },
  errorHeader: {
    alignItems: "flex-start",
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
    textAlign: "left",
  },
  errorDescription: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    lineHeight: 22,
  },
  errorMessage: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.code,
    lineHeight: 20,
    fontFamily: theme.fontFamily.mono,
  },
  logsMeta: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  logsContainer: {
    height: 200,
    borderRadius: theme.borderRadius.xl,
    backgroundColor: theme.colors.surface1,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  logsScroll: {
    flexGrow: 0,
  },
  logsContent: {
    padding: theme.spacing[4],
  },
  logsText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    color: theme.colors.foreground,
    lineHeight: 18,
    ...(isWeb
      ? {
          whiteSpace: "pre",
          overflowWrap: "normal",
        }
      : null),
  },
  actionRow: {
    flexDirection: "row",
    gap: theme.spacing[3],
    flexWrap: "wrap",
  },
  logo: {
    // Optical: the glyph sits right of the SVG's centre. The launch splash centres the glyph.
    transform: [{ translateX: isNative ? -4 : 0 }],
  },
  shimmerMask: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  nativeShimmerTrack: {
    overflow: "hidden",
  },
  nativeShimmerBase: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  nativeShimmerPeak: {
    position: "absolute",
    top: 0,
    bottom: 0,
  },
}));

export function StartupSplashScreen({ bootstrapState }: StartupSplashScreenProps) {
  const { t } = useTranslation();
  const { theme } = useUnistyles();
  const [daemonLogs, setDaemonLogs] = useState<DesktopDaemonLogs | null>(null);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  const isError = bootstrapState !== undefined && bootstrapState.splashError !== null;
  useNativeSplashHold(!isError);

  useEffect(() => {
    if (!isError) {
      setDaemonLogs(null);
      setLogsError(null);
      setIsLoadingLogs(false);
      return;
    }

    let isCancelled = false;
    setIsLoadingLogs(true);
    setLogsError(null);

    void getDesktopDaemonLogs()
      .then((logs) => {
        if (isCancelled) {
          return;
        }
        setDaemonLogs(logs);
        return;
      })
      .catch((error) => {
        if (isCancelled) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        setDaemonLogs(null);
        setLogsError(t("startup.logs.loadFailed", { message }));
      })
      .finally(() => {
        if (!isCancelled) {
          setIsLoadingLogs(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [isError, t]);

  const logsText = useMemo(() => {
    if (isLoadingLogs) {
      return t("startup.logs.loading");
    }
    if (daemonLogs?.contents) {
      return daemonLogs.contents;
    }
    if (logsError) {
      return logsError;
    }
    return t("startup.logs.unavailable");
  }, [daemonLogs?.contents, isLoadingLogs, logsError, t]);

  const handleCopyLogs = useCallback(() => {
    const payload = daemonLogs?.logPath
      ? `${daemonLogs.logPath}\n\n${daemonLogs.contents}`
      : logsText;
    void Clipboard.setStringAsync(payload);
  }, [daemonLogs?.logPath, daemonLogs?.contents, logsText]);

  const copyIcon = useMemo(
    () => <Copy size={16} color={theme.colors.foreground} />,
    [theme.colors.foreground],
  );
  const warningIcon = useMemo(
    () => <TriangleAlert size={16} color={theme.colors.foreground} />,
    [theme.colors.foreground],
  );
  const bookIcon = useMemo(
    () => <BookOpen size={16} color={theme.colors.foreground} />,
    [theme.colors.foreground],
  );
  const retryIcon = useMemo(
    () => <RotateCw size={16} color={theme.colors.palette.white} />,
    [theme.colors.palette.white],
  );

  if (!isError) {
    return (
      <TitlebarDragSurface testID="startup-splash" style={styles.container}>
        <View style={styles.logo}>
          <LogoShimmer />
        </View>
      </TitlebarDragSurface>
    );
  }

  return (
    <TitlebarDragSurface style={styles.errorScreen}>
      <ScrollView
        style={styles.errorScrollView}
        contentContainerStyle={styles.errorScrollContent}
        showsVerticalScrollIndicator
      >
        <View style={styles.errorContent}>
          <View style={styles.errorHeader}>
            <PaseoLogo size={64} />
            <Text style={styles.title}>{t("startup.errorTitle")}</Text>
          </View>

          <Text style={styles.errorDescription}>{t("startup.errorDescription")}</Text>

          <Text dataSet={CODE_SURFACE_DATASET} style={styles.errorMessage}>
            {bootstrapState.splashError}
          </Text>

          {daemonLogs?.logPath ? <Text style={styles.logsMeta}>{daemonLogs.logPath}</Text> : null}

          <View style={styles.logsContainer}>
            <ScrollView
              style={styles.logsScroll}
              contentContainerStyle={styles.logsContent}
              showsVerticalScrollIndicator
            >
              <Text dataSet={CODE_SURFACE_DATASET} selectable style={styles.logsText}>
                {logsText}
              </Text>
            </ScrollView>
          </View>

          <View style={styles.actionRow}>
            <Button variant="secondary" leftIcon={copyIcon} onPress={handleCopyLogs}>
              Copy logs
            </Button>
            <Button variant="outline" leftIcon={warningIcon} onPress={openBugReport}>
              Open GitHub issue
            </Button>
            <Button variant="outline" leftIcon={bookIcon} onPress={openDocs}>
              Docs
            </Button>
            <Button variant="default" leftIcon={retryIcon} onPress={bootstrapState.retry}>
              Retry
            </Button>
          </View>
        </View>
      </ScrollView>
    </TitlebarDragSurface>
  );
}
