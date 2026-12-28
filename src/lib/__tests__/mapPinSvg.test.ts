import { colors } from '../../constants/colors';
import { pinDataUriForKind, pinSvgForKind } from '../mapPinSvg';

describe('mapPinSvg', () => {
  it('uses rose fill for street pins and white fill for skateparks', () => {
    const street = pinSvgForKind('street');
    const park = pinSvgForKind('skatepark');

    expect(street).toContain(`fill="${colors.accent}"`);
    expect(street).toContain(`fill="${colors.white}"`);
    expect(park).toContain(`fill="${colors.white}"`);
    expect(park).toContain(`fill="${colors.accent}"`);
    expect(pinDataUriForKind('skatepark')).toMatch(/^data:image\/svg\+xml/);
    expect(street).toContain('width="100"');
    expect(park).toContain('height="100"');
  });
});
