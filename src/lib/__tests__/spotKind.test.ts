import {
  canContributeSkateparkPhotos,
  isRecentFeedEligibleSpot,
  isSkateparkSpot,
  isSystemSkatepark,
  parseSpotKind,
  SKATEPARK_ATTRIBUTION,
  spotCreatorFallback,
} from '../spotKind';

describe('parseSpotKind', () => {
  it('maps skatepark and defaults everything else to street', () => {
    expect(parseSpotKind('skatepark')).toBe('skatepark');
    expect(parseSpotKind('street')).toBe('street');
    expect(parseSpotKind(null)).toBe('street');
    expect(parseSpotKind(undefined)).toBe('street');
    expect(parseSpotKind('other')).toBe('street');
  });
});

describe('canContributeSkateparkPhotos', () => {
  it('allows OSM / system skateparks with open photo slots', () => {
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
        kind: 'skatepark',
        source: 'osm',
        creatorUserId: 'user-1',
        imageCount: 2,
      })
    ).toBe(true);
  });

  it('blocks street spots, full galleries, and owned non-osm parks', () => {
    expect(isSkateparkSpot('street')).toBe(false);
    expect(
      canContributeSkateparkPhotos({
        kind: 'street',
        source: null,
        creatorUserId: null,
        imageCount: 0,
      })
    ).toBe(false);
    expect(
      canContributeSkateparkPhotos({
        kind: 'skatepark',
        source: 'osm',
        creatorUserId: null,
        imageCount: 3,
      })
    ).toBe(false);
    expect(
      canContributeSkateparkPhotos({
        kind: 'skatepark',
        source: null,
        creatorUserId: 'user-1',
        imageCount: 0,
      })
    ).toBe(false);
  });
});

describe('system skatepark attribution', () => {
  it('labels OSM / ownerless parks as Skateparks', () => {
    expect(
      isSystemSkatepark({
        kind: 'skatepark',
        source: 'osm',
        creatorUserId: null,
      })
    ).toBe(true);
    expect(
      spotCreatorFallback(
        { kind: 'skatepark', source: 'osm', creatorUserId: null },
        'Deleted User'
      )
    ).toBe(SKATEPARK_ATTRIBUTION);
    expect(
      spotCreatorFallback(
        { kind: 'street', source: null, creatorUserId: null },
        'Deleted User'
      )
    ).toBe('Deleted User');
  });
});

describe('isRecentFeedEligibleSpot', () => {
  it('keeps street spots and only skateparks with photo + description', () => {
    expect(
      isRecentFeedEligibleSpot({
        kind: 'street',
        description: '',
        image_urls: [],
      })
    ).toBe(true);
    expect(
      isRecentFeedEligibleSpot({
        kind: 'skatepark',
        description: 'Tip from a skater',
        image_urls: ['https://cdn.test/park.jpg'],
      })
    ).toBe(true);
    expect(
      isRecentFeedEligibleSpot({
        kind: 'skatepark',
        description: 'Tip from a skater',
        image_urls: [],
      })
    ).toBe(false);
    expect(
      isRecentFeedEligibleSpot({
        kind: 'skatepark',
        description: '   ',
        imageUris: ['https://cdn.test/park.jpg'],
      })
    ).toBe(false);
  });
});
