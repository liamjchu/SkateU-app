import { colors } from '../../constants/colors';
import {
  SKATEPARK_PIN_IMAGE_ID,
  SPOT_PINS_LAYER_ID,
  SPOT_SKATEPARK_PINS_LAYER_ID,
  SPOTS_SOURCE_ID,
  STREET_PIN_IMAGE_ID,
  getCampusMapSpotLayersScript,
} from '../campusMapSpotLayers';

describe('getCampusMapSpotLayersScript', () => {
  const script = getCampusMapSpotLayersScript({
    streetPinDataUri: 'data:image/svg+xml,street',
    skateparkPinDataUri: 'data:image/svg+xml,park',
  });

  it('draws street and skatepark pins on separate GPU layers', () => {
    expect(script).toContain(JSON.stringify(SPOTS_SOURCE_ID));
    expect(script).toContain(SPOT_PINS_LAYER_ID);
    expect(script).toContain(SPOT_SKATEPARK_PINS_LAYER_ID);
    expect(script).toContain(STREET_PIN_IMAGE_ID);
    expect(script).toContain(SKATEPARK_PIN_IMAGE_ID);
    expect(script).toContain("kindFilter(kind, window.selectedSpotId || null)");
    expect(script).toContain("'skatepark'");
    expect(script).toContain('window.renderSpots');
    expect(script).toContain('window.appendSpots');
    expect(script).toContain('window._skateuSpotData || []).concat(next)');
    expect(script).toContain('setData');
    expect(script).toContain('icon-allow-overlap');
    expect(script).toContain('rasterizePinImage');
    expect(script).toContain('shadowBlur');
    expect(script).not.toContain('skateu-pin-shadow');
    expect(script).not.toContain('ellipse');
    expect(script).toContain(JSON.stringify(colors.white));
    expect(script).toContain(JSON.stringify(colors.accent));
    expect(script).not.toContain('cluster: true');
    expect(script).not.toContain("['match'");
    expect(script).not.toContain('spotsData.forEach');
  });

  it('keeps a single selected overlay pin and restores layers after a style reload', () => {
    expect(script).toContain('window.syncSelectedSpotMarker');
    expect(script).toContain('window.applySpotSelectionPaint');
    expect(script).toContain("window.map.on('style.load'");
    expect(script).toContain('window.raiseSpotLayers');
    expect(script).toContain('style.load retries the pin layers');
    expect(script).toContain('} catch (_layerError) {}');
    expect(script).not.toContain('getClusterExpansionZoom');
    expect(script).toContain("window.selectSpot(null)");
    expect(script).not.toContain('unpkg.com/leaflet');
  });
});
