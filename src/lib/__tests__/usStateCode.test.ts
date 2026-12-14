import {
  normalizeUsStateCode,
  parseClientUsStateCode,
} from '../usStateCode';

describe('normalizeUsStateCode', () => {
  it('accepts uppercase 2-letter codes', () => {
    expect(normalizeUsStateCode('NY')).toBe('NY');
    expect(normalizeUsStateCode('ca')).toBe('CA');
  });

  it('maps full state names', () => {
    expect(normalizeUsStateCode('New York')).toBe('NY');
    expect(normalizeUsStateCode('California')).toBe('CA');
    expect(normalizeUsStateCode('District of Columbia')).toBe('DC');
  });

  it('returns null for unknown or empty values', () => {
    expect(normalizeUsStateCode('')).toBeNull();
    expect(normalizeUsStateCode('   ')).toBeNull();
    expect(normalizeUsStateCode(null)).toBeNull();
    expect(normalizeUsStateCode(undefined)).toBeNull();
    expect(normalizeUsStateCode('Ontario')).toBeNull();
    expect(normalizeUsStateCode('XX')).toBeNull();
  });
});

describe('parseClientUsStateCode', () => {
  it('only accepts valid 2-letter USPS codes', () => {
    expect(parseClientUsStateCode('tx')).toBe('TX');
    expect(parseClientUsStateCode(' Texas ')).toBeNull();
    expect(parseClientUsStateCode('ZZ')).toBeNull();
  });
});
