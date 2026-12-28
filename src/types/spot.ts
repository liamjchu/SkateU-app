import type { XpRank } from './xp'

export type SpotKind = 'street' | 'skatepark'

export type Spot = {
  id: string
  name: string
  description: string
  latitude: number
  longitude: number
  imageUris: string[]
  city: string
  state: string
  // street = user street spots; skatepark = dedicated park (often OSM).
  kind: SpotKind
  // Import provenance (e.g. osm). Null/undefined for user-created spots.
  source?: string | null
  // The name of the school this spot belongs to. Empty string when unknown.
  schoolName: string
  schoolId?: string
  // The creator's public username, or null when the profile has no username
  // yet or the creator's account was deleted.
  creatorUsername: string | null
  // The creator's user id, or null when the account was deleted.
  creatorUserId?: string | null
  // Moderated SkateU avatar URL, or null when the creator has none or the
  // account was deleted.
  creatorAvatarUrl: string | null
  // Rank inferred from the creator's live XP. Absent when the creator row is
  // missing (deleted account).
  creatorRank?: XpRank
  // ISO timestamp of when the spot was created. Empty string when unknown.
  createdAt: string
  // ISO timestamp of the spot's last edit. Equals createdAt until edited.
  // Empty string when unknown.
  updatedAt: string
  // Total number of users who currently like this spot.
  likeCount?: number
  // Whether the current authenticated user likes this spot.
  likedByUser?: boolean
  // Total comments on this spot, including one-level replies.
  commentCount?: number
}

export type SpotImageAsset = {
  uri: string
  fileName?: string
  mimeType?: string
}

export type SpotMediaItem =
  | { kind: 'existing'; uri: string }
  | { kind: 'new'; asset: SpotImageAsset }

export type NewSpotInput = {
  /** Empty when no campus is within range; server labels by town/region. */
  schoolId: string
  name: string
  description: string
  latitude: number
  longitude: number
  images: SpotImageAsset[]
  /** Town/city from reverse geocode (required when schoolId is empty). */
  city?: string | null
  /** Region/state from reverse geocode. */
  state?: string | null
  /** Country name from reverse geocode (non-US place labels). */
  country?: string | null
  /** ISO 3166-1 alpha-2 country code from reverse geocode. */
  isoCountryCode?: string | null
}

export type UpdateSpotInput = {
  name: string
  description: string
  latitude: number
  longitude: number
  // Ordered photos after the edit. When omitted, the existing photos are kept.
  media?: SpotMediaItem[]
}
