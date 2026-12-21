import type { SpotKind } from '../types/spot';

/** Public label for system / OSM skateparks with no real creator profile. */
export const SKATEPARK_ATTRIBUTION = 'Skateparks';

export function parseSpotKind(value: unknown): SpotKind {
  return value === 'skatepark' ? 'skatepark' : 'street';
}

export function isSkateparkSpot(kind: SpotKind | null | undefined): boolean {
  return kind === 'skatepark';
}

/** OSM / system parks (no user owner), shown as "Skateparks" in the UI. */
export function isSystemSkatepark(input: {
  kind?: SpotKind | null;
  source?: string | null;
  creatorUserId?: string | null;
}): boolean {
  if (!isSkateparkSpot(input.kind)) {
    return false;
  }
  return input.creatorUserId == null || input.source === 'osm';
}

export function spotCreatorFallback(
  input: {
    kind?: SpotKind | null;
    source?: string | null;
    creatorUserId?: string | null;
  },
  defaultFallback: string
): string {
  return isSystemSkatepark(input) ? SKATEPARK_ATTRIBUTION : defaultFallback;
}

/**
 * Home / recent feed: street spots always; skateparks only after a photo and
 * a non-empty description have been added.
 */
export function isRecentFeedEligibleSpot(input: {
  kind?: unknown;
  description?: string | null;
  imageUris?: string[] | null;
  image_urls?: string[] | null;
}): boolean {
  if (parseSpotKind(input.kind) !== 'skatepark') {
    return true;
  }

  const images = input.imageUris ?? input.image_urls ?? [];
  const hasPhoto = images.some(
    (uri) => typeof uri === 'string' && uri.trim().length > 0
  );
  const hasDescription = (input.description ?? '').trim().length > 0;
  return hasPhoto && hasDescription;
}

/** True when any logged-in user may contribute photos (system / OSM parks). */
export function canContributeSkateparkPhotos(input: {
  kind: SpotKind | null | undefined;
  source?: string | null;
  creatorUserId?: string | null;
  imageCount: number;
}): boolean {
  if (!isSkateparkSpot(input.kind)) {
    return false;
  }
  if (input.imageCount >= 3) {
    return false;
  }
  return (
    input.creatorUserId == null ||
    input.source === 'osm'
  );
}
