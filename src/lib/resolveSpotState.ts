import { getExpoLocation } from './expoLocation';
import { normalizeUsStateCode } from './usStateCode';

/**
 * Reverse-geocode lat/lng to a normalized USPS state code. Returns null when
 * location services are unavailable or the place is outside the US map.
 */
export async function resolveSpotStateFromCoordinates(
  latitude: number,
  longitude: number
): Promise<string | null> {
  const Location = getExpoLocation();
  if (!Location) {
    return null;
  }

  try {
    const places = await Location.reverseGeocodeAsync({ latitude, longitude });
    const region = places[0]?.region ?? places[0]?.isoCountryCode;
    // Prefer region; some platforms put the state abbreviation in region.
    const fromRegion = normalizeUsStateCode(places[0]?.region ?? null);
    if (fromRegion) {
      return fromRegion;
    }
    return normalizeUsStateCode(typeof region === 'string' ? region : null);
  } catch {
    return null;
  }
}
