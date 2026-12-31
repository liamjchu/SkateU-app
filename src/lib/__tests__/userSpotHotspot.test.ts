import { densestUserSpotHotspot } from '../userSpotHotspot';

describe('densestUserSpotHotspot', () => {
  it('returns null when there are no usable points', () => {
    expect(densestUserSpotHotspot([])).toBeNull();
    expect(
      densestUserSpotHotspot([{ latitude: Number.NaN, longitude: -71 }])
    ).toBeNull();
  });

  it('picks the tight cluster with the most user spots', () => {
    const hotspot = densestUserSpotHotspot([
      { latitude: 41.826, longitude: -71.402 },
      { latitude: 41.827, longitude: -71.401 },
      { latitude: 41.825, longitude: -71.403 },
      { latitude: 34.05, longitude: -118.25 },
      { latitude: 34.051, longitude: -118.251 },
    ]);

    expect(hotspot?.count).toBe(3);
    expect(hotspot?.latitude).toBeCloseTo(41.826, 3);
    expect(hotspot?.longitude).toBeCloseTo(-71.402, 3);
  });
});
