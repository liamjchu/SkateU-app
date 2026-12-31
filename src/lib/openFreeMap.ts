export const MAPLIBRE_CSS_URL =
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
export const MAPLIBRE_JS_URL =
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
export const MAPLIBRE_JS_FALLBACK_URL =
  'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js';
// WKWebView html-string pages need a real https origin or CDN <script src> never runs.
export const MAP_WEBVIEW_BASE_URL = 'https://unpkg.com';
export const OPENFREEMAP_STYLE_URL =
  'https://tiles.openfreemap.org/styles/liberty';
export const ESRI_SATELLITE_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export const STREET_MAX_ZOOM = 20;
export const SATELLITE_MAX_ZOOM = 19;
export const DEFAULT_MAP_ZOOM = 15.5;

export type OpenFreeMapLayer = 'default' | 'satellite';

type CreateMapLibreMapOptions = {
  latitude: number;
  longitude: number;
  layer: OpenFreeMapLayer;
  zoom?: number;
};

/** Minimal style so the map canvas + markers work when tile CDNs are offline. */
export const OFFLINE_MAP_STYLE_JSON = JSON.stringify({
  version: 8,
  name: 'SkateU Offline Base',
  sources: {},
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#1C1718' },
    },
  ],
});

// Critical MapLibre layout CSS inlined so the WebView does not depend on the
// CSS CDN for marker positioning when the OS has a cached JS bundle.
const MAPLIBRE_CRITICAL_CSS = `
    .maplibregl-map{position:relative;width:100%;height:100%;}
    .maplibregl-canvas-container{position:absolute;inset:0;}
    .maplibregl-canvas{position:absolute;left:0;top:0;}
    .maplibregl-ctrl-attrib{display:none;}
    .maplibregl-marker{position:absolute;top:0;left:0;will-change:transform;}
`;

export function getMapLibreHeadTags(): string {
  return `
    <style>${MAPLIBRE_CRITICAL_CSS}</style>`;
}

export const MAPLIBRE_SCRIPT_PLACEHOLDER = '__SKATEU_MAPLIBRE_SCRIPT__';

export function getInlineMapLibreScript(mapLibreJs: string): string {
  if (mapLibreJs.length === 0) {
    return '';
  }

  return `<script>${mapLibreJs}</script>`;
}

export function insertInlineMapLibreScript(
  html: string,
  mapLibreJs: string
): string {
  return html.replace(
    MAPLIBRE_SCRIPT_PLACEHOLDER,
    getInlineMapLibreScript(mapLibreJs)
  );
}

export function getMapLibreLoaderScript(): string {
  return `
        window.loadMapLibre = function (onReady) {
          if (typeof onReady !== 'function') return;
          if (typeof maplibregl !== 'undefined') {
            onReady();
            return;
          }

          var urls = ['${MAPLIBRE_JS_URL}', '${MAPLIBRE_JS_FALLBACK_URL}'];
          var loadNext = function (index) {
            if (index >= urls.length) {
              if (window.postToNative) {
                window.postToNative({
                  type: 'CONSOLE_ERROR',
                  message: 'Couldn’t load the map library.',
                });
              }
              return;
            }
            var script = document.createElement('script');
            script.src = urls[index];
            // Help WKWebView keep a disk-cached copy for later offline opens.
            script.crossOrigin = 'anonymous';
            script.onload = function () {
              if (typeof maplibregl === 'undefined') {
                loadNext(index + 1);
                return;
              }
              onReady();
            };
            script.onerror = function () {
              loadNext(index + 1);
            };
            document.head.appendChild(script);
          };
          loadNext(0);
        };
`;
}

export function getMapLibreBaseCss(): string {
  return `
    .maplibregl-ctrl-attrib { display: none; }
    .maplibregl-canvas { outline: none; }
    .maplibregl-marker { background: none; border: none; }
    #map.tiles-degraded .maplibregl-canvas { filter: none; }`;
}

export function getCreateMapLibreMapScript({
  latitude,
  longitude,
  layer,
  zoom = DEFAULT_MAP_ZOOM,
}: CreateMapLibreMapOptions): string {
  return `
        window.postToNative = window.postToNative || function (message) {
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify(message));
          }
        };

        var mapElement = document.getElementById('map');
        window.currentLayer = '${layer}' === 'satellite' ? 'satellite' : 'default';
        if (mapElement) {
          mapElement.classList.toggle('satellite', window.currentLayer === 'satellite');
        }

        // Start on an offline-safe empty style so markers still render when
        // OpenFreeMap/Esri are unreachable; upgrade to the live style when possible.
        window.map = new maplibregl.Map({
          container: 'map',
          style: ${OFFLINE_MAP_STYLE_JSON},
          center: [${longitude}, ${latitude}],
          zoom: ${zoom},
          minZoom: 2,
          maxZoom: ${STREET_MAX_ZOOM},
          pitch: 0,
          maxPitch: 0,
          attributionControl: false,
          dragRotate: true,
          pitchWithRotate: false,
          touchPitch: false,
        });

        window._skateuTilesDegraded = false;
        window.map.on('error', function () {
          if (!window._skateuTilesDegraded) {
            window._skateuTilesDegraded = true;
            if (mapElement) {
              mapElement.classList.add('tiles-degraded');
            }
            window.postToNative({
              type: 'TILE_DEGRADED',
              message: 'Map tiles unavailable. Showing pins on a blank map.',
            });
          }
          window.postToNative({
            type: 'TILE_ERROR',
            message: 'Map tiles could not be loaded.',
          });
        });

        window.onMapReady = function (fn) {
          if (!window.map || typeof fn !== 'function') return;
          var ready = false;
          var run = function () {
            if (ready) return;
            ready = true;
            fn();
          };
          // style.load is enough to add pin layers. map.load waits on tiles.
          if (window.map.isStyleLoaded && window.map.isStyleLoaded()) {
            run();
            return;
          }
          window.map.once('style.load', run);
          window.map.once('load', run);
        };

        window.ensureSatelliteOverlay = function () {
          if (!window.map || window.map.getSource('satellite')) return;
          window.map.addSource('satellite', {
            type: 'raster',
            tiles: ['${ESRI_SATELLITE_TILE_URL}'],
            tileSize: 256,
            maxzoom: ${SATELLITE_MAX_ZOOM},
          });
          window.map.addLayer({
            id: 'satellite',
            type: 'raster',
            source: 'satellite',
            layout: {
              visibility: window.currentLayer === 'satellite' ? 'visible' : 'none',
            },
          });
          if (typeof window.raiseSpotLayers === 'function') {
            window.raiseSpotLayers();
          }
        };

        window.setMapLayer = function (selectedLayerName) {
          if (
            !window.map ||
            (selectedLayerName !== 'default' && selectedLayerName !== 'satellite')
          ) {
            return;
          }

          window.currentLayer = selectedLayerName;
          if (mapElement) {
            mapElement.classList.toggle('satellite', selectedLayerName === 'satellite');
          }
          if (window.map.getSource && window.map.getSource('satellite')) {
            window.map.setLayoutProperty(
              'satellite',
              'visibility',
              selectedLayerName === 'satellite' ? 'visible' : 'none'
            );
          }

          var layerToggleButton = document.getElementById('layer-toggle');
          if (layerToggleButton) {
            var isSatellite = selectedLayerName === 'satellite';
            layerToggleButton.setAttribute('aria-pressed', String(isSatellite));
            layerToggleButton.setAttribute(
              'aria-label',
              isSatellite
                ? 'Switch location map to standard map'
                : 'Switch location map to satellite map'
            );
          }

          window.postToNative({
            type: 'LAYER_TOGGLED',
            layer: selectedLayerName,
          });
        };

        window.toggleLayer = function () {
          window.setMapLayer(
            window.currentLayer === 'default' ? 'satellite' : 'default'
          );
        };

        window.currentBearing = function () {
          if (!window.map || typeof window.map.getBearing !== 'function') return 0;
          var bearing = window.map.getBearing();
          if (!isFinite(bearing)) return 0;
          return ((bearing % 360) + 360) % 360;
        };

        window.resetMapNorth = function () {
          if (!window.map || typeof window.map.easeTo !== 'function') return;
          window.map.easeTo({ bearing: 0, pitch: 0 });
        };

        var bearingFrame = null;
        var lastBearingPost = 0;
        window.postMapBearing = function () {
          window.postToNative({
            type: 'BEARING_CHANGED',
            bearing: window.currentBearing(),
          });
        };
        window.scheduleMapBearingPost = function () {
          if (bearingFrame) return;
          bearingFrame = requestAnimationFrame(function () {
            bearingFrame = null;
            var now = Date.now();
            if (now - lastBearingPost < 80) return;
            lastBearingPost = now;
            window.postMapBearing();
          });
        };

        window.map.on('rotate', window.scheduleMapBearingPost);
        window.map.on('rotateend', function () {
          if (bearingFrame) {
            cancelAnimationFrame(bearingFrame);
            bearingFrame = null;
          }
          window.postMapBearing();
        });

        window.tryLoadLiveMapStyle = function () {
          if (!window.map || typeof window.map.setStyle !== 'function') return;
          fetch('${OPENFREEMAP_STYLE_URL}')
            .then(function (response) {
              if (!response.ok) {
                throw new Error('style unavailable');
              }
              return response.json();
            })
            .then(function (style) {
              window._skateuTilesDegraded = false;
              if (mapElement) {
                mapElement.classList.remove('tiles-degraded');
              }
              window.map.setStyle(style);
              window.map.once('idle', function () {
                window.ensureSatelliteOverlay();
                if (typeof window.ensureSpotLayers === 'function') {
                  window.ensureSpotLayers();
                }
                if (typeof window.setupUserLocationLayers === 'function') {
                  window.setupUserLocationLayers();
                }
                if (window.currentLayer === 'satellite') {
                  window.setMapLayer('satellite');
                }
              });
            })
            .catch(function () {
              window._skateuTilesDegraded = true;
              if (mapElement) {
                mapElement.classList.add('tiles-degraded');
              }
              window.postToNative({
                type: 'TILE_DEGRADED',
                message: 'Map tiles unavailable. Showing pins on a blank map.',
              });
            });
        };

        window.onMapReady(function () {
          window.tryLoadLiveMapStyle();
          window.postMapBearing();
        });
`;
}
