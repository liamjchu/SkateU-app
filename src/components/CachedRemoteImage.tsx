import { Feather } from '@expo/vector-icons';
import { Image, type ImageProps } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { colors } from '../constants/colors';
import {
  remoteImageUri,
  type RemoteImageSize,
} from '../lib/remoteImageUrl';

// Soft gray blurhash matching surface-soft so first paint feels instant.
const PLACEHOLDER_BLURHASH = 'L6PZfSi_.AyE_3t7t7R**0o#DgR4';

type CachedRemoteImageProps = {
  uri: string;
  className?: string;
  style?: ImageProps['style'];
  contentFit?: ImageProps['contentFit'];
  priority?: ImageProps['priority'];
  accessible?: boolean;
  /** Prefer companion thumbs for small UI; falls back to the full file. */
  size?: RemoteImageSize;
};

export default function CachedRemoteImage({
  uri,
  className,
  style,
  contentFit = 'cover',
  priority = 'normal',
  accessible = false,
  size = 'full',
}: CachedRemoteImageProps) {
  const preferredUri = remoteImageUri(uri, size);
  const [activeUri, setActiveUri] = useState(preferredUri);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    setActiveUri(preferredUri);
    setStatus('loading');
  }, [preferredUri]);

  return (
    <View className={`overflow-hidden ${className ?? ''}`} style={style}>
      <Image
        source={{ uri: activeUri }}
        recyclingKey={activeUri}
        style={StyleSheet.absoluteFill}
        contentFit={contentFit}
        cachePolicy="memory-disk"
        priority={priority}
        accessible={accessible}
        placeholder={{ blurhash: PLACEHOLDER_BLURHASH }}
        placeholderContentFit="cover"
        transition={180}
        onLoad={() => setStatus('ready')}
        onError={() => {
          if (activeUri !== uri) {
            setActiveUri(uri);
            setStatus('loading');
            return;
          }
          setStatus('error');
        }}
        onDisplay={() => setStatus('ready')}
      />
      {status === 'ready' ? null : (
        <View className="absolute inset-0 z-10 items-center justify-center bg-surface-soft">
          {status === 'error' ? (
            <Feather name="image" size={22} color={colors.muted} />
          ) : (
            <ActivityIndicator
              color={colors.accent}
              accessibilityLabel="Loading photo"
            />
          )}
        </View>
      )}
    </View>
  );
}
