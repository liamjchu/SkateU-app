import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { View } from 'react-native';
import { colors } from '../constants/colors';
import { displayableAvatarUrl } from '../lib/avatarUrl';
import {
  XP_PRO_RING_COLORS,
  XP_RANK_RING_COLORS,
  avatarOuterSize,
  type XpRank,
} from '../lib/xpRank';

type ProfileAvatarProps = {
  uri?: string | null;
  size: number;
  iconSize?: number;
  rank?: XpRank | null;
};

/**
 * Rank color is a filled disc behind the photo.
 * SVG gradients and borderWidth rings were crashing iOS 26 on the Profile tab.
 */
function RankRing({ size, rank }: { size: number; rank: XpRank }) {
  const outer = avatarOuterSize(size);
  const ringColor =
    rank === 'pro' ? XP_PRO_RING_COLORS[0] : XP_RANK_RING_COLORS[rank];

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: outer,
        height: outer,
        borderRadius: outer / 2,
        backgroundColor: ringColor,
      }}
    />
  );
}

export default function ProfileAvatar({
  uri,
  size,
  iconSize,
  rank = null,
}: ProfileAvatarProps) {
  const displayUri = displayableAvatarUrl(uri);
  const glyphSize = iconSize ?? Math.max(12, Math.round(size * 0.45));
  const radius = size / 2;
  const showRing = rank != null;
  const outer = showRing ? avatarOuterSize(size) : size;

  return (
    <View
      className="items-center justify-center"
      style={{ width: outer, height: outer }}
    >
      {showRing && rank ? <RankRing size={size} rank={rank} /> : null}
      <View
        className="items-center justify-center bg-accent"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
        }}
      >
        {displayUri ? (
          <Image
            source={{ uri: displayUri }}
            recyclingKey={displayUri}
            cachePolicy="memory-disk"
            allowDownscaling
            contentFit="cover"
            style={{ width: size, height: size, borderRadius: radius }}
            accessible={false}
          />
        ) : (
          <Feather name="user" size={glyphSize} color={colors.brand} />
        )}
      </View>
    </View>
  );
}
