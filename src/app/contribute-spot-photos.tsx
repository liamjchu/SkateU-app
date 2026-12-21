import { useLocalSearchParams } from 'expo-router';
import { useGuardedRouter } from '../lib/navigationGuard';
import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import FeedbackPressable from '../components/FeedbackPressable';
import ScreenHeader from '../components/screen-header';
import SpotImagePicker from '../components/SpotImagePicker';
import SpotSocialNotice from '../components/spot-social-notice';
import { colors } from '../constants/colors';
import { SPOT_IMAGE_MAX, SPOT_IMAGE_MIN } from '../lib/addSpotForm';
import { canContributeSkateparkPhotos } from '../lib/spotKind';
import { triggerHaptic } from '../lib/haptics';
import { toMutationError } from '../lib/userFacingError';
import { useAuthStore } from '../store/authStore';
import { useSpotsStore } from '../store/spotsStore';
import type { SpotImageAsset, SpotMediaItem } from '../types/spot';

const AUTH_REQUIRED_ERROR = 'Log in to add photos.';
const MISSING_SPOT_ERROR =
  'Couldn’t find this skatepark. Head back and try again.';

export default function ContributeSpotPhotosScreen() {
  const router = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const searchParams = useLocalSearchParams();
  const spotId = Array.isArray(searchParams.id)
    ? searchParams.id[0]
    : searchParams.id;

  const spots = useSpotsStore((s) => s.spots);
  const contributeSkateparkPhotos = useSpotsStore(
    (s) => s.contributeSkateparkPhotos
  );
  const session = useAuthStore((s) => s.session);

  const spot = useMemo(
    () => spots.find((item) => item.id === spotId),
    [spots, spotId]
  );

  const remainingSlots = Math.max(
    0,
    SPOT_IMAGE_MAX - (spot?.imageUris.filter((uri) => uri.length > 0).length ?? 0)
  );

  const [media, setMedia] = useState<SpotMediaItem[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const savingRef = useRef(false);

  const canContribute =
    spot != null &&
    canContributeSkateparkPhotos({
      kind: spot.kind,
      source: spot.source,
      creatorUserId: spot.creatorUserId,
      imageCount: spot.imageUris.filter((uri) => uri.length > 0).length,
    });

  const newAssets: SpotImageAsset[] = media.flatMap((item) =>
    item.kind === 'new' ? [item.asset] : []
  );
  const canSave =
    newAssets.length >= SPOT_IMAGE_MIN &&
    newAssets.length <= remainingSlots &&
    !submitted &&
    !reviewing;

  const handleSave = async () => {
    if (savingRef.current || !canSave) {
      return;
    }
    const accessToken = session?.access_token;
    if (!accessToken) {
      setSaveError(AUTH_REQUIRED_ERROR);
      return;
    }
    if (!spotId || !spot || !canContribute) {
      setSaveError(MISSING_SPOT_ERROR);
      return;
    }

    savingRef.current = true;
    setSaveError(null);
    setReviewing(true);
    try {
      await contributeSkateparkPhotos(spotId, newAssets, accessToken);
      setSubmitted(true);
      triggerHaptic('success');
      Alert.alert(
        'Photos submitted',
        'Thanks — we’ll review them and unlock XP if this was the park’s first photo.',
        [{ text: 'OK', onPress: () => router.back() }]
      );
    } catch (error) {
      setSaveError(toMutationError(error, 'Couldn’t upload these photos.'));
      triggerHaptic('warning');
    } finally {
      setReviewing(false);
      savingRef.current = false;
    }
  };

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title="Add photos" onBack={() => router.back()} />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) }}
        contentContainerClassName="px-5"
        keyboardShouldPersistTaps="handled"
      >
        {!spot ? (
          <Text className="mt-6 font-outfit-medium text-base text-muted">
            {MISSING_SPOT_ERROR}
          </Text>
        ) : !canContribute ? (
          <Text className="mt-6 font-outfit-medium text-base text-muted">
            This skatepark isn’t open for photo contributions right now.
          </Text>
        ) : (
          <>
            <Text className="mt-2 font-outfit-semibold text-xl text-ink">
              {spot.name}
            </Text>
            <Text className="mt-2 font-outfit-medium text-sm text-muted">
              Add up to {remainingSlots} photo
              {remainingSlots === 1 ? '' : 's'}. First photo on an empty park
              earns +10 XP (max 3 parks per day).
            </Text>

            <View className="mt-5">
              <SpotImagePicker
                items={media}
                onChange={setMedia}
                max={remainingSlots}
              />
            </View>

            <SpotSocialNotice action="posting" />

            {saveError ? (
              <Text className="mt-4 font-outfit-medium text-sm text-errorText">
                {saveError}
              </Text>
            ) : null}

            <FeedbackPressable
              haptic="success"
              onPress={() => {
                void handleSave();
              }}
              disabled={!canSave}
              className={`mt-6 min-h-12 items-center justify-center rounded-2xl px-4 py-3 ${
                canSave ? 'bg-accent' : 'bg-action-disabled'
              }`}
              accessibilityRole="button"
              accessibilityLabel="Submit photos"
            >
              {reviewing ? (
                <ActivityIndicator color={colors.brand} />
              ) : (
                <Text className="font-outfit-semibold text-base text-brand">
                  Submit photos
                </Text>
              )}
            </FeedbackPressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}
