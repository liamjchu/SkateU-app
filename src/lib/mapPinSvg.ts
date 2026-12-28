import { colors, svgHex } from '../constants/colors';
import type { SpotKind } from '../types/spot';

const STREET_PIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24"><path d="M12 22s7-6.4 7-12a7 7 0 1 0-14 0c0 5.6 7 12 7 12z" fill="${colors.accent}" stroke="${colors.brand}" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.5" fill="${colors.white}"/></svg>`;

const SKATEPARK_PIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24"><path d="M12 22s7-6.4 7-12a7 7 0 1 0-14 0c0 5.6 7 12 7 12z" fill="${colors.white}" stroke="${colors.brand}" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.5" fill="${colors.accent}"/></svg>`;

export type MapPinKind = SpotKind;

export function pinSvgForKind(kind: MapPinKind | null | undefined): string {
  return kind === 'skatepark' ? SKATEPARK_PIN_SVG : STREET_PIN_SVG;
}

export function pinDataUriForKind(kind: MapPinKind | null | undefined): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(pinSvgForKind(kind))}`;
}

/** URL-encoded hex helpers for environments that need %23 fills. */
export function pinSvgEncodedFills(kind: MapPinKind | null | undefined): string {
  const fill =
    kind === 'skatepark' ? svgHex(colors.white) : svgHex(colors.accent);
  const center =
    kind === 'skatepark' ? svgHex(colors.accent) : svgHex(colors.white);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24"><path d="M12 22s7-6.4 7-12a7 7 0 1 0-14 0c0 5.6 7 12 7 12z" fill="${fill}" stroke="${svgHex(colors.brand)}" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.5" fill="${center}"/></svg>`;
}
