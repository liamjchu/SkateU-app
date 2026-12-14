export type RemoteImageSize = 'thumb' | 'card' | 'full';

const SPOT_IMAGES_PUBLIC = '/storage/v1/object/public/spot-images/';

/**
 * Companion object key for a resized spot image.
 * `school/id@1600.jpg` → `school/id@480.jpg`.
 * Legacy keys without the size marker return null (no thumb was uploaded).
 */
export function companionThumbObjectKey(objectKey: string): string | null {
  const match = /^(.*\/)?([^/]+)@1600\.(jpe?g|png|webp)$/i.exec(objectKey);
  if (!match) {
    return null;
  }

  const folder = match[1] ?? '';
  const baseName = match[2];
  return `${folder}${baseName}@480.jpg`;
}

/**
 * Derives the uploaded thumb URL from a full spot-images public URL.
 * Only works for new uploads that use the `@1600` / `@480` naming.
 */
export function spotThumbUri(fullUri: string): string | null {
  try {
    const url = new URL(fullUri);
    if (!url.pathname.includes(SPOT_IMAGES_PUBLIC)) {
      return null;
    }

    const match = /^(.*\/)([^/]+)@1600\.(jpe?g|png|webp)$/i.exec(url.pathname);
    if (!match) {
      return null;
    }

    url.pathname = `${match[1]}${match[2]}@480.jpg`;
    return url.toString();
  } catch {
    return null;
  }
}

/** Prefer a smaller companion thumb for list/card UI; fall back to the full URL. */
export function remoteImageUri(
  uri: string,
  size: RemoteImageSize = 'full'
): string {
  if (size === 'full' || uri.length === 0) {
    return uri;
  }

  return spotThumbUri(uri) ?? uri;
}

export function expandSpotImageUrlsForDelete(urls: string[]): string[] {
  const expanded = new Set<string>();
  for (const url of urls) {
    if (url.length === 0) {
      continue;
    }
    expanded.add(url);
    const thumb = spotThumbUri(url);
    if (thumb) {
      expanded.add(thumb);
    }
  }
  return [...expanded];
}
