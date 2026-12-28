import { Ionicons } from '@expo/vector-icons';
import {
  Component,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { InteractionManager, Pressable, Text, View } from 'react-native';
import * as Sentry from '@sentry/react-native';
import { colors } from '../constants/colors';
import { fetchRewardedAdDailyStatus } from '../lib/rewardedAdXp';
import { areRewardedAdsEnabled } from '../lib/rewardedAdsEnabled';
import {
  formatRewardedAdResetLabel,
  formatXpToNextLabel,
  rankProgress,
  REWARDED_ADS_PER_DAY,
  XP_PER_REWARDED_AD,
} from '../lib/xpRank';

type ProfileXpPanelProps = {
  xpTotal: number;
};

type AdCtaProps = {
  autoLoad?: boolean;
};

class RewardedAdCtaBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    Sentry.captureException(error, {
      tags: { area: 'rewarded_ad_cta_boundary' },
      extra: { componentStack: info.componentStack },
    });
  }

  render() {
    if (this.state.failed) {
      return (
        <Text className="font-outfit-medium text-sm text-muted">
          Ads unavailable
        </Text>
      );
    }
    return this.props.children;
  }
}

/**
 * XP bar always renders. The AdMob module loads only after Watch ad is tapped.
 */
export default function ProfileXpPanel({ xpTotal }: ProfileXpPanelProps) {
  const progress = rankProgress(xpTotal);
  const progressLabel = formatXpToNextLabel(xpTotal);
  const adsSupported = areRewardedAdsEnabled();
  const [adsRemaining, setAdsRemaining] = useState<number | null>(null);
  const [resetLabel, setResetLabel] = useState(() => formatRewardedAdResetLabel());
  const [AdCta, setAdCta] = useState<ComponentType<AdCtaProps> | null>(null);
  const [adsUnavailable, setAdsUnavailable] = useState(false);
  const capped = adsRemaining !== null && adsRemaining <= 0;

  useEffect(() => {
    if (!adsSupported) {
      return;
    }
    let cancelled = false;
    const handle = InteractionManager.runAfterInteractions(() => {
      void fetchRewardedAdDailyStatus().then((status) => {
        if (!cancelled) {
          setAdsRemaining(status?.adsRemaining ?? null);
        }
      });
    });
    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [adsSupported]);

  useEffect(() => {
    if (!capped) {
      return;
    }
    setResetLabel(formatRewardedAdResetLabel());
    const id = setInterval(() => {
      setResetLabel(formatRewardedAdResetLabel());
    }, 1000);
    return () => clearInterval(id);
  }, [capped]);

  const handleWatchPress = () => {
    if (!adsSupported || adsUnavailable || AdCta) {
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('./profile-rewarded-ad-cta') as {
        default: ComponentType<AdCtaProps>;
      };
      setAdCta(() => mod.default);
    } catch (error) {
      setAdsUnavailable(true);
      Sentry.captureException(error, {
        tags: { area: 'rewarded_ad_cta_require' },
      });
    }
  };

  const remainingLabel =
    adsRemaining === null
      ? null
      : `${adsRemaining}/${REWARDED_ADS_PER_DAY} remaining`;

  let adStatus: ReactNode = null;
  if (adsSupported && !adsUnavailable) {
    if (AdCta) {
      adStatus = (
        <RewardedAdCtaBoundary>
          <AdCta autoLoad />
        </RewardedAdCtaBoundary>
      );
    } else if (capped) {
      adStatus = (
        <View className="items-end">
          <Text className="font-outfit-medium text-sm text-muted">{resetLabel}</Text>
          {remainingLabel ? (
            <Text className="font-outfit-medium text-xs text-muted">
              {remainingLabel}
            </Text>
          ) : null}
        </View>
      );
    } else {
      adStatus = (
        <Pressable
          onPress={handleWatchPress}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={
            remainingLabel
              ? `Watch ad for plus ${XP_PER_REWARDED_AD} XP, ${remainingLabel}`
              : `Watch ad for plus ${XP_PER_REWARDED_AD} XP`
          }
          className="items-end"
        >
          <View className="flex-row items-center">
            <Ionicons
              name="play-circle"
              size={16}
              color={colors.accent}
              style={{ marginRight: 4 }}
            />
            <Text className="font-outfit-semibold text-sm text-accent">
              Watch ad for +{XP_PER_REWARDED_AD} XP
            </Text>
          </View>
          {remainingLabel ? (
            <Text className="font-outfit-medium text-xs text-muted">
              {remainingLabel}
            </Text>
          ) : null}
        </Pressable>
      );
    }
  }

  return (
    <View className="mt-4 w-full">
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={progressLabel}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
        className="h-1.5 overflow-hidden rounded-full bg-surface-soft"
      >
        <View
          className="h-1.5 rounded-full bg-accent"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </View>
      <View className="mt-1.5 flex-row items-center justify-between">
        <Text className="mr-3 flex-1 font-outfit-medium text-sm text-muted">
          {progressLabel}
        </Text>
        {adStatus}
      </View>
    </View>
  );
}
