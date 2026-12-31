export const CAMPUS_USER_LOCATION_ZOOM = 17;

export const USER_LOCATION_DOT_CSS = `
      .skateu-user-dot {
        width: 18px;
        height: 18px;
        border-radius: 9px;
        background: #1A73E8;
        border: 3px solid #FFFFFF;
        box-shadow: 0 0 0 1px rgba(26, 115, 232, 0.35);
        pointer-events: none;
      }
`;

export function getLeafletUserLocationScript(): string {
  return `
        (function () {
          var userLatLng = null;
          var userAccuracy = 0;
          var layersReady = false;
          var userMarker = null;

          function emptyCollection() {
            return { type: 'FeatureCollection', features: [] };
          }

          function metersToPixels(meters, lat) {
            if (!window.map || !isFinite(meters) || meters <= 0) return 0;
            var zoom = window.map.getZoom();
            var metersPerPixel =
              (156543.03392 * Math.cos((lat * Math.PI) / 180)) /
              Math.pow(2, zoom);
            if (!isFinite(metersPerPixel) || metersPerPixel <= 0) return 0;
            return meters / metersPerPixel;
          }

          function renderAccuracyCircle() {
            if (!layersReady || !window.map || !window.map.getSource('user-location')) {
              return;
            }
            if (!userLatLng || userAccuracy <= 0) {
              window.map.getSource('user-location').setData(emptyCollection());
              return;
            }
            window.map.getSource('user-location').setData({
              type: 'FeatureCollection',
              features: [{
                type: 'Feature',
                properties: {
                  kind: 'accuracy',
                  radiusPx: metersToPixels(userAccuracy, userLatLng.lat),
                },
                geometry: {
                  type: 'Point',
                  coordinates: [userLatLng.lng, userLatLng.lat],
                },
              }],
            });
          }

          function removeUserMarker() {
            if (userMarker && typeof userMarker.remove === 'function') {
              userMarker.remove();
            }
            userMarker = null;
          }

          function renderUserMarker() {
            if (!window.map || typeof maplibregl === 'undefined') {
              return;
            }
            if (!userLatLng) {
              removeUserMarker();
              return;
            }
            if (userMarker && typeof userMarker.setLngLat === 'function') {
              userMarker.setLngLat([userLatLng.lng, userLatLng.lat]);
              return;
            }
            var el = document.createElement('div');
            el.className = 'skateu-user-dot';
            userMarker = new maplibregl.Marker({
              element: el,
              anchor: 'center',
            })
              .setLngLat([userLatLng.lng, userLatLng.lat])
              .addTo(window.map);
          }

          function renderUserLocation() {
            renderAccuracyCircle();
            renderUserMarker();
          }

          function setupUserLocationLayers() {
            if (!window.map) {
              return;
            }
            try {
              if (!window.map.getSource('user-location')) {
                window.map.addSource('user-location', {
                  type: 'geojson',
                  data: emptyCollection(),
                });
                window.map.addLayer({
                  id: 'user-accuracy',
                  type: 'circle',
                  source: 'user-location',
                  filter: ['==', ['get', 'kind'], 'accuracy'],
                  paint: {
                    'circle-radius': ['coalesce', ['get', 'radiusPx'], 0],
                    'circle-color': '#1A73E8',
                    'circle-opacity': 0.16,
                    'circle-stroke-width': 1,
                    'circle-stroke-color': '#1A73E8',
                    'circle-stroke-opacity': 0.35,
                  },
                });
                if (!window._skateuUserLocationZoomBound) {
                  window._skateuUserLocationZoomBound = true;
                  window.map.on('zoom', renderAccuracyCircle);
                }
              }
              layersReady = true;
              renderUserLocation();
            } catch (_userLayerError) {}
          }

          window.setupUserLocationLayers = setupUserLocationLayers;

          window.setUserLocation = function (lat, lng, accuracy) {
            var nextLat = Number(lat);
            var nextLng = Number(lng);
            if (!isFinite(nextLat) || !isFinite(nextLng)) return;
            userLatLng = { lat: nextLat, lng: nextLng };
            var radius = Number(accuracy);
            userAccuracy = isFinite(radius) && radius > 0 ? radius : 0;
            if (typeof window.setupUserLocationLayers === 'function') {
              window.setupUserLocationLayers();
            } else {
              renderUserLocation();
            }
          };

          window.clearUserLocation = function () {
            userLatLng = null;
            userAccuracy = 0;
            renderUserLocation();
          };

          window.goToUserLocation = function (zoom, lat, lng) {
            var nextLat = Number(lat);
            var nextLng = Number(lng);
            if (isFinite(nextLat) && isFinite(nextLng)) {
              userLatLng = { lat: nextLat, lng: nextLng };
              renderUserLocation();
            }
            if (!window.map || !userLatLng) return;
            var nextZoom =
              typeof zoom === 'number' && isFinite(zoom)
                ? zoom
                : window.map.getZoom();
            window.map.easeTo({
              center: [userLatLng.lng, userLatLng.lat],
              zoom: nextZoom,
            });
          };

          if (window.onMapReady) {
            window.onMapReady(setupUserLocationLayers);
          } else if (window.map) {
            window.map.once('load', setupUserLocationLayers);
          }
          if (window.map && typeof window.map.on === 'function') {
            window.map.on('style.load', function () {
              layersReady = false;
              setupUserLocationLayers();
            });
          }
        })();
`;
}

export function buildSetUserLocationJavascript(
  latitude: number,
  longitude: number,
  accuracy: number | null
): string {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return 'true;';
  }

  const radius =
    accuracy != null && Number.isFinite(accuracy) && accuracy > 0
      ? accuracy
      : 0;

  return `if (window.setUserLocation) { window.setUserLocation(${latitude},${longitude},${radius}); } true;`;
}

export const CLEAR_USER_LOCATION_JAVASCRIPT =
  'if (window.clearUserLocation) { window.clearUserLocation(); } true;';

export function buildGoToUserLocationJavascript(
  zoom?: number,
  latitude?: number,
  longitude?: number
): string {
  const zoomArg =
    zoom != null && Number.isFinite(zoom) ? String(zoom) : 'undefined';
  if (
    latitude != null &&
    longitude != null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude)
  ) {
    return `if (window.goToUserLocation) { window.goToUserLocation(${zoomArg}, ${latitude}, ${longitude}); } true;`;
  }

  if (zoom != null && Number.isFinite(zoom)) {
    return `if (window.goToUserLocation) { window.goToUserLocation(${zoom}); } true;`;
  }

  return 'if (window.goToUserLocation) { window.goToUserLocation(); } true;';
}
