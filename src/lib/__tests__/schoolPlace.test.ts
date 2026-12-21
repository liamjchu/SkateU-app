import { formatSchoolPlace } from '../schoolPlace';

describe('formatSchoolPlace', () => {
  it('formats US locations as city and state', () => {
    expect(formatSchoolPlace('Providence', 'RI', 'US')).toBe('Providence, RI');
    expect(formatSchoolPlace('Providence', 'RI')).toBe('Providence, RI');
  });

  it('formats non-US locations with country code', () => {
    expect(formatSchoolPlace('Tokyo', '', 'JP')).toBe('Tokyo, JP');
    expect(formatSchoolPlace('Oxford', 'Oxfordshire', 'GB')).toBe(
      'Oxford, Oxfordshire, GB'
    );
  });

  it('handles missing pieces', () => {
    expect(formatSchoolPlace('Austin', '', 'US')).toBe('Austin');
    expect(formatSchoolPlace('', 'TX', 'US')).toBe('TX');
  });
});
