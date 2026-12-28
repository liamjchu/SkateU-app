import { Image } from 'expo-image';
import {
  remoteImageUri,
  type RemoteImageSize,
} from './remoteImageUrl';

export function prefetchRemoteImages(
  uris: Array<string | null | undefined>,
  size: RemoteImageSize = 'card'
): void {
  const unique = [
    ...new Set(
      uris
        .filter((uri): uri is string => typeof uri === 'string' && uri.length > 0)
        .map((uri) => remoteImageUri(uri, size))
    ),
  ];

  if (unique.length === 0) {
    return;
  }

  void Image.prefetch(unique, 'memory-disk');
}

export function prefetchAvatarImages(
  uris: Array<string | null | undefined>
): void {
  const unique = [
    ...new Set(
      uris.filter((uri): uri is string => typeof uri === 'string' && uri.length > 0)
    ),
  ];

  if (unique.length === 0) {
    return;
  }

  void Image.prefetch(unique, 'memory-disk');
}
