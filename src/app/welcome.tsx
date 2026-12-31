import { useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  FlatList,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import FeedbackPressable from '../components/FeedbackPressable';
import ProductTourSlide from '../components/product-tour-slide';
import { PRODUCT_TOUR_SLIDES } from '../data/productTour';
import { captureAnalyticsEvent } from '../lib/analytics';
import { triggerHaptic } from '../lib/haptics';
import { useGuardedRouter } from '../lib/navigationGuard';
import { isProductTourReplay } from '../lib/productTour';
import { useProductTourStore } from '../store/productTourStore';

export default function WelcomeScreen() {
  const router = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { replay } = useLocalSearchParams<{ replay?: string | string[] }>();
  const isReplay = isProductTourReplay(replay);
  const markSeen = useProductTourStore((state) => state.markSeen);
  const tourSeen = useProductTourStore((state) => state.seen);
  const listRef = useRef<FlatList<(typeof PRODUCT_TOUR_SLIDES)[number]>>(null);
  const [index, setIndex] = useState(0);
  const lastIndex = PRODUCT_TOUR_SLIDES.length - 1;
  const isLastSlide = index >= lastIndex;

  const finishTour = useCallback(
    async (reason: 'skipped' | 'completed' | 'replay_done') => {
      if (!tourSeen) {
        await markSeen();
      }

      captureAnalyticsEvent('product_tour_finished', {
        reason,
        replay: isReplay,
      });

      if (isReplay && router.canGoBack()) {
        router.back();
        return;
      }

      router.replace('/');
    },
    [isReplay, markSeen, router, tourSeen]
  );

  const goToIndex = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(nextIndex, lastIndex));
    listRef.current?.scrollToIndex({ index: clamped, animated: true });
    setIndex(clamped);
    triggerHaptic('selection');
  };

  const handlePrimaryPress = () => {
    if (!isLastSlide) {
      goToIndex(index + 1);
      return;
    }

    void finishTour(isReplay ? 'replay_done' : 'completed');
  };

  const handleScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / width);
    if (nextIndex !== index && nextIndex >= 0 && nextIndex <= lastIndex) {
      setIndex(nextIndex);
      triggerHaptic('selection');
    }
  };

  const skipLabel = 'Close';
  const primaryLabel = isLastSlide
    ? isReplay
      ? 'Close'
      : 'Get started'
    : 'Next';

  return (
    <View className="flex-1 bg-surface">
      <View
        className="flex-row items-center justify-end px-6"
        style={{ paddingTop: insets.top + 8 }}
      >
        <FeedbackPressable
          haptic="light"
          onPress={() => {
            void finishTour(isReplay ? 'replay_done' : 'skipped');
          }}
          className="min-h-12 items-center justify-center px-2"
          accessibilityRole="button"
          accessibilityLabel={skipLabel}
        >
          <Text className="font-outfit-semibold text-base text-[#007AFF]">
            {skipLabel}
          </Text>
        </FeedbackPressable>
      </View>

      <FlatList
        ref={listRef}
        className="flex-1"
        data={PRODUCT_TOUR_SLIDES}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleScrollEnd}
        getItemLayout={(_, itemIndex) => ({
          length: width,
          offset: width * itemIndex,
          index: itemIndex,
        })}
        renderItem={({ item }) => (
          <ProductTourSlide slide={item} width={width} />
        )}
        extraData={width}
      />

      <View
        className="w-full max-w-[640px] self-center px-6"
        style={{ paddingBottom: Math.max(insets.bottom, 24) }}
      >
        <View className="mb-6 flex-row items-center justify-center gap-2">
          {PRODUCT_TOUR_SLIDES.map((slide, slideIndex) => (
            <View
              key={slide.id}
              className={`h-2 rounded-full ${
                slideIndex === index ? 'w-6 bg-accent' : 'w-2 bg-border-soft'
              }`}
              accessibilityElementsHidden
            />
          ))}
        </View>

        <FeedbackPressable
          haptic="light"
          onPress={handlePrimaryPress}
          pressLockMs={400}
          className="min-h-12 items-center justify-center rounded-2xl bg-accent py-4"
          accessibilityRole="button"
          accessibilityLabel={primaryLabel}
        >
          <Text className="font-outfit-bold text-base text-brand">
            {primaryLabel}
          </Text>
        </FeedbackPressable>
      </View>
    </View>
  );
}
