import { colors, svgHex } from '../colors';
import images from '../images';

describe('svgHex', () => {
  it('percent-encodes the hash for SVG fills', () => {
    expect(svgHex(colors.brand)).toBe('%232A2224');
    expect(svgHex('#E67A90')).toBe('%23E67A90');
  });
});

describe('images', () => {
  it('exposes the shared lockup and marker assets', () => {
    expect(images.brandLockupCentered).toBeDefined();
    expect(images.brandLockup).toBeDefined();
    expect(images.brandLockupOnLight).toBeDefined();
    expect(images.markerShadow.uri).toContain('marker-shadow.png');
  });

  it('exposes a picture for every product tour slide', () => {
    expect(images.productTour.welcome).toBeDefined();
    expect(images.productTour.findSpots).toBeDefined();
    expect(images.productTour.useSpot).toBeDefined();
    expect(images.productTour.addSpot).toBeDefined();
    expect(images.productTour.xpRanks).toBeDefined();
    expect(images.productTour.keepExploring).toBeDefined();
  });
});
