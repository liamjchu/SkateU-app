const US_STATE_NAME_TO_CODE: Record<string, string> = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
};

const US_STATE_CODES = new Set(Object.values(US_STATE_NAME_TO_CODE));

/**
 * Normalize a reverse-geocode region / state string to an uppercase 2-letter
 * USPS code. Returns null when the value cannot be mapped.
 */
export function normalizeUsStateCode(region: string | null | undefined): string | null {
  if (typeof region !== 'string') {
    return null;
  }

  const trimmed = region.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const upper = trimmed.toUpperCase();
  if (upper.length === 2 && US_STATE_CODES.has(upper)) {
    return upper;
  }

  const fromName = US_STATE_NAME_TO_CODE[trimmed.toLowerCase()];
  return fromName ?? null;
}

/**
 * Prefer a client-supplied 2-letter code; otherwise null.
 */
export function parseClientUsStateCode(
  value: string | null | undefined
): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const upper = value.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && US_STATE_CODES.has(upper)) {
    return upper;
  }
  return null;
}
