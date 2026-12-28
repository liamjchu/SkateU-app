import { getExpoLocation } from './expoLocation';
import { normalizeUsStateCode, parseClientUsStateCode } from './usStateCode';

export type SpotPlaceParts = {
  city: string;
  /** USPS code for US, or region/admin area name elsewhere. */
  region: string;
  country: string;
  isoCountryCode: string | null;
};

export type SpotPlaceLabel = SpotPlaceParts & {
  /** Display label, e.g. "Austin, TX" or "Berlin, Germany". */
  label: string;
};

const MAX_PLACE_PART = 80;

function cleanPart(value: string | null | undefined): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_PLACE_PART);
}

const ISO_COUNTRY_CODE = /^[A-Z]{2}$/;

/**
 * Normalize a reverse-geocode country to an ISO 3166-1 alpha-2 code.
 * US spots can also be inferred from a USPS state.
 */
export function normalizeSpotCountryCode(options: {
  country?: string | null;
  isoCountryCode?: string | null;
  state?: string | null;
}): string | null {
  const iso = cleanPart(options.isoCountryCode).toUpperCase();
  if (ISO_COUNTRY_CODE.test(iso)) {
    return iso;
  }

  const country = cleanPart(options.country);
  const countryUpper = country.toUpperCase();
  if (ISO_COUNTRY_CODE.test(countryUpper)) {
    return countryUpper;
  }

  const countryLower = country.toLowerCase();
  if (
    countryLower === 'united states' ||
    countryLower === 'united states of america' ||
    countryLower === 'usa'
  ) {
    return 'US';
  }

  if (
    parseClientUsStateCode(options.state) ||
    normalizeUsStateCode(options.state)
  ) {
    return 'US';
  }

  return null;
}

/**
 * Build a short place label for pins with no nearby campus.
 * US → "City, ST"; elsewhere → "City, Country" (or region when city missing).
 */
export function formatSpotPlaceLabel(parts: {
  city?: string | null;
  region?: string | null;
  country?: string | null;
  isoCountryCode?: string | null;
}): string {
  const city = cleanPart(parts.city);
  const region = cleanPart(parts.region);
  const country = cleanPart(parts.country);
  const iso = cleanPart(parts.isoCountryCode).toUpperCase();
  const isUs = iso === 'US' || country.toLowerCase() === 'united states';

  if (isUs) {
    const stateCode = normalizeUsStateCode(region) ?? (region.length === 2 ? region.toUpperCase() : '');
    if (city && stateCode) {
      return `${city}, ${stateCode}`;
    }
    if (city) {
      return city;
    }
    if (stateCode) {
      return stateCode;
    }
  }

  if (city && country) {
    return `${city}, ${country}`;
  }
  if (city && region) {
    return `${city}, ${region}`;
  }
  if (city) {
    return city;
  }
  if (region && country && region.toLowerCase() !== country.toLowerCase()) {
    return `${region}, ${country}`;
  }
  if (region) {
    return region;
  }
  if (country) {
    return country;
  }
  return '';
}

export function spotPlaceFromGeocode(place: {
  city?: string | null;
  district?: string | null;
  subregion?: string | null;
  region?: string | null;
  country?: string | null;
  isoCountryCode?: string | null;
  name?: string | null;
}): SpotPlaceLabel | null {
  const city =
    cleanPart(place.city) ||
    cleanPart(place.district) ||
    cleanPart(place.subregion) ||
    cleanPart(place.name);
  const rawRegion = cleanPart(place.region);
  const iso = cleanPart(place.isoCountryCode).toUpperCase() || null;
  const country = cleanPart(place.country);
  const isUs = iso === 'US' || country.toLowerCase() === 'united states';
  const region = isUs
    ? normalizeUsStateCode(rawRegion) ?? rawRegion
    : rawRegion;

  const label = formatSpotPlaceLabel({
    city,
    region,
    country,
    isoCountryCode: iso,
  });
  if (!label) {
    return null;
  }

  return {
    city,
    region,
    country,
    isoCountryCode: iso,
    label,
  };
}

/** Reverse-geocode lat/lng to a town/region place label. */
export async function resolveSpotPlaceFromCoordinates(
  latitude: number,
  longitude: number
): Promise<SpotPlaceLabel | null> {
  const Location = getExpoLocation();
  if (!Location) {
    return null;
  }

  try {
    const places = await Location.reverseGeocodeAsync({ latitude, longitude });
    const place = places[0];
    if (!place) {
      return null;
    }
    return spotPlaceFromGeocode(place);
  } catch {
    return null;
  }
}
