import {
  approximateViewportBoundsFromCenter,
  boundsQueryString,
  isSearchableViewport,
  mapViewportBoundsFilter,
  padMapViewportBounds,
  parseMapViewportBounds,
  shouldOfferSearchThisArea,
  viewportForCamera,
} from '../mapSpotsBounds';

describe('parseMapViewportBounds', () => {
  it('parses a valid box', () => {
    const params = new URLSearchParams(
      'minLat=30&maxLat=31&minLng=-98&maxLng=-97'
    );
    expect(parseMapViewportBounds(params)).toEqual({
      minLat: 30,
      maxLat: 31,
      minLng: -98,
      maxLng: -97,
    });
  });

  it('returns null when a corner is missing or inverted', () => {
    expect(
      parseMapViewportBounds(new URLSearchParams('minLat=30&maxLat=31'))
    ).toBeNull();
    expect(
      parseMapViewportBounds(
        new URLSearchParams('minLat=31&maxLat=30&minLng=-98&maxLng=-97')
      )
    ).toBeNull();
  });
});

describe('isSearchableViewport', () => {
  it('accepts a campus view and rejects a globe', () => {
    expect(
      isSearchableViewport({
        minLat: 33.6,
        maxLat: 33.8,
        minLng: -118.1,
        maxLng: -117.9,
      })
    ).toBe(true);
    expect(
      isSearchableViewport({
        minLat: -85,
        maxLat: 85,
        minLng: -180,
        maxLng: 180,
      })
    ).toBe(false);
  });
});

describe('viewportForCamera', () => {
  it('replaces a globe report with a box around the camera', () => {
    const box = viewportForCamera(
      { minLat: -85, maxLat: 85, minLng: -180, maxLng: 180 },
      33.7,
      -118
    );
    expect(box).not.toBeNull();
    expect(box!.minLat).toBeGreaterThan(33);
    expect(box!.maxLat).toBeLessThan(34);
    expect(isSearchableViewport(box!)).toBe(true);
  });
});

describe('mapViewportBoundsFilter', () => {
  it('builds a PostgREST and-filter', () => {
    expect(
      mapViewportBoundsFilter({
        minLat: 30.1,
        maxLat: 30.2,
        minLng: -97.8,
        maxLng: -97.7,
      })
    ).toBe(
      '(latitude.gte.30.100000,latitude.lte.30.200000,longitude.gte.-97.800000,longitude.lte.-97.700000)'
    );
  });
});

describe('padMapViewportBounds', () => {
  it('expands the box', () => {
    const padded = padMapViewportBounds({
      minLat: 30,
      maxLat: 31,
      minLng: -98,
      maxLng: -97,
    });
    expect(padded.minLat).toBeLessThan(30);
    expect(padded.maxLat).toBeGreaterThan(31);
    expect(padded.minLng).toBeLessThan(-98);
    expect(padded.maxLng).toBeGreaterThan(-97);
  });
});

describe('approximateViewportBoundsFromCenter', () => {
  it('builds a box around a valid center', () => {
    const box = approximateViewportBoundsFromCenter(40.0, -105.0, 0.02);
    expect(box).toEqual({
      minLat: 39.98,
      maxLat: 40.02,
      minLng: expect.any(Number),
      maxLng: expect.any(Number),
    });
    expect(box!.minLng).toBeLessThan(-105);
    expect(box!.maxLng).toBeGreaterThan(-105);
  });

  it('returns null for invalid coordinates', () => {
    expect(approximateViewportBoundsFromCenter(Number.NaN, -105)).toBeNull();
    expect(approximateViewportBoundsFromCenter(91, -105)).toBeNull();
  });
});

describe('shouldOfferSearchThisArea', () => {
  const loaded = {
    minLat: 30,
    maxLat: 31,
    minLng: -98,
    maxLng: -97,
  };

  it('offers search when nothing has been loaded yet', () => {
    expect(shouldOfferSearchThisArea(null, loaded)).toBe(true);
  });

  it('hides the button for a tiny pan', () => {
    expect(
      shouldOfferSearchThisArea(loaded, {
        minLat: 30.05,
        maxLat: 31.05,
        minLng: -97.95,
        maxLng: -96.95,
      })
    ).toBe(false);
  });

  it('shows the button after a large pan', () => {
    expect(
      shouldOfferSearchThisArea(loaded, {
        minLat: 32,
        maxLat: 33,
        minLng: -98,
        maxLng: -97,
      })
    ).toBe(true);
  });
});

describe('boundsQueryString', () => {
  it('serializes corners for the API', () => {
    expect(
      boundsQueryString({
        minLat: 30,
        maxLat: 31,
        minLng: -98,
        maxLng: -97,
      })
    ).toBe('minLat=30.000000&maxLat=31.000000&minLng=-98.000000&maxLng=-97.000000');
  });
});
