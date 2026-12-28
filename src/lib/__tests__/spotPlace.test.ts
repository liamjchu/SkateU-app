import {
  formatSpotPlaceLabel,
  normalizeSpotCountryCode,
  spotPlaceFromGeocode,
} from '../spotPlace';

describe('formatSpotPlaceLabel', () => {
  it('formats US city + state code', () => {
    expect(
      formatSpotPlaceLabel({
        city: 'Austin',
        region: 'TX',
        country: 'United States',
        isoCountryCode: 'US',
      })
    ).toBe('Austin, TX');
    expect(
      formatSpotPlaceLabel({
        city: 'Providence',
        region: 'Rhode Island',
        isoCountryCode: 'US',
      })
    ).toBe('Providence, RI');
  });

  it('formats international city + country', () => {
    expect(
      formatSpotPlaceLabel({
        city: 'Berlin',
        region: 'Berlin',
        country: 'Germany',
        isoCountryCode: 'DE',
      })
    ).toBe('Berlin, Germany');
  });

  it('falls back gracefully', () => {
    expect(formatSpotPlaceLabel({ country: 'Canada' })).toBe('Canada');
    expect(formatSpotPlaceLabel({})).toBe('');
  });
});

describe('spotPlaceFromGeocode', () => {
  it('builds a label from expo location fields', () => {
    expect(
      spotPlaceFromGeocode({
        city: 'Toronto',
        region: 'Ontario',
        country: 'Canada',
        isoCountryCode: 'CA',
      })
    ).toMatchObject({
      city: 'Toronto',
      label: 'Toronto, Canada',
    });
  });

  it('returns null when nothing usable is present', () => {
    expect(spotPlaceFromGeocode({})).toBeNull();
  });
});

describe('normalizeSpotCountryCode', () => {
  it('prefers an ISO country code', () => {
    expect(
      normalizeSpotCountryCode({
        country: 'Germany',
        isoCountryCode: 'de',
      })
    ).toBe('DE');
  });

  it('maps United States names and USPS states to US', () => {
    expect(normalizeSpotCountryCode({ country: 'United States' })).toBe('US');
    expect(normalizeSpotCountryCode({ state: 'CA' })).toBe('US');
  });
});
