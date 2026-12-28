import { Feather, Octicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    InteractionManager,
    Text,
    View
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
    Easing,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming
} from 'react-native-reanimated';
import FeedbackPressable from '../../components/FeedbackPressable';
import ProfileAchievementsPanel from '../../components/profile-achievements-panel';
import ProfileAvatar from '../../components/ProfileAvatar';
import ProfileIdentityCard from '../../components/profile-identity-card';
import ProfileSpotRow from '../../components/profile-spot-row';
import ProfileXpPanel from '../../components/profile-xp-panel';
import StaleCacheBanner from '../../components/StaleCacheBanner';
import SocialLinks from '../../components/social-links';
import { ACHIEVEMENT_COUNT } from '../../constants/achievements';
import { colors } from '../../constants/colors';
import { displayableAvatarUrl } from '../../lib/avatarUrl';
import { isFreshTimestamp, PROFILE_FRESH_MS } from '../../lib/freshness';
import { triggerHaptic } from '../../lib/haptics';
import { formatRelativeTime } from '../../lib/relativeTime';
import {
    draftsForUser,
    getDraftStatusHint,
    submittingDraftsForUser,
} from '../../lib/spotDraft';
import {
    CANCEL_SUBMISSION_MESSAGE,
    CANCEL_SUBMISSION_TITLE,
} from '../../lib/spotSubmission';
import { STALE_SPOTS_MESSAGE } from '../../lib/readCache';
import { toMutationError, toUserFacingError } from '../../lib/userFacingError';
import { openSpotOnMap } from '../../lib/mapNavigation';
import { guardedNavigate, useGuardedRouter } from '../../lib/navigationGuard';
import { fetchPublicProfileView } from '../../lib/publicProfile';
import { rankFromXp } from '../../lib/xpRank';
import { useUserAchievements } from '../../hooks/useUserAchievements';
import { useAuthStore } from '../../store/authStore';
import { useDraftSpotsStore } from '../../store/draftSpotsStore';
import { useProfileStore } from '../../store/profileStore';
import { useSpotsStore } from '../../store/spotsStore';
import type { Spot } from '../../types/spot';
import type { SpotDraft } from '../../types/spotDraft';

type ProfileSpotTab = 'created' | 'liked' | 'drafts' | 'achievements';
const PROFILE_TAB_COUNT = 4;
type AvatarSource = 'camera' | 'gallery';

type ImagePickerModule = typeof import('expo-image-picker');

function loadImagePicker(): ImagePickerModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-image-picker') as ImagePickerModule;
}

function SubmittingDraftRow({
  draft,
  onCancel,
  emptyIcon = 'edit-3',
}: {
  draft: SpotDraft;
  onCancel: (draft: SpotDraft) => void;
  emptyIcon?: 'edit-3' | 'image';
}) {
  const title = draft.name.trim() || 'Untitled spot';
  const coverUri = draft.images[0]?.uri;

  return (
    <View className="mb-4 flex-row items-center rounded-2xl bg-field p-4">
      {coverUri ? (
        <Image
          source={{ uri: coverUri }}
          style={{ width: 64, height: 64, borderRadius: 12 }}
          contentFit="cover"
          cachePolicy="memory-disk"
          allowDownscaling
          recyclingKey={coverUri}
          accessible={false}
        />
      ) : (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          className="h-16 w-16 items-center justify-center rounded-xl bg-surface-soft"
        >
          <Feather name={emptyIcon} size={20} color={colors.muted} />
        </View>
      )}

      <View
        className="ml-3 min-w-0 flex-1"
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`${title} is submitting`}
        accessibilityState={{ busy: true }}
      >
        <Text className="font-outfit-bold text-base text-ink" numberOfLines={2}>
          {title}
        </Text>
        <Text
          className="mt-0.5 font-outfit-semibold text-xs text-muted-soft"
          numberOfLines={2}
        >
          {draft.schoolName || 'Campus map'}
        </Text>
        <View className="mt-0.5 flex-row items-center">
          <ActivityIndicator size="small" color={colors.ink} />
          <Text className="ml-2 font-outfit-medium text-sm text-muted">
            Submitting…
          </Text>
        </View>
      </View>

      <FeedbackPressable
        onPress={() => onCancel(draft)}
        className="ml-2 h-12 w-12 items-center justify-center rounded-full"
        accessibilityLabel={`Cancel submitting ${title}`}
        accessibilityRole="button"
      >
        <Feather name="x" size={18} color={colors.errorText} />
      </FeedbackPressable>
    </View>
  );
}

function chooseAvatarSource(
  hasPhoto: boolean
): Promise<AvatarSource | 'remove' | undefined> {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (source?: AvatarSource | 'remove') => {
      if (resolved) return;
      resolved = true;
      resolve(source);
    };

    Alert.alert(
      'Profile photo',
      'Camera or camera roll?',
      [
        {
          text: 'Take photo',
          onPress: () => finish('camera'),
        },
        {
          text: 'Choose from gallery',
          onPress: () => finish('gallery'),
        },
        ...(hasPhoto
          ? [
              {
                text: 'Remove photo',
                style: 'destructive' as const,
                onPress: () => finish('remove'),
              },
            ]
          : []),
        {
          text: 'Cancel',
          style: 'cancel' as const,
          onPress: () => finish(),
        },
      ],
      { cancelable: true, onDismiss: () => finish() }
    );
  });
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return undefined;
}

function tabFromParam(value: string | string[] | undefined): ProfileSpotTab {
  const tab = firstParam(value);
  if (tab === 'drafts') {
    return 'drafts';
  }
  if (tab === 'achievements') {
    return 'achievements';
  }
  return 'created';
}

export default function ProfileScreen() {
  'use no memo';
  const router = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const searchParams = useLocalSearchParams();
  const reduceMotion = useReducedMotion();
  const user = useAuthStore((state) => state.user);
  const session = useAuthStore((state) => state.session);
  const username = useProfileStore((state) => state.profile?.username ?? '');
  const avatarUrl = useProfileStore((state) => state.profile?.avatar_url ?? null);
  const bio = useProfileStore((state) => state.profile?.bio ?? null);
  const xpTotal = useProfileStore((state) => state.profile?.xp_total ?? 0);
  const fetchProfile = useProfileStore((state) => state.fetchProfile);
  const updateAvatar = useProfileStore((state) => state.updateAvatar);
  const removeAvatar = useProfileStore((state) => state.removeAvatar);

  const mySpots = useSpotsStore((state) => state.mySpots);
  const myLoading = useSpotsStore((state) => state.myLoading);
  const myError = useSpotsStore((state) => state.myError);
  const fetchMySpots = useSpotsStore((state) => state.fetchMySpots);
  const likedSpots = useSpotsStore((state) => state.likedSpots);
  const likedLoading = useSpotsStore((state) => state.likedLoading);
  const likedError = useSpotsStore((state) => state.likedError);
  const fetchLikedSpots = useSpotsStore((state) => state.fetchLikedSpots);
  const deleteSpot = useSpotsStore((state) => state.deleteSpot);
  const toggleSpotLike = useSpotsStore((state) => state.toggleSpotLike);
  const reviewingSpotIds = useSpotsStore((state) => state.reviewingSpotIds);
  const allDrafts = useDraftSpotsStore((state) => state.drafts);
  const hasHydratedDrafts = useDraftSpotsStore((state) => state.hasHydrated);
  const deleteDraft = useDraftSpotsStore((state) => state.deleteDraft);
  const cancelDraftSubmission = useDraftSpotsStore(
    (state) => state.cancelDraftSubmission
  );
  const recoverStaleSubmittingDrafts = useDraftSpotsStore(
    (state) => state.recoverStaleSubmittingDrafts
  );
  const drafts = useMemo(
    () => (user?.id ? draftsForUser(allDrafts, user.id) : []),
    [allDrafts, user?.id]
  );
  const submittingDrafts = useMemo(
    () => (user?.id ? submittingDraftsForUser(allDrafts, user.id) : []),
    [allDrafts, user?.id]
  );

  const [spotTab, setSpotTab] = useState<ProfileSpotTab>(() =>
    tabFromParam(searchParams.tab)
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [updatingAvatar, setUpdatingAvatar] = useState(false);
  const [followerCount, setFollowerCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const lastProfileRefreshAtRef = useRef(0);
  const spotToggleWidth = useSharedValue(0);
  const spotToggleIndex = useSharedValue(0);
  const showingLikedSpots = spotTab === 'liked';
  const showingDrafts = spotTab === 'drafts';
  const showingAchievements = spotTab === 'achievements';
  const {
    unlocked: unlockedAchievements,
    progress: achievementProgress,
    unlockedCount: achievementUnlockedCount,
    loading: achievementsLoading,
    error: achievementsError,
    refresh: refreshAchievements,
  } = useUserAchievements({ enabled: Boolean(user?.id) });
  const tabIndex = showingAchievements
    ? 3
    : showingDrafts
      ? 2
      : showingLikedSpots
        ? 1
        : 0;

  useEffect(() => {
    spotToggleIndex.value = withTiming(tabIndex, {
      duration: reduceMotion ? 0 : 180,
      easing: Easing.out(Easing.cubic),
    });
  }, [reduceMotion, spotToggleIndex, tabIndex]);

  const spotToggleIndicatorStyle = useAnimatedStyle(() => {
    const optionWidth = Math.max(spotToggleWidth.value - 8, 0) / PROFILE_TAB_COUNT;

    return {
      width: optionWidth,
      transform: [{ translateX: spotToggleIndex.value * optionWidth }],
    };
  });

  useEffect(() => {
    const nextTab = tabFromParam(searchParams.tab);
    if (nextTab === 'drafts' || nextTab === 'achievements') {
      setSpotTab(nextTab);
    }
  }, [searchParams.tab]);

  // Load the user's spots whenever the screen regains focus, so edits/deletes
  // made on the edit screen are reflected on return.
  useFocusEffect(
    useCallback(() => {
      recoverStaleSubmittingDrafts();
      const accessToken = session?.access_token;
      const userId = user?.id;

      let cancelled = false;
      const deferred = InteractionManager.runAfterInteractions(() => {
        if (cancelled) {
          return;
        }
        const shouldRefresh =
          lastProfileRefreshAtRef.current === 0 ||
          !isFreshTimestamp(lastProfileRefreshAtRef.current, PROFILE_FRESH_MS);

        if (shouldRefresh) {
          lastProfileRefreshAtRef.current = Date.now();
        }

        if (accessToken && shouldRefresh) {
          void fetchMySpots(accessToken);
          void fetchLikedSpots(accessToken);
        }
        if (userId && accessToken && shouldRefresh) {
          void fetchProfile(userId, accessToken);
        }
        if (userId && shouldRefresh) {
          void refreshAchievements();
          void fetchPublicProfileView(userId, accessToken)
            .then((view) => {
              if (cancelled) {
                return;
              }
              setFollowerCount(view.followerCount);
              setFollowingCount(view.followingCount);
            })
            .catch(() => {
              // Keep last known counts if the network call fails.
            });
        }
      });

      return () => {
        cancelled = true;
        deferred.cancel();
      };
    }, [
      fetchLikedSpots,
      fetchMySpots,
      fetchProfile,
      recoverStaleSubmittingDrafts,
      refreshAchievements,
      session?.access_token,
      user?.id,
    ])
  );

  const displayedSpots = showingLikedSpots ? likedSpots : mySpots;
  const displayedLoading = showingLikedSpots ? likedLoading : myLoading;
  const displayedError = showingLikedSpots ? likedError : myError;

  const handleSpotTab = (tab: ProfileSpotTab) => {
    if (spotTab === tab) {
      return;
    }

    setSpotTab(tab);
    triggerHaptic('selection');
  };

  const handleAvatarPress = async () => {
    if (updatingAvatar) {
      return;
    }

    const accessToken = session?.access_token;
    if (!accessToken) {
      Alert.alert('Log in required', 'Log in again to update your photo.');
      return;
    }

    const hasPhoto = displayableAvatarUrl(avatarUrl) !== null;
    const source = await chooseAvatarSource(hasPhoto);
    if (!source) {
      return;
    }

    if (source === 'remove') {
      setUpdatingAvatar(true);
      try {
        await removeAvatar(accessToken);
      } catch (error) {
        Alert.alert(
          'Couldn’t remove that photo',
          toUserFacingError(error, 'Try again in a sec.')
        );
      } finally {
        setUpdatingAvatar(false);
      }
      return;
    }

    const ImagePicker = loadImagePicker();
    const permission =
      source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        source === 'camera' ? 'Camera access needed' : 'Photo library access needed',
        source === 'camera'
          ? 'Need camera access for that.'
          : 'Need photo library access for that.'
      );
      return;
    }

    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.7,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.7,
          });

    if (result.canceled || result.assets.length === 0) {
      return;
    }

    const picked = result.assets[0];
    setUpdatingAvatar(true);
    try {
      const outcome = await updateAvatar(accessToken, {
        uri: picked.uri,
        fileName: picked.fileName ?? 'avatar.jpg',
        mimeType: picked.mimeType ?? 'image/jpeg',
      });
      if (!outcome.ok) {
        Alert.alert('Let’s try another photo', outcome.message);
      }
    } catch (error) {
      Alert.alert(
        'Couldn’t update that photo',
        toUserFacingError(error, 'Try again in a sec.')
      );
    } finally {
      setUpdatingAvatar(false);
    }
  };

  const handleDraftPress = (draft: SpotDraft) => {
    guardedNavigate(`add-spot-draft:${draft.id}`, () => {
      router.push({
        pathname: '/add-spot',
        params: {
          draftId: draft.id,
          schoolId: draft.schoolId,
          schoolName: draft.schoolName,
          lat: draft.latitude.toString(),
          lng: draft.longitude.toString(),
        },
      });
    });
  };

  const handleDeleteDraft = (draft: SpotDraft) => {
    triggerHaptic('warning');
    const title = draft.name.trim() || 'Untitled spot';
    Alert.alert(
      'Delete this draft?',
      `"${title}" only lives on this phone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteDraft(draft.id);
          },
        },
      ]
    );
  };

  const handleCancelSubmittingDraft = (draft: SpotDraft) => {
    triggerHaptic('warning');
    Alert.alert(CANCEL_SUBMISSION_TITLE, CANCEL_SUBMISSION_MESSAGE, [
      { text: 'Keep sending', style: 'cancel' },
      {
        text: 'Stop sending',
        style: 'destructive',
        onPress: () => {
          cancelDraftSubmission(draft.id);
        },
      },
    ]);
  };

  const handleSpotPress = (spot: Spot) => {
    openSpotOnMap(router, spot);
  };

  const handleUnlike = async (spot: Spot) => {
    const accessToken = session?.access_token;
    if (!accessToken) {
      return;
    }

    try {
      await toggleSpotLike(spot.id, true, accessToken);
    } catch (error) {
      Alert.alert(
        'Couldn’t unlike that spot',
        toMutationError(error, 'Try again in a sec.')
      );
    }
  };

  const handleRetryDisplayedSpots = () => {
    const accessToken = session?.access_token;
    if (!accessToken) {
      Alert.alert('Log in again', 'Log in again to refresh your spots.');
      return;
    }

    lastProfileRefreshAtRef.current = 0;
    if (showingLikedSpots) {
      fetchLikedSpots(accessToken, { force: true });
    } else {
      fetchMySpots(accessToken, { force: true });
    }
  };

  const handleEdit = (spot: Spot) => {
    guardedNavigate(`edit-spot:${spot.id}`, () => {
      router.push(`/edit-spot?id=${encodeURIComponent(spot.id)}`);
    });
  };

  const handleDelete = (spot: Spot) => {
    triggerHaptic('warning');
    Alert.alert(
      'Delete this spot?',
      `"${spot.name}" will be gone for everyone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const accessToken = session?.access_token;
            if (!accessToken) {
              Alert.alert('Log in to delete a spot.');
              return;
            }

            setDeletingId(spot.id);

            try {
              await deleteSpot(spot.id, accessToken);
            } catch (error) {
              Alert.alert(
                'Couldn’t delete that spot',
                toMutationError(error, 'Try again in a sec.')
              );
            } finally {
              setDeletingId(null);
            }
          },
        },
      ]
    );
  };

  return (
    <View className="flex-1 bg-surface" style={{ paddingTop: insets.top }}>
      {!user ? (
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-full max-w-[400px] items-center rounded-2xl bg-field p-6">
            <ProfileAvatar size={96} iconSize={40} />
            <Text className="mt-4 text-center font-outfit-black text-2xl text-ink">
              Your profile
            </Text>
            <Text className="mt-2 text-center font-outfit-medium text-base leading-6 text-muted">
              Log in to save spots, follow skaters, and keep your profile.
            </Text>
            <FeedbackPressable
              haptic="light"
              onPress={() =>
                guardedNavigate('signup', () => {
                  router.push('/signup');
                })
              }
              className="mt-6 min-h-12 w-full items-center justify-center rounded-2xl bg-accent py-3"
              accessibilityRole="button"
              accessibilityLabel="Sign up"
            >
              <Text className="font-outfit-bold text-base text-brand">Sign up</Text>
            </FeedbackPressable>
            <FeedbackPressable
              haptic="selection"
              onPress={() =>
                guardedNavigate('login', () => {
                  router.push('/login');
                })
              }
              className="mt-3 min-h-12 w-full items-center justify-center rounded-2xl bg-surface-soft py-3"
              accessibilityRole="button"
              accessibilityLabel="Log in"
            >
              <Text className="font-outfit-bold text-base text-ink">Log in</Text>
            </FeedbackPressable>
          </View>
        </View>
      ) : (
      <FlatList
        className="flex-1"
        contentContainerClassName="self-center w-full max-w-[720px] px-6 pb-10 pt-6"
        showsVerticalScrollIndicator={false}
        data={
          showingDrafts || showingAchievements ? [] : displayedSpots
        }
        keyExtractor={(spot) => spot.id}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={7}
        removeClippedSubviews
        extraData={{ showingLikedSpots, reviewingSpotIds, deletingId }}
        ListHeaderComponent={
          <>
        <ProfileIdentityCard
          uri={avatarUrl}
          rank={rankFromXp(xpTotal)}
          displayName={username ? `@${username}` : 'Your Profile'}
          spotCount={mySpots.length}
          followerCount={followerCount}
          followingCount={followingCount}
          bio={bio}
          onAvatarPress={() => {
            void handleAvatarPress();
          }}
          avatarBusy={updatingAvatar}
          avatarAccessibilityLabel={
            displayableAvatarUrl(avatarUrl)
              ? 'Change profile photo'
              : 'Add profile photo'
          }
          avatarOverlay={
            updatingAvatar ? (
              <View
                pointerEvents="none"
                className="items-center justify-center rounded-full bg-black/40"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                }}
              >
                <ActivityIndicator color={colors.white} size="small" />
              </View>
            ) : (
              <View
                className="absolute items-center justify-center bg-brand"
                style={{
                  bottom: 0,
                  right: 0,
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  overflow: 'hidden',
                }}
              >
                <Feather name="camera" size={13} color={colors.white} />
              </View>
            )
          }
          onFollowersPress={() => {
            if (!user?.id) {
              return;
            }
            router.push({
              pathname: '/follow-list',
              params: {
                userId: user.id,
                tab: 'followers',
                ...(username ? { username } : {}),
              },
            });
          }}
          onFollowingPress={() => {
            if (!user?.id) {
              return;
            }
            router.push({
              pathname: '/follow-list',
              params: {
                userId: user.id,
                tab: 'following',
                ...(username ? { username } : {}),
              },
            });
          }}
        >
          {bio ? null : (
            <FeedbackPressable
              haptic="selection"
              onPress={() => router.push('/edit-bio')}
              className="mt-4 self-start"
              accessibilityRole="button"
              accessibilityLabel="Add a bio"
            >
              <Text className="text-left font-outfit-medium text-sm text-muted">
                Add a bio
              </Text>
            </FeedbackPressable>
          )}
          <ProfileXpPanel xpTotal={xpTotal} />
        </ProfileIdentityCard>

        <View
          className="relative mt-5 flex-row rounded-2xl bg-surface-soft p-1"
          onLayout={(event) => {
            spotToggleWidth.value = event.nativeEvent.layout.width;
          }}
        >
            <Animated.View
              pointerEvents="none"
              className="absolute rounded-xl bg-accent"
              style={[
                {
                  left: 4,
                  top: 4,
                  bottom: 4,
                },
                spotToggleIndicatorStyle,
              ]}
            />
          <FeedbackPressable
            onPress={() => handleSpotTab('created')}
            className="z-10 min-h-12 flex-1 items-center justify-center rounded-xl py-3"
            accessibilityRole="tab"
            accessibilityLabel={`Your spots${mySpots.length > 0 ? `, ${mySpots.length}` : ''}`}
            accessibilityState={{ selected: spotTab === 'created' }}
          >
            <Text
              className={`font-outfit-bold text-xs ${
                spotTab === 'created' ? 'text-brand' : 'text-muted'
              }`}
              numberOfLines={2}
            >
              Yours {mySpots.length > 0 ? `(${mySpots.length})` : ''}
            </Text>
          </FeedbackPressable>
          <FeedbackPressable
            onPress={() => handleSpotTab('liked')}
            className="z-10 min-h-12 flex-1 items-center justify-center rounded-xl py-3"
            accessibilityRole="tab"
            accessibilityLabel={`Liked spots${likedSpots.length > 0 ? `, ${likedSpots.length}` : ''}`}
            accessibilityState={{ selected: showingLikedSpots }}
          >
            <Text
              className={`font-outfit-bold text-xs ${
                showingLikedSpots ? 'text-brand' : 'text-muted'
              }`}
              numberOfLines={2}
            >
              Liked {likedSpots.length > 0 ? `(${likedSpots.length})` : ''}
            </Text>
          </FeedbackPressable>
          <FeedbackPressable
            onPress={() => handleSpotTab('drafts')}
            className="z-10 min-h-12 flex-1 items-center justify-center rounded-xl py-3"
            accessibilityRole="tab"
            accessibilityLabel={`Drafts${
              drafts.length + submittingDrafts.length > 0
                ? `, ${drafts.length + submittingDrafts.length}`
                : ''
            }`}
            accessibilityState={{ selected: showingDrafts }}
          >
            <Text
              className={`font-outfit-bold text-xs ${
                showingDrafts ? 'text-brand' : 'text-muted'
              }`}
              numberOfLines={2}
            >
              Drafts{' '}
              {drafts.length + submittingDrafts.length > 0
                ? `(${drafts.length + submittingDrafts.length})`
                : ''}
            </Text>
          </FeedbackPressable>
          <FeedbackPressable
            onPress={() => handleSpotTab('achievements')}
            className="z-10 min-h-12 flex-1 items-center justify-center rounded-xl py-3"
            accessibilityRole="tab"
            accessibilityLabel={`Badges, ${achievementUnlockedCount} of ${ACHIEVEMENT_COUNT} unlocked`}
            accessibilityState={{ selected: showingAchievements }}
          >
            <Text
              className={`font-outfit-bold text-xs ${
                showingAchievements ? 'text-brand' : 'text-muted'
              }`}
              numberOfLines={2}
            >
              Badges ({achievementUnlockedCount}/{ACHIEVEMENT_COUNT})
            </Text>
          </FeedbackPressable>
        </View>

        {showingAchievements ? (
          <ProfileAchievementsPanel
            unlocked={unlockedAchievements}
            progress={achievementProgress}
            loading={achievementsLoading}
            error={achievementsError}
          />
        ) : showingDrafts ? (
          !hasHydratedDrafts ? (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="Loading drafts"
              className="mt-6 items-center rounded-2xl bg-field px-4 py-6"
            >
              <ActivityIndicator size="small" color={colors.ink} />
              <Text className="mt-2 font-outfit-medium text-sm text-muted">
                Loading drafts…
              </Text>
            </View>
          ) : drafts.length === 0 && submittingDrafts.length === 0 ? (
            <View className="mt-4 rounded-2xl bg-field p-6">
              <Text className="font-outfit-medium text-center text-sm text-muted">
                Drafts live on this phone until you post them. Hit + on a campus
                map to start one.
              </Text>
            </View>
          ) : (
            <View className="mt-3">
              {submittingDrafts.map((draft) => (
                <SubmittingDraftRow
                  key={draft.id}
                  draft={draft}
                  onCancel={handleCancelSubmittingDraft}
                />
              ))}
              {drafts.map((draft) => {
                const title = draft.name.trim() || 'Untitled spot';
                const coverUri = draft.images[0]?.uri;
                const updatedLabel = formatRelativeTime(draft.updatedAt);

                return (
                  <View
                    key={draft.id}
                    className="mb-4 flex-row items-center rounded-2xl bg-field p-4"
                  >
                    <FeedbackPressable
                      onPress={() => handleDraftPress(draft)}
                      accessibilityRole="button"
                      accessibilityLabel={`Continue draft ${title}`}
                      accessibilityHint="Opens this draft so you can keep editing"
                    >
                      {coverUri ? (
                        <Image
                          source={{ uri: coverUri }}
                          style={{ width: 64, height: 64, borderRadius: 12 }}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                          allowDownscaling
                          recyclingKey={coverUri}
                          accessible={false}
                        />
                      ) : (
                        <View
                          accessible={false}
                          importantForAccessibility="no-hide-descendants"
                          className="h-16 w-16 items-center justify-center rounded-xl bg-surface-soft"
                        >
                          <Feather name="edit-3" size={20} color={colors.muted} />
                        </View>
                      )}
                    </FeedbackPressable>

                    <FeedbackPressable
                      onPress={() => handleDraftPress(draft)}
                      className="ml-3 min-w-0 flex-1"
                      accessibilityRole="button"
                      accessibilityLabel={`Continue draft ${title}`}
                    >
                      <Text
                        className="font-outfit-bold text-base text-ink"
                        numberOfLines={2}
                      >
                        {title}
                      </Text>
                      <Text
                        className="mt-0.5 font-outfit-semibold text-xs text-muted-soft"
                        numberOfLines={2}
                      >
                        {draft.schoolName || 'Campus map'}
                        {updatedLabel ? ` · ${updatedLabel}` : ''}
                      </Text>
                      <Text
                        className={`mt-0.5 font-outfit-medium text-sm ${
                          draft.lastError ? 'text-errorText' : 'text-muted'
                        }`}
                      >
                        {getDraftStatusHint(draft)}
                      </Text>
                    </FeedbackPressable>

                    <FeedbackPressable
                      onPress={() => handleDeleteDraft(draft)}
                      className="ml-2 h-12 w-12 items-center justify-center rounded-full"
                      accessibilityLabel={`Delete draft ${title}`}
                      accessibilityRole="button"
                    >
                      <Feather name="trash-2" size={17} color={colors.errorText} />
                    </FeedbackPressable>
                  </View>
                );
              })}
            </View>
          )
        ) : displayedError && displayedSpots.length > 0 ? (
          <View className="mt-4">
            <StaleCacheBanner
              message={STALE_SPOTS_MESSAGE}
              onRetry={handleRetryDisplayedSpots}
              retryAccessibilityLabel={`Retry loading ${showingLikedSpots ? 'liked' : 'created'} spots`}
            />
          </View>
        ) : null}

        {!showingDrafts && !showingAchievements ? (
        displayedLoading &&
        displayedSpots.length === 0 &&
        (showingLikedSpots || submittingDrafts.length === 0) ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`Loading ${showingLikedSpots ? 'liked' : 'your'} spots`}
            className="mt-6 items-center rounded-2xl bg-field px-4 py-6"
          >
            <ActivityIndicator size="small" color={colors.ink} />
            <Text className="mt-2 font-outfit-medium text-sm text-muted">
              Loading spots…
            </Text>
          </View>
        ) : displayedError ? (
          <View className="mt-4 items-center rounded-2xl border border-errorBorder bg-errorSurface p-5">
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="text-center font-outfit-medium text-sm text-errorText"
            >
              {displayedError}
            </Text>
            <FeedbackPressable
              onPress={handleRetryDisplayedSpots}
              className="mt-3 rounded-xl bg-accent px-4 py-2"
              accessibilityRole="button"
              accessibilityLabel={`Retry loading ${showingLikedSpots ? 'liked' : 'created'} spots`}
            >
              <Text className="font-outfit-bold text-xs text-brand">Retry</Text>
            </FeedbackPressable>
          </View>
        ) : displayedSpots.length === 0 &&
          (showingLikedSpots || submittingDrafts.length === 0) ? (
          <View className="mt-4 rounded-2xl bg-field p-6">
            <Text className="font-outfit-medium text-center text-sm text-muted">
              {showingLikedSpots
                ? 'Spots you like will show up here.'
                : 'No spots yet. Hit + on a campus map to add one.'}
            </Text>
          </View>
        ) : !showingLikedSpots && submittingDrafts.length > 0 ? (
          <View className="mt-3">
            {submittingDrafts.map((draft) => (
              <SubmittingDraftRow
                key={draft.id}
                draft={draft}
                onCancel={handleCancelSubmittingDraft}
                emptyIcon="image"
              />
            ))}
          </View>
        ) : (
          <View className="mt-3" />
        )
        ) : null}
          </>
        }
        renderItem={({ item: spot }) => {
          const reviewing = reviewingSpotIds.includes(spot.id);

          return (
            <ProfileSpotRow
              spot={spot}
              onPress={() => handleSpotPress(spot)}
              statusHint={reviewing ? 'Reviewing…' : undefined}
              busy={reviewing}
              trailing={
                showingLikedSpots ? (
                  <FeedbackPressable
                    haptic="light"
                    onPress={() => handleUnlike(spot)}
                    className="ml-2 h-12 w-12 items-center justify-center rounded-full bg-accent"
                    accessibilityLabel={`Unlike ${spot.name}`}
                    accessibilityRole="button"
                  >
                    <Octicons name="heart-fill" size={17} color={colors.brand} />
                  </FeedbackPressable>
                ) : reviewing || deletingId === spot.id ? (
                  <View
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel={
                      reviewing
                        ? `Reviewing ${spot.name}`
                        : `Deleting ${spot.name}`
                    }
                    className="ml-2 h-12 w-12 items-center justify-center"
                  >
                    <ActivityIndicator size="small" color={colors.ink} />
                  </View>
                ) : (
                  <View className="ml-2 flex-row">
                    <FeedbackPressable
                      haptic="light"
                      onPress={() => handleEdit(spot)}
                      className="h-12 w-12 items-center justify-center rounded-full"
                      accessibilityLabel={`Edit ${spot.name}`}
                      accessibilityRole="button"
                    >
                      <Feather name="edit-2" size={17} color={colors.ink} />
                    </FeedbackPressable>
                    <FeedbackPressable
                      onPress={() => handleDelete(spot)}
                      className="h-12 w-12 items-center justify-center rounded-full"
                      accessibilityLabel={`Delete ${spot.name}`}
                      accessibilityRole="button"
                    >
                      <Feather name="trash-2" size={17} color={colors.errorText} />
                    </FeedbackPressable>
                  </View>
                )
              }
            />
          );
        }}
        ListFooterComponent={
          <View className="mt-8 items-center">
            <SocialLinks showCaption />
          </View>
        }
      />
      )}
    </View>
  );
}
