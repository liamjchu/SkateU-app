import { colors } from '../constants/colors';
import { PIN_OPACITY_DIMMED } from './campusMapPins';

export const SPOTS_SOURCE_ID = 'spots';
export const SPOT_PINS_LAYER_ID = 'spot-pins';
export const SPOT_SKATEPARK_PINS_LAYER_ID = 'spot-skatepark-pins';
export const STREET_PIN_IMAGE_ID = 'skateu-street-pin';
export const SKATEPARK_PIN_IMAGE_ID = 'skateu-skatepark-pin';

export const SPOT_PIN_ICON_SIZE = 1;

const PIN_PATH =
  'M12 22s7-6.4 7-12a7 7 0 1 0-14 0c0 5.6 7 12 7 12z';

type SpotLayerScriptOptions = {
  streetPinDataUri: string;
  skateparkPinDataUri: string;
};

/**
 * WebView script: draw every spot as a MapLibre symbol layer. GPU icons stay
 * cheap to pan, so hundreds of pins can sit on screen without DOM markers.
 * Street and skatepark pins use separate layers and canvas-drawn icons so
 * skateparks stay white even when SVG match styling is unreliable.
 */
export function getCampusMapSpotLayersScript({
  streetPinDataUri,
  skateparkPinDataUri,
}: SpotLayerScriptOptions): string {
  return `
        (function () {
          var SPOTS_SOURCE_ID = ${JSON.stringify(SPOTS_SOURCE_ID)};
          var SPOT_PINS_LAYER_ID = ${JSON.stringify(SPOT_PINS_LAYER_ID)};
          var SPOT_SKATEPARK_PINS_LAYER_ID = ${JSON.stringify(SPOT_SKATEPARK_PINS_LAYER_ID)};
          var STREET_PIN_IMAGE_ID = ${JSON.stringify(STREET_PIN_IMAGE_ID)};
          var SKATEPARK_PIN_IMAGE_ID = ${JSON.stringify(SKATEPARK_PIN_IMAGE_ID)};
          var STREET_PIN_URI = ${JSON.stringify(streetPinDataUri)};
          var SKATEPARK_PIN_URI = ${JSON.stringify(skateparkPinDataUri)};
          var PIN_ICON_SIZE = ${SPOT_PIN_ICON_SIZE};
          var PIN_OPACITY_DIMMED = ${PIN_OPACITY_DIMMED};
          var PIN_PATH = ${JSON.stringify(PIN_PATH)};
          var PIN_PINK = ${JSON.stringify(colors.accent)};
          var PIN_WHITE = ${JSON.stringify(colors.white)};
          var PIN_STROKE = ${JSON.stringify(colors.brand)};

          window.markers = window.markers || {};
          window._skateuSpotData = window._skateuSpotData || [];
          window._skateuSpotIndex = window._skateuSpotIndex || {};
          var selectedOverlay = null;
          var selectedOverlayId = null;

          function spotsToGeoJson(spotsData) {
            var features = [];
            var index = {};
            (spotsData || []).forEach(function (spot) {
              if (!spot || spot.kind === 'draft' || (spot.id && String(spot.id).indexOf('draft:') === 0)) {
                return;
              }
              if (!isFinite(spot.latitude) || !isFinite(spot.longitude)) {
                return;
              }
              var id = String(spot.id);
              index[id] = spot;
              features.push({
                type: 'Feature',
                properties: {
                  id: id,
                  kind: spot.kind === 'skatepark' ? 'skatepark' : 'street',
                  name: spot.name || '',
                },
                geometry: {
                  type: 'Point',
                  coordinates: [spot.longitude, spot.latitude],
                },
              });
            });
            window._skateuSpotIndex = index;
            return { type: 'FeatureCollection', features: features };
          }

          function rasterizePinImage(kind) {
            var canvas = document.createElement('canvas');
            canvas.width = 100;
            canvas.height = 108;
            var ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.clearRect(0, 0, 100, 108);
            ctx.save();
            ctx.shadowColor = 'rgba(28, 23, 24, 0.45)';
            ctx.shadowBlur = 4;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 2;
            ctx.scale(100 / 24, 100 / 24);
            var fill = kind === 'skatepark' ? PIN_WHITE : PIN_PINK;
            var center = kind === 'skatepark' ? PIN_PINK : PIN_WHITE;
            if (typeof Path2D === 'function') {
              var path = new Path2D(PIN_PATH);
              ctx.fillStyle = fill;
              ctx.fill(path);
              ctx.lineJoin = 'round';
              ctx.strokeStyle = PIN_STROKE;
              ctx.lineWidth = 1.5;
              ctx.stroke(path);
            }
            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
            ctx.beginPath();
            ctx.arc(12, 10, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = center;
            ctx.fill();
            ctx.restore();
            return ctx.getImageData(0, 0, 100, 108);
          }

          function addRasterPinImage(imageId, kind) {
            if (!window.map) return;
            try {
              if (window.map.hasImage && window.map.hasImage(imageId)) return;
              var imageData = rasterizePinImage(kind);
              if (!imageData) return;
              window.map.addImage(imageId, imageData, { pixelRatio: 2 });
            } catch (_imageError) {}
          }

          function ensurePinImages() {
            addRasterPinImage(STREET_PIN_IMAGE_ID, 'street');
            addRasterPinImage(SKATEPARK_PIN_IMAGE_ID, 'skatepark');
          }

          function pinIconSize() {
            return [
              'interpolate',
              ['linear'],
              ['zoom'],
              7, PIN_ICON_SIZE * 0.42,
              11, PIN_ICON_SIZE * 0.62,
              14, PIN_ICON_SIZE * 0.82,
              16, PIN_ICON_SIZE
            ];
          }

          function kindFilter(kind, selectedId) {
            var filter = ['==', ['to-string', ['get', 'kind']], kind];
            if (!selectedId) {
              return filter;
            }
            return ['all', filter, ['!=', ['to-string', ['get', 'id']], selectedId]];
          }

          function pinHtmlForKind(kind) {
            var pinSvg = kind === 'skatepark' ? SKATEPARK_PIN_URI : STREET_PIN_URI;
            return '<span class="skateu-pin-scale"><img class="skateu-pin-img" alt="" width="50" height="50" draggable="false" src="' + pinSvg + '" /></span>';
          }

          function postMarkerPress(spotId) {
            if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
              window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'MARKER_PRESS',
                id: spotId,
              }));
            }
          }

          function handleSpotActivate(spotId) {
            if (!spotId) return;
            if (window._skateuPinLock) return;
            window._skateuPinLock = true;
            setTimeout(function () { window._skateuPinLock = false; }, 80);
            if (window.selectSpot) {
              if (String(window.selectedSpotId || '') === String(spotId)) {
                window.selectSpot(null);
              } else {
                window.selectSpot(spotId, { pop: true });
              }
            }
            postMarkerPress(spotId);
          }

          function removeSelectedOverlay() {
            if (selectedOverlay && typeof selectedOverlay.remove === 'function') {
              selectedOverlay.remove();
            }
            if (selectedOverlayId && window.markers) {
              delete window.markers[selectedOverlayId];
            }
            selectedOverlay = null;
            selectedOverlayId = null;
          }

          window.syncSelectedSpotMarker = function (spotId) {
            if (!spotId) {
              removeSelectedOverlay();
              return;
            }
            var spot = window._skateuSpotIndex[spotId];
            if (!spot) {
              removeSelectedOverlay();
              return;
            }
            if (selectedOverlay && selectedOverlayId === spotId) {
              if (typeof selectedOverlay.setLngLat === 'function') {
                selectedOverlay.setLngLat([spot.longitude, spot.latitude]);
              }
              return;
            }
            removeSelectedOverlay();
            if (!window.map || typeof maplibregl === 'undefined') {
              return;
            }
            var el = document.createElement('div');
            el.className = 'skateu-pin';
            el.innerHTML = pinHtmlForKind(spot.kind);
            el.addEventListener('click', function (event) {
              event.stopPropagation();
              if (event.stopImmediatePropagation) {
                event.stopImmediatePropagation();
              }
              handleSpotActivate(spotId);
            });
            selectedOverlay = new maplibregl.Marker({
              element: el,
              anchor: 'bottom',
            })
              .setLngLat([spot.longitude, spot.latitude])
              .addTo(window.map);
            selectedOverlayId = spotId;
            window.markers[spotId] = selectedOverlay;
          };

          function eachPinLayer(callback) {
            [SPOT_PINS_LAYER_ID, SPOT_SKATEPARK_PINS_LAYER_ID].forEach(function (layerId) {
              if (window.map && window.map.getLayer(layerId)) {
                callback(layerId);
              }
            });
          }

          window.raiseSpotLayers = function () {
            if (!window.map || typeof window.map.moveLayer !== 'function') {
              return;
            }
            try {
              eachPinLayer(function (layerId) {
                window.map.moveLayer(layerId);
              });
            } catch (_raiseError) {}
          };

          window.applySpotSelectionPaint = function (selectedId) {
            if (!window.map) return;
            try {
              eachPinLayer(function (layerId) {
                var kind = layerId === SPOT_SKATEPARK_PINS_LAYER_ID ? 'skatepark' : 'street';
                window.map.setFilter(layerId, kindFilter(kind, selectedId));
                window.map.setPaintProperty(
                  layerId,
                  'icon-opacity',
                  selectedId ? PIN_OPACITY_DIMMED : 1
                );
              });
            } catch (_paintError) {}
          };

          function bindLayerClicks(layerId) {
            window.map.on('click', layerId, function (event) {
              var feature = event.features && event.features[0];
              var spotId = feature && feature.properties && feature.properties.id;
              if (!spotId) return;
              if (event.originalEvent) {
                event.originalEvent.stopPropagation();
              }
              handleSpotActivate(String(spotId));
            });
          }

          function bindSpotClicks() {
            if (!window.map || window._skateuSpotClicksBound) {
              return;
            }
            window._skateuSpotClicksBound = true;
            bindLayerClicks(SPOT_PINS_LAYER_ID);
            bindLayerClicks(SPOT_SKATEPARK_PINS_LAYER_ID);
          }

          function addKindLayer(layerId, imageId, kind) {
            if (window.map.getLayer(layerId)) {
              return;
            }
            window.map.addLayer({
              id: layerId,
              type: 'symbol',
              source: SPOTS_SOURCE_ID,
              filter: kindFilter(kind, window.selectedSpotId || null),
              layout: {
                'icon-image': imageId,
                'icon-size': pinIconSize(),
                'icon-anchor': 'bottom',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              },
              paint: {
                'icon-opacity': window.selectedSpotId ? PIN_OPACITY_DIMMED : 1,
              },
            });
          }

          function addSpotLayers() {
            if (!window.map) {
              return;
            }
            ensurePinImages();
            if (!window.map.getSource(SPOTS_SOURCE_ID)) {
              window.map.addSource(SPOTS_SOURCE_ID, {
                type: 'geojson',
                data: spotsToGeoJson(window._skateuSpotData),
              });
            }
            addKindLayer(SPOT_PINS_LAYER_ID, STREET_PIN_IMAGE_ID, 'street');
            addKindLayer(
              SPOT_SKATEPARK_PINS_LAYER_ID,
              SKATEPARK_PIN_IMAGE_ID,
              'skatepark'
            );
            bindSpotClicks();
            window.applySpotSelectionPaint(window.selectedSpotId || null);
            if (window.selectedSpotId) {
              window.syncSelectedSpotMarker(window.selectedSpotId);
            }
            window.raiseSpotLayers();
          }

          window.ensureSpotLayers = function () {
            if (!window.map) return;
            // MapLibre throws "Style is not done loading" for getSource/addLayer
            // until the current style finishes. Catch that here so map init can
            // still post WEBVIEW_READY; style.load retries the pin layers.
            try {
              addSpotLayers();
              var source = window.map.getSource(SPOTS_SOURCE_ID);
              if (source && typeof source.setData === 'function') {
                source.setData(spotsToGeoJson(window._skateuSpotData));
              }
              window.raiseSpotLayers();
              if (typeof window.setupUserLocationLayers === 'function') {
                window.setupUserLocationLayers();
              }
            } catch (_layerError) {}
          };

          window.renderSpots = function (spotsData) {
            window._skateuSpotData = Array.isArray(spotsData) ? spotsData : [];
            spotsToGeoJson(window._skateuSpotData);
            if (!window.map) return;
            try {
              var source = window.map.getSource(SPOTS_SOURCE_ID);
              if (!source) {
                window.ensureSpotLayers();
                return;
              }
              source.setData(spotsToGeoJson(window._skateuSpotData));
              if (window.selectedSpotId && window.selectSpot) {
                window.selectSpot(window.selectedSpotId, { pop: false });
              }
            } catch (_renderError) {
              window.ensureSpotLayers();
            }
          };

          window.appendSpots = function (spotsData) {
            var next = Array.isArray(spotsData) ? spotsData : [];
            window._skateuSpotData = (window._skateuSpotData || []).concat(next);
          };

          if (window.map && typeof window.map.on === 'function') {
            window.map.on('style.load', function () {
              window._skateuSpotClicksBound = false;
              window.ensureSpotLayers();
            });
            window.map.on('styleimagemissing', function (event) {
              var imageId = event && event.id;
              if (imageId === STREET_PIN_IMAGE_ID) {
                addRasterPinImage(STREET_PIN_IMAGE_ID, 'street');
              }
              if (imageId === SKATEPARK_PIN_IMAGE_ID) {
                addRasterPinImage(SKATEPARK_PIN_IMAGE_ID, 'skatepark');
              }
            });
          }
          window.ensureSpotLayers();
        })();
`;
}
