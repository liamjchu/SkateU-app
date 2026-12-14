import { Image } from 'react-native';
import type { SpotImageAsset } from '../types/spot';
import { getExpoImageManipulator } from './expoImageManipulator';

export const SPOT_IMAGE_MAX_EDGE = 1600;
export const SPOT_THUMB_MAX_EDGE = 480;
export const AVATAR_IMAGE_MAX_EDGE = 720;

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (error) => reject(error)
    );
  });
}

function passthroughAsset(uri: string, fileName = 'photo.jpg'): SpotImageAsset {
  return {
    uri,
    fileName,
    mimeType: 'image/jpeg',
  };
}

/**
 * Downscales so the longer edge is at most `maxEdge`, then re-encodes as JPEG.
 * Used before upload so list and detail views are not shipping multi‑MB phone
 * originals. Falls back to the original URI when ImageManipulator is unavailable
 * (e.g. stale native build).
 */
export async function prepareUploadImage(
  uri: string,
  maxEdge: number,
  compress = 0.72
): Promise<SpotImageAsset> {
  const ImageManipulator = getExpoImageManipulator();
  if (!ImageManipulator) {
    return passthroughAsset(uri);
  }

  const actions: import('expo-image-manipulator').Action[] = [];

  try {
    const { width, height } = await getImageSize(uri);
    if (
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0 &&
      (width > maxEdge || height > maxEdge)
    ) {
      if (width >= height) {
        actions.push({ resize: { width: maxEdge } });
      } else {
        actions.push({ resize: { height: maxEdge } });
      }
    }
  } catch {
    // If dimensions are unavailable, still re-encode at the target quality.
  }

  const result = await ImageManipulator.manipulateAsync(uri, actions, {
    compress,
    format: ImageManipulator.SaveFormat.JPEG,
  });

  return {
    uri: result.uri,
    fileName: 'photo.jpg',
    mimeType: 'image/jpeg',
  };
}

export async function prepareSpotUploadImages(
  uri: string
): Promise<{ full: SpotImageAsset; thumb: SpotImageAsset }> {
  const full = await prepareUploadImage(uri, SPOT_IMAGE_MAX_EDGE, 0.72);
  const thumb = await prepareUploadImage(full.uri, SPOT_THUMB_MAX_EDGE, 0.65);
  return {
    full,
    thumb: {
      ...thumb,
      fileName: 'photo.thumb.jpg',
    },
  };
}
