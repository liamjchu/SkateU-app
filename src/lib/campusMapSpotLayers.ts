import { colors } from '../constants/colors';
import {
  PIN_OPACITY_DIMMED,
  PIN_SCALE_DIMMED,
} from './campusMapPins';

export const SPOTS_SOURCE_ID = 'spots';
export const SPOT_CLUSTERS_LAYER_ID = 'spot-clusters';
export const SPOT_CLUSTER_COUNT_LAYER_ID = 'spot-cluster-count';
export const SPOT_PINS_LAYER_ID = 'spot-pins';
export const STREET_PIN_IMAGE_ID = 'skateu-street-pin';
export const SKATEPARK_PIN_IMAGE_ID = 'skateu-skatepark-pin';

/** Keep clusters through the default campus zoom so dense pins stay cheap to pan. */
export const SPOT_CLUSTER_MAX_ZOOM = 16;
export const SPOT_CLUSTER_RADIUS = 56;
export const SPOT_PIN_ICON_SIZE = 1;

type SpotLayerScriptOptions = {
  streetPinDataUri: string;
  skateparkPinDataUri: string;
};

/**
 * WebView script: draw spots as MapLibre GeoJSON layers instead of one DOM
 * marker per pin. Hundreds of HTML markers make pan/zoom crawl in a WebView.
 */
export function getCampusMapSpotLayersScript({
  streetPinDataUri,
  skateparkPinDataUri,
}: SpotLayerScriptOptions): string {
  return `
        (function () {
          var SPOTS_SOURCE_ID = ${JSON.stringify(SPOTS_SOURCE_ID)};
          var SPOT_CLUSTERS_LAYER_ID = ${JSON.stringify(SPOT_CLUSTERS_LAYER_ID)};
          var SPOT_CLUSTER_COUNT_LAYER_ID = ${JSON.stringify(SPOT_CLUSTER_COUNT_LAYER_ID)};
          var SPOT_PINS_LAYER_ID = ${JSON.stringify(SPOT_PINS_LAYER_ID)};
          var STREET_PIN_IMAGE_ID = ${JSON.stringify(STREET_PIN_IMAGE_ID)};
          var SKATEPARK_PIN_IMAGE_ID = ${JSON.stringify(SKATEPARK_PIN_IMAGE_ID)};
          var STREET_PIN_URI = ${JSON.stringify(streetPinDataUri)};
          var SKATEPARK_PIN_URI = ${JSON.stringify(skateparkPinDataUri)};
          var CLUSTER_MAX_ZOOM = ${SPOT_CLUSTER_MAX_ZOOM};
          var CLUSTER_RADIUS = ${SPOT_CLUSTER_RADIUS};
          var PIN_ICON_SIZE = ${SPOT_PIN_ICON_SIZE};
          var PIN_OPACITY_DIMMED = ${PIN_OPACITY_DIMMED};
          var PIN_SCALE_DIMMED = ${PIN_SCALE_DIMMED};
          var CLUSTER_COLOR = ${JSON.stringify(colors.accent)};
          var CLUSTER_STROKE = ${JSON.stringify(colors.brand)};
          var CLUSTER_TEXT = ${JSON.stringify(colors.brand)};

          window.markers = window.markers || {};
          window._skateuSpotData = window._skateuSpotData || [];
          window._skateuSpotIndex = window._skateuSpotIndex || {};
          var spotsLayerGeneration = 0;
          var selectedOverlay = null;
          var selectedOverlayId = null;

          function emptyCollection() {
            return { type: 'FeatureCollection', features: [] };
          }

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

          function loadPinImage(imageId, uri, done) {
            if (!window.map) {
              done();
              return;
            }
            if (window.map.hasImage && window.map.hasImage(imageId)) {
              done();
              return;
            }
            var img = new Image();
            img.onload = function () {
              try {
                var canvas = document.createElement('canvas');
                canvas.width = 100;
                canvas.height = 100;
                var ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(img, 0, 0, 100, 100);
                  if (!window.map.hasImage(imageId)) {
                    window.map.addImage(imageId, ctx.getImageData(0, 0, 100, 100), {
                      pixelRatio: 2,
                    });
                  }
                }
              } catch (_imageError) {}
              done();
            };
            img.onerror = function () {
              done();
            };
            img.src = uri;
          }

          function styleHasGlyphs() {
            try {
              var style = window.map && window.map.getStyle && window.map.getStyle();
              return !!(style && style.glyphs);
            } catch (_styleError) {
              return false;
            }
          }

          function unclusteredPinFilter(selectedId) {
            var filter = ['!', ['has', 'point_count']];
            if (!selectedId) {
              return filter;
            }
            return ['all', filter, ['!=', ['get', 'id'], selectedId]];
          }

          function pinHtmlForKind(kind) {
            var pinSvg = kind === 'skatepark' ? SKATEPARK_PIN_URI : STREET_PIN_URI;
            return '<img class="skateu-pin-shadow" alt="" width="41" height="41" draggable="false" src="https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png" /><span class="skateu-pin-scale"><img class="skateu-pin-img" alt="" width="50" height="50" draggable="false" src="' + pinSvg + '" /></span>';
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
            setTimeout(function () { window._skateuPinLock = false; }, 280);
            if (window.selectSpot) {
              window.selectSpot(spotId, { pop: true });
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

          window.raiseSpotLayers = function () {
            if (!window.map || typeof window.map.moveLayer !== 'function') {
              return;
            }
            [
              SPOT_CLUSTERS_LAYER_ID,
              SPOT_CLUSTER_COUNT_LAYER_ID,
              SPOT_PINS_LAYER_ID,
            ].forEach(function (layerId) {
              if (window.map.getLayer(layerId)) {
                window.map.moveLayer(layerId);
              }
            });
          };

          window.applySpotSelectionPaint = function (selectedId) {
            if (!window.map || !window.map.getLayer(SPOT_PINS_LAYER_ID)) {
              return;
            }
            window.map.setFilter(SPOT_PINS_LAYER_ID, unclusteredPinFilter(selectedId));
            window.map.setPaintProperty(
              SPOT_PINS_LAYER_ID,
              'icon-opacity',
              selectedId ? PIN_OPACITY_DIMMED : 1
            );
            window.map.setLayoutProperty(
              SPOT_PINS_LAYER_ID,
              'icon-size',
              selectedId ? PIN_ICON_SIZE * PIN_SCALE_DIMMED : PIN_ICON_SIZE
            );
          };

          function bindSpotClicks() {
            if (!window.map || window._skateuSpotClicksBound) {
              return;
            }
            window._skateuSpotClicksBound = true;
            window.map.on('click', SPOT_PINS_LAYER_ID, function (event) {
              var feature = event.features && event.features[0];
              var spotId = feature && feature.properties && feature.properties.id;
              if (!spotId) return;
              if (event.originalEvent) {
                event.originalEvent.stopPropagation();
              }
              handleSpotActivate(String(spotId));
            });
            window.map.on('click', SPOT_CLUSTERS_LAYER_ID, function (event) {
              var feature = event.features && event.features[0];
              if (!feature || !window.map.getSource(SPOTS_SOURCE_ID)) return;
              var clusterId = feature.properties && feature.properties.cluster_id;
              var coordinates = feature.geometry && feature.geometry.coordinates;
              if (clusterId == null || !coordinates) return;
              var source = window.map.getSource(SPOTS_SOURCE_ID);
              var expand = source.getClusterExpansionZoom(clusterId);
              var flyToCluster = function (zoom) {
                window.map.easeTo({
                  center: coordinates,
                  zoom: zoom,
                });
              };
              if (expand && typeof expand.then === 'function') {
                expand.then(flyToCluster).catch(function () {});
                return;
              }
              source.getClusterExpansionZoom(clusterId, function (error, zoom) {
                if (!error && typeof zoom === 'number') {
                  flyToCluster(zoom);
                }
              });
            });
          }

          function addSpotLayers() {
            if (!window.map || window.map.getSource(SPOTS_SOURCE_ID)) {
              return;
            }
            window.map.addSource(SPOTS_SOURCE_ID, {
              type: 'geojson',
              data: spotsToGeoJson(window._skateuSpotData),
              cluster: true,
              clusterMaxZoom: CLUSTER_MAX_ZOOM,
              clusterRadius: CLUSTER_RADIUS,
            });
            window.map.addLayer({
              id: SPOT_CLUSTERS_LAYER_ID,
              type: 'circle',
              source: SPOTS_SOURCE_ID,
              filter: ['has', 'point_count'],
              paint: {
                'circle-color': CLUSTER_COLOR,
                'circle-radius': [
                  'step',
                  ['get', 'point_count'],
                  16,
                  10,
                  20,
                  25,
                  24,
                ],
                'circle-stroke-width': 2,
                'circle-stroke-color': CLUSTER_STROKE,
              },
            });
            if (styleHasGlyphs()) {
              window.map.addLayer({
                id: SPOT_CLUSTER_COUNT_LAYER_ID,
                type: 'symbol',
                source: SPOTS_SOURCE_ID,
                filter: ['has', 'point_count'],
                layout: {
                  'text-field': ['get', 'point_count_abbreviated'],
                  'text-font': ['Noto Sans Bold'],
                  'text-size': 12,
                },
                paint: {
                  'text-color': CLUSTER_TEXT,
                },
              });
            }
            window.map.addLayer({
              id: SPOT_PINS_LAYER_ID,
              type: 'symbol',
              source: SPOTS_SOURCE_ID,
              filter: unclusteredPinFilter(window.selectedSpotId || null),
              layout: {
                'icon-image': [
                  'match',
                  ['get', 'kind'],
                  'skatepark',
                  SKATEPARK_PIN_IMAGE_ID,
                  STREET_PIN_IMAGE_ID,
                ],
                'icon-size': PIN_ICON_SIZE,
                'icon-anchor': 'bottom',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              },
              paint: {
                'icon-opacity': window.selectedSpotId ? PIN_OPACITY_DIMMED : 1,
              },
            });
            bindSpotClicks();
            window.applySpotSelectionPaint(window.selectedSpotId || null);
            if (window.selectedSpotId) {
              window.syncSelectedSpotMarker(window.selectedSpotId);
            }
            window.raiseSpotLayers();
          }

          window.ensureSpotLayers = function () {
            if (!window.map) return;
            var generation = ++spotsLayerGeneration;
            var pending = 2;
            var finish = function () {
              pending -= 1;
              if (pending > 0 || generation !== spotsLayerGeneration) {
                return;
              }
              try {
                addSpotLayers();
                var source = window.map.getSource(SPOTS_SOURCE_ID);
                if (source && typeof source.setData === 'function') {
                  source.setData(spotsToGeoJson(window._skateuSpotData));
                }
              } catch (_layerError) {}
            };
            loadPinImage(STREET_PIN_IMAGE_ID, STREET_PIN_URI, finish);
            loadPinImage(SKATEPARK_PIN_IMAGE_ID, SKATEPARK_PIN_URI, finish);
            window.raiseSpotLayers();
          };

          window.renderSpots = function (spotsData) {
            window._skateuSpotData = Array.isArray(spotsData) ? spotsData : [];
            spotsToGeoJson(window._skateuSpotData);
            if (!window.map) return;
            var source = window.map.getSource(SPOTS_SOURCE_ID);
            if (!source) {
              window.ensureSpotLayers();
              return;
            }
            source.setData(spotsToGeoJson(window._skateuSpotData));
            if (window.selectedSpotId && window.selectSpot) {
              window.selectSpot(window.selectedSpotId, { pop: false });
            }
          };

          if (window.map && typeof window.map.on === 'function') {
            window.map.on('style.load', function () {
              window.ensureSpotLayers();
            });
          }
          window.ensureSpotLayers();
        })();
`;
}
