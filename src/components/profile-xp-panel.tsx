import { useEffect, useState } from 'react';
import { InteractionManager, Platform, Text, View } from 'react-native';
import {
  formatXpToNextLabel,
  rankProgress,
} from '../lib/xpRank';
import ProfileRewardedAdCta from './profile-rewarded-ad-cta';

type ProfileXpPanelProps = {
  xpTotal: number;
};

/**
 * XP progress always renders. The rewarded-ad CTA mounts only after the tab
 * transition settles, so AdMob native work cannot freeze Profile on open.
 */
export default function ProfileXpPanel({ xpTotal }: ProfileXpPanelProps) {
  const progress = rankProgress(xpTotal);
  const progressLabel = formatXpToNextLabel(xpTotal);
  // Rewarded ads are iOS-only for now (Android closed testing ships without ads).
  const adsSupported = Platform.OS === 'ios';
  const [adsReadyToMount, setAdsReadyToMount] = useState(false);

  useEffect(() => {
    if (!adsSupported) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handle = InteractionManager.runAfterInteractions(() => {
      // Extra beat after the profile tab paint / navigation animation.
      timer = setTimeout(() => {
        timer = null;
        if (!cancelled) {
          setAdsReadyToMount(true);
        }
      }, 600);
    });
    return () => {
      cancelled = true;
      handle.cancel();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [adsSupported]);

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
        <Text className="font-outfit-medium text-sm text-muted">
          {progressLabel}
        </Text>
        {adsReadyToMount ? <ProfileRewardedAdCta /> : null}
      </View>
    </View>
  );
}
