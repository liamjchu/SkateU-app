/**
 * @jest-environment node
 */

import { canContributeSkateparkPhotos } from '../../../lib/spotKind';
import { parsePendingSpotEdit } from '../spots+api';

describe('skatepark photo contribution helpers', () => {
  it('parses contribution metadata on pending edits', () => {
    const parsed = parsePendingSpotEdit({
      name: 'Burnside',
      description: '',
      latitude: 45.5,
      longitude: -122.6,
      image_urls: ['https://cdn.example/a.jpg'],
      contributed_by_user_id: 'user-1',
      previous_image_count: 0,
    });

    expect(parsed).toEqual({
      name: 'Burnside',
      description: '',
      latitude: 45.5,
      longitude: -122.6,
      image_urls: ['https://cdn.example/a.jpg'],
      contributed_by_user_id: 'user-1',
      previous_image_count: 0,
    });
  });

  it('gates contribute eligibility the same way the API does', () => {
    expect(
      canContributeSkateparkPhotos({
        kind: 'skatepark',
        source: 'osm',
        creatorUserId: null,
        imageCount: 0,
      })
    ).toBe(true);
    expect(
      canContributeSkateparkPhotos({
        kind: 'street',
        source: null,
        creatorUserId: null,
        imageCount: 0,
      })
    ).toBe(false);
  });
});
