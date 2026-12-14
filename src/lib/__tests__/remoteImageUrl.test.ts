import {
  companionThumbObjectKey,
  expandSpotImageUrlsForDelete,
  remoteImageUri,
  spotThumbUri,
} from '../remoteImageUrl';

describe('remoteImageUrl', () => {
  const full =
    'https://project.supabase.co/storage/v1/object/public/spot-images/school1/abc@1600.jpg';
  const thumb =
    'https://project.supabase.co/storage/v1/object/public/spot-images/school1/abc@480.jpg';
  const legacy =
    'https://project.supabase.co/storage/v1/object/public/spot-images/school1/abc.jpg';

  it('builds companion thumb object keys for sized uploads', () => {
    expect(companionThumbObjectKey('school1/abc@1600.jpg')).toBe(
      'school1/abc@480.jpg'
    );
    expect(companionThumbObjectKey('school1/abc@1600.PNG')).toBe(
      'school1/abc@480.jpg'
    );
    expect(companionThumbObjectKey('school1/abc.jpg')).toBeNull();
  });

  it('derives thumb URLs only for @1600 spot objects', () => {
    expect(spotThumbUri(full)).toBe(thumb);
    expect(spotThumbUri(legacy)).toBeNull();
    expect(spotThumbUri(thumb)).toBeNull();
    expect(
      spotThumbUri(
        'https://project.supabase.co/storage/v1/object/public/avatars/u1/a.jpg'
      )
    ).toBeNull();
  });

  it('picks the thumb for card and thumb sizes', () => {
    expect(remoteImageUri(full, 'full')).toBe(full);
    expect(remoteImageUri(full, 'card')).toBe(thumb);
    expect(remoteImageUri(full, 'thumb')).toBe(thumb);
    expect(remoteImageUri(legacy, 'card')).toBe(legacy);
  });

  it('expands delete lists with companion thumbs', () => {
    expect(expandSpotImageUrlsForDelete([full])).toEqual(
      expect.arrayContaining([full, thumb])
    );
    expect(expandSpotImageUrlsForDelete([full])).toHaveLength(2);
    expect(expandSpotImageUrlsForDelete([legacy])).toEqual([legacy]);
  });
});
