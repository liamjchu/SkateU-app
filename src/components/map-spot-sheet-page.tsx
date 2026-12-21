import { Feather, Octicons } from '@expo/vector-icons';
import { useGuardedRouter } from '../lib/navigationGuard';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { colors } from '../constants/colors';
import { useFontScale } from '../hooks/useFontScale';
import { openSpotDirections } from '../lib/openSpotDirections';
import { formatRelativeTime } from '../lib/relativeTime';
import {
  canContributeSkateparkPhotos,
  isSystemSkatepark,
  spotCreatorFallback,
} from '../lib/spotKind';
import { openUserProfile } from '../lib/userProfileNavigation';
import { useAuthStore } from '../store/authStore';
import type { Spot } from '../types/spot';
import CreatorAttribution from './creator-attribution';
import FeedbackPressable from './FeedbackPressable';
import ProfileAvatar from './ProfileAvatar';
import SpotMediaPager from './spot-media-pager';

type MapSpotSheetPageProps = {
  spot: Spot;
  width: number;
  fill?: boolean;
  commentCount: number;
  isOwned: boolean;
  wasReported: boolean;
  canShowRemoval: boolean;
  deletingSpotId: string | null;
  onOpenFullscreen: (photoIndex: number) => void;
  onLike: () => void;
  onOpenComments: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onContributePhotos?: () => void;
  onReportProblem: () => void;
  onRequestRemoval: () => void;
  onBlockCreator?: () => void;
};

function spotTimeLabel(spot: Spot): string | null {
  const createdMs = Date.parse(spot.createdAt);
  const updatedMs = Date.parse(spot.updatedAt);
  const wasEdited =
    Number.isFinite(createdMs) &&
    Number.isFinite(updatedMs) &&
    updatedMs - createdMs > 2000;
  const relative = formatRelativeTime(
    wasEdited ? spot.updatedAt : spot.createdAt
  );
  if (!relative) {
    return null;
  }

  return `${wasEdited ? 'edited' : 'added'} ${relative}`;
}

export default function MapSpotSheetPage({
  spot,
  width,
  fill = true,
  commentCount,
  isOwned,
  wasReported,
  canShowRemoval,
  deletingSpotId,
  onOpenFullscreen,
  onLike,
  onOpenComments,
  onEdit,
  onDelete,
  onContributePhotos,
  onReportProblem,
  onRequestRemoval,
  onBlockCreator,
}: MapSpotSheetPageProps) {
  const liked = spot.likedByUser === true;
  const imageUris = spot.imageUris.filter((uri) => uri.length > 0);
  const timeLabel = spotTimeLabel(spot);
  const systemPark = isSystemSkatepark(spot);
  const creatorUserId = systemPark ? null : spot.creatorUserId;
  const creatorUsername = systemPark ? null : spot.creatorUsername;
  const creatorFallback = spotCreatorFallback(spot, 'Deleted User');
  const router = useGuardedRouter();
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const showContributePhotos =
    Boolean(onContributePhotos) &&
    canContributeSkateparkPhotos({
      kind: spot.kind,
      source: spot.source,
      creatorUserId: spot.creatorUserId,
      imageCount: imageUris.length,
    });
  const body = (
    <MapSpotSheetBody
      spot={spot}
      imageUris={imageUris}
      photoHeight={fill ? 160 : 168}
      isOwned={isOwned}
      wasReported={wasReported}
      canShowRemoval={canShowRemoval}
      deletingSpotId={deletingSpotId}
      showContributePhotos={showContributePhotos}
      onOpenFullscreen={onOpenFullscreen}
      onEdit={onEdit}
      onDelete={onDelete}
      onContributePhotos={onContributePhotos}
      onReportProblem={onReportProblem}
      onRequestRemoval={onRequestRemoval}
      onBlockCreator={onBlockCreator}
    />
  );

  return (
    <View style={{ width }} className={fill ? 'flex-1' : undefined}>
      <View className="flex-row flex-wrap items-start gap-2 px-5">
        <View className="min-w-0 flex-1 pr-1">
          <FeedbackPressable
            haptic="light"
            disablePressScale
            onPress={() => onOpenFullscreen(0)}
            accessibilityRole="button"
            accessibilityLabel={`Open full screen view of ${spot.name}`}
          >
            <View className="flex-row items-center">
              <Text
                numberOfLines={2}
                className="min-w-0 flex-1 font-outfit-bold text-xl text-ink"
              >
                {spot.name}
              </Text>
              <Feather name="chevron-right" size={18} color={colors.mutedSoft} />
            </View>
          </FeedbackPressable>
          {spot.schoolName.trim().length > 0 ? (
            <Text
              numberOfLines={1}
              className="mt-0.5 font-outfit-medium text-sm text-muted"
            >
              {spot.schoolName.trim()}
            </Text>
          ) : null}
          <View className="mt-1 flex-row items-center">
            {creatorUserId ? (
              <FeedbackPressable
                haptic="selection"
                onPress={() => {
                  openUserProfile(router, creatorUserId, currentUserId);
                }}
                accessibilityRole="link"
                accessibilityLabel={
                  creatorUsername
                    ? `Open @${creatorUsername}'s profile`
                    : 'Open profile'
                }
              >
                <ProfileAvatar
                  uri={spot.creatorAvatarUrl}
                  size={16}
                  iconSize={10}
                  rank={spot.creatorRank}
                />
              </FeedbackPressable>
            ) : (
              <ProfileAvatar
                uri={systemPark ? null : spot.creatorAvatarUrl}
                size={16}
                iconSize={10}
                rank={systemPark ? undefined : spot.creatorRank}
              />
            )}
            <CreatorAttribution
              userId={creatorUserId}
              username={creatorUsername}
              fallback={creatorFallback}
              suffix={timeLabel ? ` · ${timeLabel}` : ''}
              numberOfLines={2}
              className="ml-1.5 min-w-0 flex-1 font-outfit-medium text-sm text-muted"
            />
          </View>
        </View>
        <FeedbackPressable
          haptic="light"
          onPress={onLike}
          className={`mr-2 flex-row items-center rounded-xl px-3 py-2 ${
            liked ? 'bg-accent' : 'bg-surface-soft'
          }`}
          accessibilityLabel={
            liked ? `Unlike ${spot.name}` : `Like ${spot.name}`
          }
          accessibilityRole="button"
          accessibilityState={{ selected: liked }}
        >
          <Octicons
            name={liked ? 'heart-fill' : 'heart'}
            size={17}
            color={liked ? colors.brand : colors.ink}
          />
          <Text
            className={`ml-1.5 font-outfit-semibold text-sm ${
              liked ? 'text-brand' : 'text-ink'
            }`}
          >
            {spot.likeCount ?? 0}
          </Text>
        </FeedbackPressable>
        <FeedbackPressable
          haptic="light"
          onPress={onOpenComments}
          className="flex-row items-center rounded-xl bg-surface-soft px-3 py-2"
          accessibilityRole="button"
          accessibilityLabel={`Comments on ${spot.name}`}
          accessibilityHint="Opens comments for this spot"
        >
          <Feather name="message-circle" size={16} color={colors.ink} />
          <Text className="ml-1.5 font-outfit-semibold text-sm text-ink">
            {commentCount}
          </Text>
        </FeedbackPressable>
      </View>

      {fill ? (
        <ScrollView
          className="flex-1 px-5"
          contentContainerClassName="pb-4"
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          directionalLockEnabled
        >
          {body}
        </ScrollView>
      ) : (
        <View className="px-5 pb-1">{body}</View>
      )}
    </View>
  );
}

function MapSpotSheetBody({
  spot,
  imageUris,
  photoHeight,
  isOwned,
  wasReported,
  canShowRemoval,
  deletingSpotId,
  showContributePhotos = false,
  onOpenFullscreen,
  onEdit,
  onDelete,
  onContributePhotos,
  onReportProblem,
  onRequestRemoval,
  onBlockCreator,
}: {
  spot: Spot;
  imageUris: string[];
  photoHeight: number;
  isOwned: boolean;
  wasReported: boolean;
  canShowRemoval: boolean;
  deletingSpotId: string | null;
  showContributePhotos?: boolean;
  onOpenFullscreen: (photoIndex: number) => void;
  onEdit: () => void;
  onDelete: () => void;
  onContributePhotos?: () => void;
  onReportProblem: () => void;
  onRequestRemoval: () => void;
  onBlockCreator?: () => void;
}) {
  const { isLarge } = useFontScale();
  return (
    <>
        {imageUris.length > 0 ? (
          <View className="mt-3 overflow-hidden rounded-2xl">
            <SpotMediaPager
              uris={imageUris}
              height={photoHeight}
              onPressIndex={onOpenFullscreen}
              accessibilityName={spot.name}
              imageClassName="rounded-2xl"
            />
          </View>
        ) : (
          <FeedbackPressable
            haptic="light"
            disablePressScale
            onPress={() => {
              if (showContributePhotos && onContributePhotos) {
                onContributePhotos();
                return;
              }
              onOpenFullscreen(0);
            }}
            className="mt-3 h-36 items-center justify-center rounded-2xl bg-surface-soft"
            accessibilityRole="button"
            accessibilityLabel={
              showContributePhotos
                ? `Add photos to ${spot.name}`
                : `Open full screen view of ${spot.name}`
            }
          >
            <Feather name="image" size={22} color={colors.muted} />
            <Text className="mt-2 font-outfit-medium text-sm text-muted">
              {showContributePhotos ? 'Add the first photo' : 'No photo yet'}
            </Text>
          </FeedbackPressable>
        )}

        {showContributePhotos && onContributePhotos && imageUris.length > 0 ? (
          <FeedbackPressable
            haptic="light"
            onPress={onContributePhotos}
            disabled={deletingSpotId !== null}
            className="mt-3 min-h-12 flex-row flex-wrap items-center justify-center rounded-2xl bg-accent px-3 py-3"
            accessibilityLabel={`Add photos to ${spot.name}`}
            accessibilityRole="button"
          >
            <Feather name="camera" size={16} color={colors.brand} />
            <Text className="ml-2 font-outfit-semibold text-sm text-brand">
              Add photos
            </Text>
          </FeedbackPressable>
        ) : null}

        {spot.description.trim().length > 0 ? (
          <FeedbackPressable
            haptic="light"
            disablePressScale
            onPress={() => onOpenFullscreen(0)}
            accessibilityRole="button"
            accessibilityLabel={`Open full screen view of ${spot.name}`}
          >
            <Text className="mt-3 font-outfit-medium text-base text-muted-strong" numberOfLines={4}>
              {spot.description.trim()}
            </Text>
          </FeedbackPressable>
        ) : null}

        <FeedbackPressable
          haptic="light"
          onPress={() => {
            void openSpotDirections(spot);
          }}
          className="mt-4 min-h-12 flex-row flex-wrap items-center justify-center rounded-2xl bg-surface-soft px-3 py-3"
          accessibilityRole="button"
          accessibilityLabel={`Get walking directions to ${spot.name}`}
          accessibilityHint="Opens Apple Maps or Google Maps"
        >
          <Feather name="navigation" size={16} color={colors.ink} />
          <Text className="ml-2 font-outfit-semibold text-sm text-ink">
            Get directions
          </Text>
        </FeedbackPressable>

        {isOwned ? (
          <View className={`mt-3 gap-3 ${isLarge ? '' : 'flex-row'}`}>
            <FeedbackPressable
              haptic="light"
              onPress={onEdit}
              disabled={deletingSpotId !== null}
              className="min-h-12 flex-1 flex-row flex-wrap items-center justify-center rounded-2xl bg-accent px-3 py-3"
              accessibilityLabel={`Edit ${spot.name}`}
              accessibilityRole="button"
            >
              <Feather name="edit-2" size={16} color={colors.brand} />
              <Text className="ml-2 font-outfit-semibold text-sm text-brand">
                Edit spot
              </Text>
            </FeedbackPressable>
            <FeedbackPressable
              onPress={onDelete}
              disabled={deletingSpotId !== null}
              className="min-h-12 flex-1 flex-row flex-wrap items-center justify-center rounded-2xl bg-errorSurface px-3 py-3"
              accessibilityLabel={`Delete ${spot.name}`}
              accessibilityRole="button"
            >
              {deletingSpotId === spot.id ? (
                <ActivityIndicator size="small" color={colors.errorText} />
              ) : (
                <Feather name="trash-2" size={16} color={colors.errorText} />
              )}
              <Text className="ml-2 font-outfit-semibold text-sm text-errorText">
                Delete spot
              </Text>
            </FeedbackPressable>
          </View>
        ) : canShowRemoval ? (
          <View className="mt-3 flex-row items-start gap-2">
            <View className="min-w-0 flex-1 items-center">
              <FeedbackPressable
                haptic="selection"
                onPress={onReportProblem}
                className="min-h-10 w-full items-center justify-center rounded-xl bg-surface-soft py-2"
                accessibilityRole="button"
                accessibilityLabel={`Report a problem with ${spot.name}`}
              >
                <Feather name="alert-circle" size={16} color={colors.ink} />
              </FeedbackPressable>
              <Text
                numberOfLines={2}
                className="mt-1 text-center font-outfit-semibold text-[11px] text-ink"
              >
                Report
              </Text>
            </View>
            <View className="min-w-0 flex-1 items-center">
              {wasReported ? (
                <View
                  className="min-h-10 w-full items-center justify-center rounded-xl bg-surface-soft py-2"
                  accessibilityRole="text"
                  accessibilityLabel="Removal request submitted"
                >
                  <Feather name="flag" size={16} color={colors.muted} />
                </View>
              ) : (
                <FeedbackPressable
                  haptic="selection"
                  onPress={onRequestRemoval}
                  className="min-h-10 w-full items-center justify-center rounded-xl bg-surface-soft py-2"
                  accessibilityRole="button"
                  accessibilityLabel={`Request removal of ${spot.name}`}
                >
                  <Feather name="flag" size={16} color={colors.ink} />
                </FeedbackPressable>
              )}
              <Text
                numberOfLines={2}
                className={`mt-1 text-center font-outfit-semibold text-[11px] ${
                  wasReported ? 'text-muted' : 'text-ink'
                }`}
              >
                {wasReported ? 'Sent' : 'Remove'}
              </Text>
            </View>
            {onBlockCreator && spot.creatorUserId ? (
              <View className="min-w-0 flex-1 items-center">
                <FeedbackPressable
                  haptic="selection"
                  onPress={onBlockCreator}
                  className="min-h-10 w-full items-center justify-center rounded-xl bg-surface-soft py-2"
                  accessibilityRole="button"
                  accessibilityLabel={
                    spot.creatorUsername
                      ? `Block user @${spot.creatorUsername}`
                      : 'Block this user'
                  }
                >
                  <Feather name="eye-off" size={16} color={colors.ink} />
                </FeedbackPressable>
                <Text
                  numberOfLines={2}
                  className="mt-1 text-center font-outfit-semibold text-[11px] text-ink"
                >
                  Block user
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
    </>
  );
}
