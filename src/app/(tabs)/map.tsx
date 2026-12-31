import { Feather, Ionicons } from '@expo/vector-icons';
import {
    type Href,
    useFocusEffect,
    useLocalSearchParams,
} from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    BackHandler,
    FlatList,
    Image,
    Modal,
    NativeScrollEvent,
    NativeSyntheticEvent,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
    useWindowDimensions
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
    Easing,
    SlideInDown,
    SlideOutDown,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import FeedbackPressable from '../../components/FeedbackPressable';
import LoginRequiredModal from '../../components/LoginRequiredModal';
import MapCompassButton from '../../components/MapCompassButton';
import MapExploreChrome from '../../components/map-explore-chrome';
import MapSpotSheetPage from '../../components/map-spot-sheet-page';
import SpotFullscreenViewer from '../../components/spot-fullscreen-viewer';
import StaleCacheBanner from '../../components/StaleCacheBanner';
import images from '../../constants/images';
import { colors } from '../../constants/colors';
import {
    CAMPUS_MAP_PIN_CSS,
    buildSelectSpotJavascript,
    getCampusMapPinScript,
} from '../../lib/campusMapPins';
import { getCampusMapSpotLayersScript } from '../../lib/campusMapSpotLayers';
import { goToMyLocation } from '../../lib/goToMyLocation';
import {
    CAMPUS_USER_LOCATION_ZOOM,
    buildGoToUserLocationJavascript,
    buildSetUserLocationJavascript,
    CLEAR_USER_LOCATION_JAVASCRIPT,
    getLeafletUserLocationScript,
    USER_LOCATION_DOT_CSS,
} from '../../lib/leafletUserLocation';
import {
    buildFlyToCampusJavascript,
    buildSetCampusCenterJavascript,
    DEFAULT_MAP_CENTER,
    fetchNearestSchoolClient,
    fetchUserSpotHotspotClient,
    isUnsetMapCenter,
    MAP_GPS_WAIT_MS,
    mapExploreChromeContentHeight,
    nearestSchoolWithin,
    parseMapRouteFocus,
    resolveMapOpenFocus,
} from '../../lib/mapFocus';
import type { UserSpotHotspot } from '../../lib/userSpotHotspot';
import {
    isFreshTimestamp,
    MAP_SPOTS_FRESH_MS,
} from '../../lib/freshness';
import {
    mapViewportBoundsNearlyEqual,
    queryBoundsForSearch,
    shouldOfferSearchThisArea,
    viewportForCamera,
    type MapViewportBounds,
} from '../../lib/mapSpotsBounds';
import {
    getCreateMapLibreMapScript,
    insertInlineMapLibreScript,
    MAPLIBRE_SCRIPT_PLACEHOLDER,
    getMapLibreBaseCss,
    getMapLibreHeadTags,
    getMapLibreLoaderScript,
    MAP_WEBVIEW_BASE_URL,
} from '../../lib/openFreeMap';
import { captureAnalyticsEvent } from '../../lib/analytics';
import { triggerHaptic } from '../../lib/haptics';
import { nearbySpotsForSheet } from '../../lib/spotDistance';
import {
    getSpotSelectionStatus,
    SPOT_LOAD_FAILED_MESSAGE,
} from '../../lib/spotAvailability';
import {
  OFFLINE_MAP_SPOTS_MESSAGE,
  STALE_SPOTS_MESSAGE,
} from '../../lib/readCache';
import { toMutationError } from '../../lib/userFacingError';
import { guardedNavigate, releaseNavigationLock, useGuardedRouter } from '../../lib/navigationGuard';
import { draftsForSchool, draftsForUser } from '../../lib/spotDraft';
import { pinDataUriForKind } from '../../lib/mapPinSvg';
import {
    getTabletSheetWidth,
    TABLET_SHEET_INSET,
    useIsTabletLayout,
} from '../../hooks/useIsTabletLayout';
import { useMapLibreJs } from '../../hooks/useMapLibreJs';
import { useUserLocation } from '../../hooks/useUserLocation';
import { useAuthStore } from '../../store/authStore';
import { useBlocksStore } from '../../store/blocksStore';
import { useCommentsStore } from '../../store/commentsStore';
import { useDraftSpotsStore } from '../../store/draftSpotsStore';
import { useFavorites } from '../../store/favoritesStore';
import { useLocationStore } from '../../store/locationStore';
import { useMapBearingStore } from '../../store/mapBearingStore';
import { useMapFocusStore } from '../../store/mapFocusStore';
import { useMapViewStore } from '../../store/mapViewStore';
import { useSchools } from '../../store/schoolsStore';
import { useSpotsStore } from '../../store/spotsStore';
import type { School } from '../../types/school';
import type { Spot } from '../../types/spot';

const EMPTY_COMMENT_COUNTS: Record<string, number> = {};

const COLLAPSED_SHEET_HEIGHT = 100;
/** Handle, title, photo, and a 1-line description. Directions stay in the inner scroll. */
const EXPANDED_SHEET_CONTENT_HEIGHT = 328;
const TILE_ERROR_THRESHOLD = 3;

const MAP_ATTRIBUTIONS = {
  default:
    '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors',
  satellite:
    'Tiles © Esri — Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
} as const;

const MAP_ATTRIBUTION_SHORT = {
  default: '© OpenStreetMap · OpenFreeMap',
  satellite: 'Tiles © Esri',
} as const;

/** Bump when marker payload shape changes so iOS WebViews remount (Fast Refresh keeps stale DOM). */
const MAP_MARKER_SCHEMA = 'gpu-kind-pins-style-ready';

function toMapPinMarkers(
  spots: { id: string; latitude: number; longitude: number; name: string; kind?: string }[]
) {
  return spots
    .filter((spot) => typeof spot.id === 'string' && !spot.id.startsWith('draft:'))
    .map(({ id, latitude, longitude, name, kind }) => ({
      id,
      latitude,
      longitude,
      name,
      kind: kind === 'skatepark' ? 'skatepark' : 'street',
    }));
}

function jsonForInlineScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

const MAP_MARKER_CHUNK_SIZE = 400;

export default function MapScreen() {
  const webViewRef = useRef<WebView>(null);
  const searchParams = useLocalSearchParams();
  const router = useGuardedRouter();
  const initialSpotId = Array.isArray(searchParams.spotId)
    ? searchParams.spotId[0]
    : searchParams.spotId;
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const exploreChromeHeight = mapExploreChromeContentHeight(fontScale);
  const isTabletLayout = useIsTabletLayout();
  const tabletSheetWidth = getTabletSheetWidth(width);
  const session = useAuthStore((state) => state.session);
  const userId = useAuthStore((state) => state.user?.id);
  const draftSpots = useDraftSpotsStore((state) => state.drafts);
  const spots = useSpotsStore((s) => s.spots);
  const spotsRef = useRef(spots);
  spotsRef.current = spots;
  const mySpots = useSpotsStore((s) => s.mySpots);
  const myLoading = useSpotsStore((s) => s.myLoading);
  const deleteSpot = useSpotsStore((s) => s.deleteSpot);
  const toggleSpotLike = useSpotsStore((s) => s.toggleSpotLike);
  const reportedSpotIds = useSpotsStore((s) => s.reportedSpotIds);
  const fetchMySpotRemovalRequest = useSpotsStore(
    (s) => s.fetchMySpotRemovalRequest
  );
  const blockUser = useBlocksStore((s) => s.blockUser);
  const fetchMySpots = useSpotsStore((s) => s.fetchMySpots);
  const loading = useSpotsStore((s) => s.loading);
  const error = useSpotsStore((s) => s.error);
  const spotsFetchedAt = useSpotsStore((s) => s.spotsFetchedAt);
  const spotsFromCache = useSpotsStore((s) => s.spotsFromCache);
  const fetchSpots = useSpotsStore((s) => s.fetchSpots);
  const fetchSpotDetails = useSpotsStore((s) => s.fetchSpotDetails);
  const ensureMapSpot = useSpotsStore((s) => s.ensureMapSpot);
  const clearFocusedMapSpot = useSpotsStore((s) => s.clearFocusedMapSpot);
  const restoreCachedMapSpots = useSpotsStore((s) => s.restoreCachedMapSpots);
  const spotsHydrated = useSpotsStore((s) => s.hasHydrated);
  const cachedMapSpotsBySchool = useSpotsStore((s) => s.cachedMapSpotsBySchool);
  const mapLibreJs = useMapLibreJs();
  const schools = useSchools((state) => state.schools);
  const upsertSchool = useSchools((state) => state.upsertSchool);
  const favoriteSchoolIds = useFavorites((state) => state.favoriteSchoolIds);
  const toggleFavoriteSchool = useFavorites((state) => state.toggleFavoriteSchool);
  const sharedMapLayer = useMapViewStore((state) => state.mapLayer);
  const setSharedMapLayer = useMapViewStore((state) => state.setMapLayer);
  const webViewReadyRef = useRef(false);
  const tileErrorCountRef = useRef(0);
  const hasInitializedMapLayerRef = useRef(false);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [mapError, setMapError] = useState('');
  const [tilesDegraded, setTilesDegraded] = useState(false);
  const setMapBearing = useMapBearingStore((state) => state.setBearing);
  const isFocused = useIsFocused();
  const {
    coords: userLocation,
    status: userLocationStatus,
    requestPermission: requestUserLocationPermission,
  } = useUserLocation(isFocused, { requestIfNeeded: true });
  const [selectedSpotId, setSelectedSpotId] = useState<string | undefined>(
    undefined
  );
  const commentCounts = useCommentsStore((s) =>
    selectedSpotId ? s.commentCounts : EMPTY_COMMENT_COUNTS
  );
  // Recenter only when arriving from another screen with a spot selected.
  // Pin taps and sheet/fullscreen paging leave the camera alone — Leaflet
  // WebView pans are jumpy, and the selected pin already pops in place.
  const selectionSourceRef = useRef<'navigation' | 'map'>(
    initialSpotId ? 'navigation' : 'map'
  );
  const initialMapLayer: 'default' | 'satellite' =
    searchParams.layer === 'satellite' || searchParams.layer === 'default'
      ? searchParams.layer
      : sharedMapLayer;
  const [mapLayer, setMapLayer] = useState<'default' | 'satellite'>(
    initialMapLayer
  );
  const [showAttribution, setShowAttribution] = useState(false);
  const [showLoginRequired, setShowLoginRequired] = useState(false);
  const [loginRequiredReason, setLoginRequiredReason] = useState<
    'default' | 'removal' | 'spot_problem' | 'block'
  >('default');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [fullscreenPhotoIndex, setFullscreenPhotoIndex] = useState(0);
  const [fullscreenSpots, setFullscreenSpots] = useState<Spot[]>([]);
  const [fullscreenOriginId, setFullscreenOriginId] = useState<string | undefined>(
    undefined
  );
  const [commentsCoveringViewer, setCommentsCoveringViewer] = useState(false);
  const [sheetSpots, setSheetSpots] = useState<Spot[]>([]);
  const [sheetOriginId, setSheetOriginId] = useState<string | undefined>(
    undefined
  );
  const sheetListRef = useRef<FlatList<Spot>>(null);
  const didSelectInitialSpotRef = useRef(false);
  const [deletingSpotId, setDeletingSpotId] = useState<string | null>(null);
  const missingSpotAlertedRef = useRef<string | undefined>(undefined);
  const [pendingRequestedSpotId, setPendingRequestedSpotId] = useState<
    string | null
  >(null);
  const lastMarkerPressRef = useRef<{ id: string; at: number } | null>(null);
  const [emptySpotsNoticeDismissed, setEmptySpotsNoticeDismissed] =
    useState(false);
  const sheetHeight = useSharedValue(0);
  const sheetTranslateY = useSharedValue(0);
  const sheetStartY = useSharedValue(0);
  const [sheetLayoutHeight, setSheetLayoutHeight] = useState(0);

  useEffect(() => {
    if (!hasInitializedMapLayerRef.current) {
      hasInitializedMapLayerRef.current = true;
      setSharedMapLayer(initialMapLayer);
      return;
    }

    if (sharedMapLayer === mapLayer) {
      return;
    }

    setMapLayer(sharedMapLayer);
    if (webViewReadyRef.current) {
      webViewRef.current?.injectJavaScript(
        `window.setMapLayer('${sharedMapLayer}'); true;`
      );
    }
  }, [initialMapLayer, mapLayer, setSharedMapLayer, sharedMapLayer]);

  const focusedSchool = useMapFocusStore((state) => state.school);
  const focusLatitude = useMapFocusStore((state) => state.latitude);
  const focusLongitude = useMapFocusStore((state) => state.longitude);
  const focusSpotId = useMapFocusStore((state) => state.spotId);
  const cameraGeneration = useMapFocusStore((state) => state.cameraGeneration);
  const hasUserChosenFocus = useMapFocusStore((state) => state.hasUserChosenFocus);
  const setSchoolFocus = useMapFocusStore((state) => state.setSchoolFocus);
  const setCoordinateFocus = useMapFocusStore((state) => state.setCoordinateFocus);
  const applyRouteParams = useMapFocusStore((state) => state.applyRouteParams);
  const currentSchool = focusedSchool;
  const schoolId = currentSchool?.id;
  const validLat = Number.isFinite(focusLatitude)
    ? focusLatitude
    : DEFAULT_MAP_CENTER.latitude;
  const validLng = Number.isFinite(focusLongitude)
    ? focusLongitude
    : DEFAULT_MAP_CENTER.longitude;
  const initialCenterRef = useRef(
    (() => {
      const focus = useMapFocusStore.getState();
      const gps = useLocationStore.getState().coords;
      if (!focus.hasUserChosenFocus && gps) {
        return { latitude: gps.latitude, longitude: gps.longitude };
      }
      return { latitude: focus.latitude, longitude: focus.longitude };
    })()
  );
  const appliedRouteKeyRef = useRef('');
  const lastFlownGenerationRef = useRef(0);
  const lastMapCenterRef = useRef({
    latitude: initialCenterRef.current.latitude,
    longitude: initialCenterRef.current.longitude,
  });
  const appliedInitialFocusRef = useRef(false);
  const appliedFallbackFocusRef = useRef(false);
  const [gpsWaitExpired, setGpsWaitExpired] = useState(false);
  const [userSpotHotspot, setUserSpotHotspot] = useState<UserSpotHotspot | null>(
    null
  );
  const [hotspotReady, setHotspotReady] = useState(false);
  const openingAddSpotRef = useRef(false);

  useEffect(() => {
    const parsed = parseMapRouteFocus(
      searchParams as Record<string, string | string[] | undefined>,
      schools
    );
    if (!parsed) {
      return;
    }

    const key = `${parsed.school?.id ?? ''}:${parsed.spotId ?? ''}:${parsed.latitude}:${parsed.longitude}`;
    if (appliedRouteKeyRef.current === key) {
      return;
    }

    appliedRouteKeyRef.current = key;
    applyRouteParams(
      searchParams as Record<string, string | string[] | undefined>,
      schools
    );
  }, [applyRouteParams, schools, searchParams]);

  useEffect(() => {
    if (userLocation || hasUserChosenFocus) {
      setGpsWaitExpired(false);
      return;
    }

    if (
      userLocationStatus !== 'idle' &&
      userLocationStatus !== 'requesting'
    ) {
      return;
    }

    const timeout = setTimeout(() => {
      setGpsWaitExpired(true);
    }, MAP_GPS_WAIT_MS);

    return () => clearTimeout(timeout);
  }, [hasUserChosenFocus, userLocation, userLocationStatus]);

  useEffect(() => {
    let cancelled = false;
    void fetchUserSpotHotspotClient()
      .then((hotspot) => {
        if (!cancelled) {
          setUserSpotHotspot(hotspot);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUserSpotHotspot(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHotspotReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const decision = resolveMapOpenFocus({
      hasUserChosenFocus,
      appliedInitialFocus: appliedInitialFocusRef.current,
      appliedFallbackFocus: appliedFallbackFocusRef.current,
      userLatitude: userLocation?.latitude ?? null,
      userLongitude: userLocation?.longitude ?? null,
      locationStatus: userLocationStatus,
      fallbackReady: hotspotReady,
      gpsWaitExpired,
    });

    if (decision.action === 'keep' || decision.action === 'wait') {
      return;
    }

    if (decision.action === 'gps') {
      appliedInitialFocusRef.current = true;
      appliedFallbackFocusRef.current = false;
      setCoordinateFocus(decision.latitude, decision.longitude, {
        chosen: false,
      });
      return;
    }

    // Location off: open on the densest cluster of user-generated spots.
    appliedInitialFocusRef.current = true;
    appliedFallbackFocusRef.current = true;
    if (userSpotHotspot) {
      setCoordinateFocus(userSpotHotspot.latitude, userSpotHotspot.longitude, {
        chosen: false,
      });
      return;
    }

    setCoordinateFocus(
      DEFAULT_MAP_CENTER.latitude,
      DEFAULT_MAP_CENTER.longitude,
      { chosen: false }
    );
  }, [
    gpsWaitExpired,
    hasUserChosenFocus,
    hotspotReady,
    setCoordinateFocus,
    userLocation,
    userLocationStatus,
    userSpotHotspot,
  ]);

  useEffect(() => {
    if (mapStatus !== 'ready' || !webViewReadyRef.current) {
      return;
    }

    if (lastFlownGenerationRef.current === cameraGeneration) {
      webViewRef.current?.injectJavaScript(
        buildSetCampusCenterJavascript(validLat, validLng)
      );
      return;
    }

    lastFlownGenerationRef.current = cameraGeneration;
    lastMapCenterRef.current = {
      latitude: validLat,
      longitude: validLng,
    };
    webViewRef.current?.injectJavaScript(
      buildFlyToCampusJavascript(validLat, validLng)
    );
    webViewRef.current?.injectJavaScript(`
      if (typeof window.sendCenter === 'function') { window.sendCenter(); }
      true;
    `);
  }, [cameraGeneration, mapStatus, validLat, validLng]);
  const selectedSpot = useMemo(
    () => spots.find((spot) => spot.id === selectedSpotId),
    [selectedSpotId, spots]
  );

  useEffect(() => {
    if (schoolId) {
      captureAnalyticsEvent('map_opened', { school_id: schoolId });
    }
  }, [schoolId]);

  useEffect(() => {
    if (!selectedSpotId) {
      return;
    }

    captureAnalyticsEvent('spot_opened', {
      spot_id: selectedSpotId,
      ...(schoolId ? { school_id: schoolId } : {}),
    });
  }, [schoolId, selectedSpotId]);
  const selectedSpotIsOwned = Boolean(
    session?.user &&
      selectedSpot &&
      !myLoading &&
      mySpots.some((spot) => spot.id === selectedSpot.id)
  );
  const recoverStaleSubmittingDrafts = useDraftSpotsStore(
    (state) => state.recoverStaleSubmittingDrafts
  );
  const campusDrafts = useMemo(() => {
    if (!userId) {
      return [];
    }
    if (schoolId) {
      return draftsForSchool(draftSpots, userId, schoolId);
    }
    return draftsForUser(draftSpots, userId);
  }, [draftSpots, schoolId, userId]);
  const ownedSpotIds = useMemo(
    () => mySpots.map((spot) => spot.id),
    [mySpots]
  );
  const viewerSpots = useMemo(() => {
    const byId = new Map(spots.map((spot) => [spot.id, spot]));
    return fullscreenSpots
      .map((spot) => byId.get(spot.id))
      .filter((spot): spot is Spot => Boolean(spot))
      .map((spot) => ({
        ...spot,
        commentCount: commentCounts[spot.id] ?? spot.commentCount,
      }));
  }, [commentCounts, fullscreenSpots, spots]);
  const liveSheetSpots = useMemo(() => {
    const byId = new Map(spots.map((spot) => [spot.id, spot]));
    return sheetSpots
      .map((spot) => byId.get(spot.id))
      .filter((spot): spot is Spot => Boolean(spot))
      .map((spot) => ({
        ...spot,
        commentCount: commentCounts[spot.id] ?? spot.commentCount,
      }));
  }, [commentCounts, sheetSpots, spots]);
  const sheetWidth = isTabletLayout ? tabletSheetWidth : width;
  const sheetBodyHeight =
    EXPANDED_SHEET_CONTENT_HEIGHT +
    Math.max(insets.bottom, 16) +
    (liveSheetSpots.length > 1 ? 28 : 0);

  const htmlMapLayerRef = useRef<'default' | 'satellite'>(initialMapLayer);
  const spotAccessibilityActions = useMemo(
    () =>
      spots.map((spot) => ({
        name: `select-${spot.id}`,
        label: `Select ${spot.name}`,
      })),
    [spots]
  );

  const html = useMemo(() => {
    const htmlMapLayer = htmlMapLayerRef.current;

    return insertInlineMapLibreScript(`
  <!DOCTYPE html>
  <html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    ${getMapLibreHeadTags()}
    <style>
      /* FIXED: Changed 100vh/100vw to 100%. WebViews often collapse vh/vw units to 0 */
      html, body { margin: 0; padding: 0; background: ${colors.brand}; width: 100%; height: 100%; }
      #map { height: 100%; width: 100%; }
      ${getMapLibreBaseCss()}
      ${CAMPUS_MAP_PIN_CSS}
      ${USER_LOCATION_DOT_CSS}
    </style>
  </head>
  <body>
    <div id="map"></div>
    ${MAPLIBRE_SCRIPT_PLACEHOLDER}
    <script>
      // 1. ERROR CATCHER: Send any JS errors inside the WebView back to React Native
      window.postToNative = window.postToNative || function (message) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(message));
        }
      };
      window.onerror = function(message, source, lineno, colno, error) {
        var text = String(message || '');
        if (text.indexOf('sendCenter') !== -1) {
          return true;
        }
        window.postToNative({
          type: 'CONSOLE_ERROR',
          message: text + ' at line ' + lineno
        });
        return true;
      };

      ${getMapLibreLoaderScript()}
      window.loadMapLibre(function () {
      try {
        ${getCreateMapLibreMapScript({
          latitude: initialCenterRef.current.latitude,
          longitude: initialCenterRef.current.longitude,
          layer: htmlMapLayer === 'satellite' ? 'satellite' : 'default',
        })}
        ${getLeafletUserLocationScript()}

        window.campusCenter = [${initialCenterRef.current.longitude}, ${initialCenterRef.current.latitude}];
        window.setCampusCenter = function (lat, lng) {
          window.campusCenter = [lng, lat];
        };
        window.flyToCampus = function (lat, lng) {
          window.setCampusCenter(lat, lng);
          if (!window.map || typeof window.map.easeTo !== 'function') return;
          const zoom = window.map.getZoom();
          window.map.easeTo({
            center: [lng, lat],
            zoom: zoom && zoom > 3 ? Math.max(zoom, 15.5) : 15.5,
          });
        };
        window.recenterMap = function () {
          if (!window.map || !window.campusCenter) return;
          window.map.easeTo({
            center: window.campusCenter,
            zoom: window.map.getZoom(),
          });
        };

        window.focusLatLng = function (lat, lng, bottomPadding, topPadding) {
          if (!window.map) return;
          const zoom = window.map.getZoom();
          const container = window.map.getContainer();
          const height = container.clientHeight || window.innerHeight || 0;
          const top = Number(topPadding) || 0;
          const bottom = Number(bottomPadding) || 0;
          const visibleMidY = top + Math.max(height - top - bottom, 0) / 2;
          const targetPoint = window.map.project([lng, lat]);
          const desiredCenter = window.map.unproject([
            targetPoint.x,
            targetPoint.y - (visibleMidY - height / 2)
          ]);
          window.map.jumpTo({
            center: [desiredCenter.lng, desiredCenter.lat],
            zoom: zoom,
          });
        };

        window.sendCenter = function () {
          try {
            if (!window.map || !window.ReactNativeWebView || !window.ReactNativeWebView.postMessage) return;
            // Android often creates the map before the WebView has a size.
            // resize() first so zoom math is a campus view, not the globe.
            if (typeof window.map.resize === 'function') {
              window.map.resize();
            }
            const center = window.map.getCenter();
            const payload = {
              type: 'CURRENT_BOUNDS',
              latitude: center.lat,
              longitude: center.lng,
              zoom: window.map.getZoom(),
              layer: window.currentLayer === 'satellite' ? 'satellite' : 'default',
            };
            let reportedBounds = false;
            if (typeof window.map.getBounds === 'function') {
              try {
                const mapBounds = window.map.getBounds();
                const south = mapBounds.getSouth();
                const north = mapBounds.getNorth();
                const west = mapBounds.getWest();
                const east = mapBounds.getEast();
                const latSpan = north - south;
                const lngSpan = east - west;
                if (
                  isFinite(south) &&
                  isFinite(north) &&
                  isFinite(west) &&
                  isFinite(east) &&
                  south <= north &&
                  west <= east &&
                  latSpan <= 20 &&
                  lngSpan <= 30
                ) {
                  payload.minLat = south;
                  payload.maxLat = north;
                  payload.minLng = west;
                  payload.maxLng = east;
                  reportedBounds = true;
                }
              } catch (_boundsError) {
                reportedBounds = false;
              }
            }
            if (!reportedBounds) {
              const canvas = window.map.getCanvas ? window.map.getCanvas() : null;
              const width = canvas && canvas.clientWidth ? canvas.clientWidth : 0;
              const height = canvas && canvas.clientHeight ? canvas.clientHeight : 0;
              const zoom = window.map.getZoom();
              if (width >= 40 && height >= 40 && typeof zoom === 'number' && isFinite(zoom)) {
                let cosLat = Math.cos(center.lat * Math.PI / 180);
                if (cosLat < 0.2) cosLat = 0.2;
                // MapLibre uses 512px tiles, so world size is 512 * 2^zoom.
                const metersPerPixel = 78271.51696 * cosLat / Math.pow(2, zoom);
                const halfLat = (height * 0.5 * metersPerPixel) / 111320;
                const halfLng = (width * 0.5 * metersPerPixel) / (111320 * cosLat);
                if (halfLat > 0 && halfLng > 0) {
                  payload.minLat = center.lat - halfLat;
                  payload.maxLat = center.lat + halfLat;
                  payload.minLng = center.lng - halfLng;
                  payload.maxLng = center.lng + halfLng;
                }
              }
            }
            window.ReactNativeWebView.postMessage(JSON.stringify(payload));
          } catch (_sendError) {
            // A MapLibre throw must not drop the camera message.
          }
        };

        window.markers = {};
        try {
          ${getCampusMapPinScript()}
          ${getCampusMapSpotLayersScript({
            streetPinDataUri: pinDataUriForKind('street'),
            skateparkPinDataUri: pinDataUriForKind('skatepark'),
          })}
        } catch (_pinError) {
          // style.load retries pin layers after the map is ready.
        }

        window.onMapReady(function () {
          if (window.map && typeof window.map.on === 'function') {
            window.map.on('moveend', function () {
              if (typeof window.sendCenter === 'function') {
                window.sendCenter();
              }
            });
          }
          if (${initialSpotId || focusSpotId ? 'true' : 'false'}) {
            window.focusLatLng(
              ${initialCenterRef.current.latitude},
              ${initialCenterRef.current.longitude},
              ${EXPANDED_SHEET_CONTENT_HEIGHT + 16},
              ${exploreChromeHeight}
            );
          }
          if (typeof window.ensureSpotLayers === 'function') {
            window.ensureSpotLayers();
          }
          if (typeof window.renderSpots === 'function') {
            window.renderSpots(${jsonForInlineScript(toMapPinMarkers(spotsRef.current))});
          }
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WEBVIEW_READY' }));
          }
          if (typeof window.sendCenter === 'function') {
            window.sendCenter();
            setTimeout(window.sendCenter, 500);
          }
        });
      } catch (e) {
        window.postToNative({
          type: 'CONSOLE_ERROR',
          message: 'Init Error: ' + e.message
        });
      }
      });
    </script>
  </body>
  </html>
  `, mapLibreJs ?? '');
  }, [exploreChromeHeight, initialSpotId, mapAttempt, mapLibreJs]);

  const webViewSource = useMemo(
    () => ({ html, baseUrl: MAP_WEBVIEW_BASE_URL }),
    [html]
  );

  const lastMarkerJsonRef = useRef('');

  const sendMarkers = useCallback((force = false) => {
    if (!webViewRef.current) return;
    const currentSpots = useSpotsStore.getState().spots;
    const spotMarkers = toMapPinMarkers(currentSpots);
    const signature = spotMarkers
      .map(
        (spot) =>
          `${spot.id}:${spot.latitude}:${spot.longitude}:${spot.kind}:${spot.name}`
      )
      .join('|');
    if (!force && signature === lastMarkerJsonRef.current) {
      return;
    }

    const markerJson = JSON.stringify(spotMarkers);
    lastMarkerJsonRef.current = signature;
    if (spotMarkers.length <= MAP_MARKER_CHUNK_SIZE) {
      webViewRef.current.injectJavaScript(
        `window.renderSpots(${markerJson}); true;`
      );
      return;
    }

    const firstChunk = JSON.stringify(spotMarkers.slice(0, MAP_MARKER_CHUNK_SIZE));
    webViewRef.current.injectJavaScript(
      `window.renderSpots(${firstChunk}); true;`
    );
    for (
      let index = MAP_MARKER_CHUNK_SIZE;
      index < spotMarkers.length;
      index += MAP_MARKER_CHUNK_SIZE
    ) {
      const chunk = JSON.stringify(
        spotMarkers.slice(index, index + MAP_MARKER_CHUNK_SIZE)
      );
      const isLastChunk = index + MAP_MARKER_CHUNK_SIZE >= spotMarkers.length;
      webViewRef.current.injectJavaScript(
        isLastChunk
          ? `if (window.appendSpots) { window.appendSpots(${chunk}); } if (window.renderSpots) { window.renderSpots(window._skateuSpotData); } true;`
          : `if (window.appendSpots) { window.appendSpots(${chunk}); } true;`
      );
    }
  }, []);

  // Inject marker-only spot data into the map when spots change,
  // but only after the WebView has finished loading and signaled readiness.
  useEffect(() => {
    if (webViewRef.current && webViewReadyRef.current) {
      sendMarkers();
    }
  }, [sendMarkers, spots]);

  // Fast Refresh can remount React while keeping the native WebView, so
  // WEBVIEW_READY never fires again and old draft pins stick around on iOS.
  useEffect(() => {
    webViewRef.current?.injectJavaScript(`
      if (window.map && window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WEBVIEW_READY' }));
      }
      true;
    `);
  }, []);

  useEffect(() => {
    if (mapStatus !== 'ready' || !webViewReadyRef.current) {
      return;
    }

    webViewRef.current?.injectJavaScript(buildSelectSpotJavascript(selectedSpotId));
  }, [mapStatus, selectedSpotId]);

  const [currentViewportBounds, setCurrentViewportBounds] =
    useState<MapViewportBounds | null>(null);
  const viewportFetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const loadSpotsForBounds = useCallback(
    async (bounds: MapViewportBounds) => {
      const cameraBounds = viewportForCamera(
        bounds,
        (bounds.minLat + bounds.maxLat) / 2,
        (bounds.minLng + bounds.maxLng) / 2
      );
      if (!cameraBounds) {
        return;
      }

      await fetchSpots(session?.access_token, {
        cacheSchoolId: schoolId ?? null,
        bounds: queryBoundsForSearch(cameraBounds),
        displayBounds: cameraBounds,
      });
      setEmptySpotsNoticeDismissed(false);
    },
    [fetchSpots, schoolId, session?.access_token]
  );

  // Cold start / offline: restore the last viewport pin cache while the live
  // list loads. Ignore leftover world-pin dumps from the previous map build.
  useEffect(() => {
    if (!spotsHydrated) {
      return;
    }
    if (spots.length > 0 || spotsFetchedAt) {
      return;
    }
    restoreCachedMapSpots({
      schoolId: schoolId ?? null,
      latitude: currentSchool?.lat ?? validLat,
      longitude: currentSchool?.lng ?? validLng,
    });
  }, [
    cachedMapSpotsBySchool,
    currentSchool?.lat,
    currentSchool?.lng,
    restoreCachedMapSpots,
    schoolId,
    spots.length,
    spotsFetchedAt,
    spotsHydrated,
    validLat,
    validLng,
  ]);

  useEffect(() => {
    if (mapStatus !== 'ready' || !currentViewportBounds) {
      return;
    }

    const loadedBounds = useSpotsStore.getState().mapBounds;
    const fetchedAt = useSpotsStore.getState().spotsFetchedAt;
    const fromCache = useSpotsStore.getState().spotsFromCache;
    const needsFetch =
      fromCache ||
      !fetchedAt ||
      shouldOfferSearchThisArea(loadedBounds, currentViewportBounds);
    if (!needsFetch) {
      return;
    }

    if (viewportFetchTimerRef.current) {
      clearTimeout(viewportFetchTimerRef.current);
    }
    viewportFetchTimerRef.current = setTimeout(() => {
      void loadSpotsForBounds(currentViewportBounds);
    }, 200);

    return () => {
      if (viewportFetchTimerRef.current) {
        clearTimeout(viewportFetchTimerRef.current);
      }
    };
  }, [currentViewportBounds, loadSpotsForBounds, mapStatus]);

  // Refetch when the screen regains focus so a spot just created on the
  // add-spot screen shows up on return.
  useFocusEffect(
    useCallback(() => {
      releaseNavigationLock();
      openingAddSpotRef.current = false;
      setEmptySpotsNoticeDismissed(false);
      setCommentsCoveringViewer(false);
    }, [schoolId])
  );

  useFocusEffect(
    useCallback(() => {
      recoverStaleSubmittingDrafts();

      if (session?.access_token) {
        fetchMySpots(session.access_token);
      }

      // Android freezeOnBlur can thaw a live WebView without remounting —
      // re-assert ready + bounds so pins come back.
      webViewRef.current?.injectJavaScript(`
        if (window.map && window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WEBVIEW_READY' }));
          if (typeof window.sendCenter === 'function') {
            window.sendCenter();
          }
        }
        true;
      `);

      const fetchedAt = useSpotsStore.getState().spotsFetchedAt;
      const fromCache = useSpotsStore.getState().spotsFromCache;
      const hasPins = useSpotsStore.getState().spots.length > 0;
      const alreadyLoading = useSpotsStore.getState().loading;
      const bounds =
        currentViewportBounds ?? useSpotsStore.getState().mapBounds;
      if (
        bounds &&
        !alreadyLoading &&
        (fromCache ||
          !hasPins ||
          !isFreshTimestamp(fetchedAt, MAP_SPOTS_FRESH_MS))
      ) {
        void loadSpotsForBounds(bounds);
      }
    }, [
      currentViewportBounds,
      fetchMySpots,
      loadSpotsForBounds,
      recoverStaleSubmittingDrafts,
      session?.access_token,
    ])
  );

  const mapStatusBannerTop = insets.top + 8 + exploreChromeHeight + 10;

  useEffect(() => {
    if (!selectedSpotId) {
      return;
    }
    void fetchSpotDetails(selectedSpotId, session?.access_token);
  }, [fetchSpotDetails, selectedSpotId, session?.access_token]);

  useEffect(() => {
    const accessToken = session?.access_token;
    const spotId = selectedSpot?.id;
    if (!accessToken || !spotId || selectedSpotIsOwned || myLoading) {
      return;
    }

    void fetchMySpotRemovalRequest(spotId, accessToken).catch(() => {
      // Already-submitted state is a convenience; the POST unique check is the source of truth.
    });
  }, [
    fetchMySpotRemovalRequest,
    myLoading,
    selectedSpot?.id,
    selectedSpotIsOwned,
    session?.access_token,
  ]);

  useEffect(() => {
    if (mapStatus !== 'ready') {
      return;
    }

    if (!userLocation) {
      webViewRef.current?.injectJavaScript(CLEAR_USER_LOCATION_JAVASCRIPT);
      return;
    }

    webViewRef.current?.injectJavaScript(
      buildSetUserLocationJavascript(
        userLocation.latitude,
        userLocation.longitude,
        userLocation.accuracy
      )
    );
  }, [mapStatus, userLocation]);

  const handleGoToMyLocation = useCallback(() => {
    void goToMyLocation({
      status: userLocationStatus,
      hasCoords: Boolean(userLocation),
      requestPermission: requestUserLocationPermission,
      onGoToLocation: () => {
        const coords = useLocationStore.getState().coords ?? userLocation;
        if (!coords) {
          return;
        }
        webViewRef.current?.injectJavaScript(
          buildSetUserLocationJavascript(
            coords.latitude,
            coords.longitude,
            coords.accuracy
          )
        );
        webViewRef.current?.injectJavaScript(
          buildGoToUserLocationJavascript(
            CAMPUS_USER_LOCATION_ZOOM,
            coords.latitude,
            coords.longitude
          )
        );
      },
    });
  }, [requestUserLocationPermission, userLocation, userLocationStatus]);

  useEffect(() => {
    if (mapStatus !== 'loading' || mapLibreJs === null || !spotsHydrated) {
      return;
    }

    const timeout = setTimeout(() => {
      webViewReadyRef.current = false;
      setMapStatus('error');
      setMapError('The campus map took too long to load.');
    }, 12_000);

    return () => clearTimeout(timeout);
  }, [mapAttempt, mapLibreJs, mapStatus, spotsHydrated]);

  useEffect(() => {
    if (focusSpotId) {
      didSelectInitialSpotRef.current = false;
      missingSpotAlertedRef.current = undefined;
    }
  }, [focusSpotId]);

  useEffect(() => {
    const requestedSpotId = focusSpotId ?? initialSpotId;
    if (!requestedSpotId) {
      clearFocusedMapSpot();
      return;
    }

    const state = useSpotsStore.getState();
    const localSpot =
      state.spots.find((item) => item.id === requestedSpotId) ??
      state.mySpots.find((item) => item.id === requestedSpotId) ??
      state.likedSpots.find((item) => item.id === requestedSpotId) ??
      state.recentSpots.find((item) => item.id === requestedSpotId) ??
      null;
    if (localSpot) {
      setPendingRequestedSpotId(null);
      ensureMapSpot(localSpot);
      return;
    }

    let cancelled = false;
    setPendingRequestedSpotId(requestedSpotId);
    void fetchSpotDetails(requestedSpotId, session?.access_token).then((spot) => {
      if (cancelled) {
        return;
      }
      if (spot) {
        ensureMapSpot(spot);
      }
      setPendingRequestedSpotId((current) =>
        current === requestedSpotId ? null : current
      );
    });
    return () => {
      cancelled = true;
    };
  }, [
    clearFocusedMapSpot,
    ensureMapSpot,
    fetchSpotDetails,
    focusSpotId,
    initialSpotId,
    session?.access_token,
  ]);

  useEffect(() => {
    const requestedSpotId = focusSpotId ?? initialSpotId;
    if (!requestedSpotId || didSelectInitialSpotRef.current) {
      return;
    }

    const spot = spots.find((item) => item.id === requestedSpotId);
    if (!spot) {
      return;
    }

    didSelectInitialSpotRef.current = true;
    selectionSourceRef.current = 'navigation';
    setSheetSpots(nearbySpotsForSheet(spots, spot));
    setSheetOriginId(spot.id);
    setSelectedSpotId(spot.id);
  }, [focusSpotId, initialSpotId, spots]);

  const retryMap = useCallback(() => {
    htmlMapLayerRef.current = mapLayer;
    webViewReadyRef.current = false;
    tileErrorCountRef.current = 0;
    setTilesDegraded(false);
    setMapError('');
    setMapStatus('loading');
    setMapAttempt((attempt) => attempt + 1);
  }, [mapLayer]);

  const retrySpots = useCallback(() => {
    missingSpotAlertedRef.current = undefined;
    didSelectInitialSpotRef.current = false;
    const bounds =
      currentViewportBounds ?? useSpotsStore.getState().mapBounds;
    if (bounds) {
      void loadSpotsForBounds(bounds);
    }
  }, [currentViewportBounds, loadSpotsForBounds]);

  useEffect(() => {
    const requestedSpotId = focusSpotId ?? initialSpotId;
    const store = useSpotsStore.getState();
    const requestedSpot =
      spots.find((item) => item.id === requestedSpotId) ??
      (store.focusedMapSpot?.id === requestedSpotId
        ? store.focusedMapSpot
        : undefined) ??
      store.mySpots.find((item) => item.id === requestedSpotId) ??
      store.likedSpots.find((item) => item.id === requestedSpotId) ??
      store.recentSpots.find((item) => item.id === requestedSpotId);
    const status = getSpotSelectionStatus({
      requestedSpotId,
      selectedSpot: requestedSpot,
      loading: loading || pendingRequestedSpotId === requestedSpotId,
      spotsFetchedAt,
      error,
    });

    if (
      (status === 'missing' || status === 'failed') &&
      requestedSpotId &&
      missingSpotAlertedRef.current !== requestedSpotId &&
      didSelectInitialSpotRef.current === false
    ) {
      missingSpotAlertedRef.current = requestedSpotId;
      Alert.alert(SPOT_LOAD_FAILED_MESSAGE);
    }
  }, [
    error,
    focusSpotId,
    initialSpotId,
    loading,
    pendingRequestedSpotId,
    spots,
    spotsFetchedAt,
  ]);

  useEffect(() => {
    if (!selectedSpotId || selectedSpot) {
      return;
    }
    if (loading || !spotsFetchedAt) {
      return;
    }

    setSelectedSpotId(undefined);
    setSheetSpots([]);
    setSheetOriginId(undefined);
  }, [loading, selectedSpot, selectedSpotId, spotsFetchedAt]);

  useEffect(() => {
    if (!selectedSpot) {
      setFullscreenOpen(false);
    }
  }, [selectedSpot]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (fullscreenOpen) {
          setFullscreenOpen(false);
          return true;
        }

        if (!selectedSpotId) {
          return false;
        }

        setSelectedSpotId(undefined);
        setSheetSpots([]);
        setSheetOriginId(undefined);
        return true;
      }
    );

    return () => subscription.remove();
  }, [fullscreenOpen, selectedSpotId]);

  useEffect(() => {
    if (selectedSpot) {
      sheetTranslateY.value = 0;
      sheetStartY.value = 0;
    } else {
      setSheetLayoutHeight(0);
    }
  }, [selectedSpot, sheetStartY, sheetTranslateY]);

  useEffect(() => {
    if (!selectedSpot || mapStatus !== 'ready') {
      return;
    }

    if (selectionSourceRef.current !== 'navigation') {
      return;
    }

    const topPadding = insets.top + exploreChromeHeight;
    const sheetCover =
      (sheetLayoutHeight > 0 ? sheetLayoutHeight : sheetBodyHeight) + 16;
    webViewRef.current?.injectJavaScript(
      `window.focusLatLng(${selectedSpot.latitude},${selectedSpot.longitude},${sheetCover},${topPadding}); true;`
    );
  }, [
    exploreChromeHeight,
    insets.top,
    mapStatus,
    selectedSpot?.id,
    selectedSpot?.latitude,
    selectedSpot?.longitude,
    sheetBodyHeight,
    sheetLayoutHeight,
  ]);

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  const sheetPanGesture = Gesture.Pan()
    .onBegin(() => {
      'worklet';
      sheetStartY.value = sheetTranslateY.value;
    })
    .onUpdate((event) => {
      'worklet';
      const collapsedOffset = Math.max(
        sheetHeight.value - COLLAPSED_SHEET_HEIGHT,
        0
      );
      const nextOffset = sheetStartY.value + event.translationY;

      sheetTranslateY.value = Math.min(
        Math.max(nextOffset, 0),
        collapsedOffset
      );
    })
    .onEnd((event) => {
      'worklet';
      const collapsedOffset = Math.max(
        sheetHeight.value - COLLAPSED_SHEET_HEIGHT,
        0
      );
      const shouldCollapse =
        event.velocityY > 250 ||
        (event.velocityY >= -250 &&
          sheetTranslateY.value > collapsedOffset / 2);
      const nextOffset = shouldCollapse ? collapsedOffset : 0;

      sheetTranslateY.value = withTiming(nextOffset, {
        duration: 160,
        easing: Easing.out(Easing.cubic),
      });
    });

  const handleSelectExploreSchool = useCallback(
    (school: School) => {
      upsertSchool(school);
      setSchoolFocus(school);
      didSelectInitialSpotRef.current = false;
    },
    [setSchoolFocus, upsertSchool]
  );

  const resolveAddSpotSchool = useCallback(
    async (latitude: number, longitude: number): Promise<School | null> => {
      try {
        const fromApi = await fetchNearestSchoolClient(latitude, longitude);
        if (fromApi) {
          upsertSchool(fromApi);
          return fromApi;
        }
      } catch {
        // Use the closest hydrated campus if the lookup is offline.
      }

      // Never fall back to the campus the user had open — that attached
      // California pins to Brown when the map center / lookup was wrong.
      return nearestSchoolWithin(schools, { latitude, longitude });
    },
    [schools, upsertSchool]
  );

  const openAddSpotAt = useCallback(
    async (
      latitude: number,
      longitude: number,
      layer: 'default' | 'satellite'
    ) => {
      if (openingAddSpotRef.current) {
        return;
      }

      openingAddSpotRef.current = true;
      try {
        // Campus is assigned from geography (nearest school), never by forcing
        // the user to search/select one first.
        const addSchool = await resolveAddSpotSchool(latitude, longitude);

        const params = new URLSearchParams();
        params.set('lat', latitude.toString());
        params.set('lng', longitude.toString());
        params.set('layer', layer === 'satellite' ? 'satellite' : 'default');
        if (addSchool) {
          params.set('schoolId', addSchool.id);
          params.set('schoolName', addSchool.name);
        }
        guardedNavigate('add-spot', () => {
          router.push(`/add-spot?${params.toString()}`);
        });
      } finally {
        openingAddSpotRef.current = false;
      }
    },
    [resolveAddSpotSchool, router]
  );

  const handleAddSpotPress = () => {
    if (!session) {
      setLoginRequiredReason('default');
      setShowLoginRequired(true);
      return;
    }

    setSelectedSpotId(undefined);
    setSheetSpots([]);
    setSheetOriginId(undefined);

    let latitude = lastMapCenterRef.current.latitude;
    let longitude = lastMapCenterRef.current.longitude;
    // Bootstrap map center is Brown's placeholder, not a real pin. Prefer GPS
    // or force the user to pan before creating a spot there.
    if (isUnsetMapCenter(latitude, longitude)) {
      if (userLocation) {
        latitude = userLocation.latitude;
        longitude = userLocation.longitude;
      } else {
        Alert.alert(
          'Move the map first',
          'Pan to where the spot is, then tap add. The map was still on the default view.'
        );
        return;
      }
    }

    void openAddSpotAt(latitude, longitude, mapLayer);
  };

  const openDraftEditor = useCallback(
    (draftId: string) => {
      const draft = campusDrafts.find((item) => item.id === draftId);
      if (!draft) {
        return;
      }
      guardedNavigate(`add-spot-draft:${draft.id}`, () => {
        router.push({
          pathname: '/add-spot',
          params: {
            draftId: draft.id,
            schoolId: draft.schoolId,
            schoolName: draft.schoolName,
            lat: draft.latitude.toString(),
            lng: draft.longitude.toString(),
            layer: mapLayer,
          },
        });
      });
    },
    [campusDrafts, mapLayer, router]
  );

  const handleDraftsChipPress = () => {
    if (campusDrafts.length === 1) {
      openDraftEditor(campusDrafts[0].id);
      return;
    }

    guardedNavigate('profile-drafts', () => {
      router.push('/profile?tab=drafts');
    });
  };

  const openSheetForSpot = (spot: Spot, source: 'map' | 'navigation') => {
    selectionSourceRef.current = source;
    setSheetSpots(nearbySpotsForSheet(spots, spot));
    setSheetOriginId(spot.id);
    setSelectedSpotId(spot.id);
    sheetTranslateY.value = 0;
    sheetStartY.value = 0;
  };

  const clearSelectedSpot = () => {
    setSelectedSpotId(undefined);
    setSheetSpots([]);
    setSheetOriginId(undefined);
  };

  const goToSheetIndex = (index: number) => {
    if (index < 0 || index >= liveSheetSpots.length) {
      return;
    }

    const spot = liveSheetSpots[index];
    if (!spot) {
      return;
    }

    sheetListRef.current?.scrollToIndex({ index, animated: true });
    selectionSourceRef.current = 'map';
    setSelectedSpotId(spot.id);
    sheetTranslateY.value = withTiming(0, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
    triggerHaptic('selection');
  };

  const handleSheetScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / sheetWidth);
    const spot = liveSheetSpots[next];
    if (!spot || spot.id === selectedSpotId) {
      return;
    }

    selectionSourceRef.current = 'map';
    setSelectedSpotId(spot.id);
    sheetTranslateY.value = withTiming(0, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
    triggerHaptic('selection');
  };

  const openFullscreen = (photoIndex = 0) => {
    if (!selectedSpot) {
      return;
    }

    setFullscreenSpots(nearbySpotsForSheet(spots, selectedSpot));
    setFullscreenOriginId(selectedSpot.id);
    setFullscreenPhotoIndex(photoIndex);
    setFullscreenOpen(true);
  };

  const handleFullscreenSpotChange = (spot: Spot) => {
    selectionSourceRef.current = 'map';
    setSelectedSpotId(spot.id);
  };

  const handleLikePress = async (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target) {
      return;
    }

    const accessToken = session?.access_token;
    if (!accessToken) {
      setLoginRequiredReason('default');
      setShowLoginRequired(true);
      return;
    }

    try {
      await toggleSpotLike(
        target.id,
        target.likedByUser === true,
        accessToken
      );
    } catch (error) {
      Alert.alert(
        'Couldn’t update that like',
        toMutationError(error, 'Please try again.')
      );
    }
  };

  const handleOpenComments = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target) {
      return;
    }

    if (fullscreenOpen) {
      setCommentsCoveringViewer(true);
    }
    guardedNavigate(`comments:${target.id}`, () => {
      router.push({
        pathname: '/spot-comments',
        params: { spotId: target.id, spotName: target.name },
      });
    });
  };

  const handleReportProblemPress = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target || ownedSpotIds.includes(target.id)) {
      return;
    }

    if (!session?.access_token) {
      setLoginRequiredReason('spot_problem');
      setShowLoginRequired(true);
      return;
    }

    setFullscreenOpen(false);
    guardedNavigate(`spot-problem:${target.id}`, () => {
      router.push({
        pathname: '/help/spot-problem',
        params: { spotId: target.id, spotName: target.name },
      });
    });
  };

  const handleRequestRemovalPress = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target || ownedSpotIds.includes(target.id)) {
      return;
    }

    if (!session?.access_token) {
      setLoginRequiredReason('removal');
      setShowLoginRequired(true);
      return;
    }

    setFullscreenOpen(false);
    guardedNavigate(`spot-removal:${target.id}`, () => {
      router.push(
        `/request-spot-removal?spotId=${encodeURIComponent(target.id)}&spotName=${encodeURIComponent(target.name)}` as Href
      );
    });
  };

  const handleBlockCreatorPress = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    const blockedId = target?.creatorUserId;
    if (!target || ownedSpotIds.includes(target.id) || !blockedId) {
      return;
    }

    if (!session?.access_token) {
      setLoginRequiredReason('block');
      setShowLoginRequired(true);
      return;
    }

    const accessToken = session.access_token;
    const label = target.creatorUsername
      ? `@${target.creatorUsername}`
      : 'this account';
    Alert.alert(
      `Block ${label}?`,
      'You won’t see their spots or comments. You can undo this in Settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block user',
          onPress: () => {
            void blockUser(blockedId, accessToken, target.creatorUsername)
              .then(() => {
                triggerHaptic('success');
                if (selectedSpotId === target.id) {
                  setSelectedSpotId(undefined);
                }
              })
              .catch((caught: unknown) => {
                Alert.alert(
                  'Couldn’t block that user',
                  toMutationError(caught, 'Please try again.')
                );
              });
          },
        },
      ]
    );
  };

  const handleEditSelectedSpot = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target || !ownedSpotIds.includes(target.id) || deletingSpotId) {
      return;
    }

    setFullscreenOpen(false);
    guardedNavigate(`edit-spot:${target.id}`, () => {
      router.push(
        `/edit-spot?id=${encodeURIComponent(target.id)}&layer=${mapLayer}`
      );
    });
  };

  const handleContributePhotos = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target || deletingSpotId) {
      return;
    }
    if (!session) {
      setLoginRequiredReason('default');
      setShowLoginRequired(true);
      return;
    }

    setFullscreenOpen(false);
    guardedNavigate(`contribute-spot-photos:${target.id}`, () => {
      router.push(
        `/contribute-spot-photos?id=${encodeURIComponent(target.id)}`
      );
    });
  };

  const handleDeleteSelectedSpot = (spot?: Spot) => {
    const target = spot ?? selectedSpot;
    if (!target || !ownedSpotIds.includes(target.id) || deletingSpotId) {
      return;
    }

    triggerHaptic('warning');
    const spotToDelete = target;
    Alert.alert(
      'Delete this spot?',
      `"${spotToDelete.name}" will be gone for everyone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const accessToken = session?.access_token;
            if (!accessToken) {
              Alert.alert('Log in to delete a spot.');
              return;
            }

            setDeletingSpotId(spotToDelete.id);

            try {
              await deleteSpot(spotToDelete.id, accessToken);
              setFullscreenOpen(false);
              setSelectedSpotId(undefined);
              setSheetSpots([]);
              setSheetOriginId(undefined);
            } catch (error) {
              Alert.alert(
                'Couldn’t delete that spot',
                toMutationError(error, 'Please try again.')
              );
            } finally {
              setDeletingSpotId(null);
            }
          },
        },
      ]
    );
  };

  const handleWebViewMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as {
        type: string;
        id?: string;
        message?: string;
        latitude?: number;
        longitude?: number;
        minLat?: number;
        maxLat?: number;
        minLng?: number;
        maxLng?: number;
        layer?: string;
        bearing?: number;
      };

      // When the WebView finishes loading, it will notify us so we can send markers
      if (data.type === 'WEBVIEW_READY') {
        tileErrorCountRef.current = 0;
        webViewReadyRef.current = true;
        setMapStatus('ready');
        setMapError('');
        setMapBearing(0);
        lastMarkerJsonRef.current = '';
        sendMarkers(true);
        webViewRef.current?.injectJavaScript(`
          if (window.map && window.map.resize) { window.map.resize(); }
          if (typeof window.ensureSpotLayers === 'function') { window.ensureSpotLayers(); }
          if (typeof window.setupUserLocationLayers === 'function') { window.setupUserLocationLayers(); }
          if (typeof window.sendCenter === 'function') { window.sendCenter(); }
          true;
        `);
        const currentLocation = useLocationStore.getState().coords;
        if (currentLocation) {
          webViewRef.current?.injectJavaScript(
            buildSetUserLocationJavascript(
              currentLocation.latitude,
              currentLocation.longitude,
              currentLocation.accuracy
            )
          );
        }
        return;
      }

      if (data.type === 'TILE_DEGRADED') {
        setTilesDegraded(true);
        return;
      }

      if (data.type === 'TILE_ERROR') {
        tileErrorCountRef.current += 1;
        if (tileErrorCountRef.current < TILE_ERROR_THRESHOLD) {
          return;
        }

        // If the WebView already started, keep pins usable on a blank canvas.
        if (webViewReadyRef.current) {
          setTilesDegraded(true);
          return;
        }

        webViewReadyRef.current = false;
        setMapStatus('error');
        setMapError('Couldn’t load map tiles.');
        return;
      }

      if (data.type === 'CONSOLE_ERROR') {
        if (webViewReadyRef.current) {
          return;
        }
        if (
          typeof data.message === 'string' &&
          data.message.indexOf('Style is not done loading') !== -1
        ) {
          return;
        }

        webViewReadyRef.current = false;
        setMapStatus('error');
        setMapError(
          data.message && data.message.length > 0
            ? data.message
            : 'Couldn’t start the campus map.'
        );
        return;
      }

      if (data.type === 'LAYER_TOGGLED') {
        const layer = data.layer === 'satellite' ? 'satellite' : 'default';
        setMapLayer(layer);
        setSharedMapLayer(layer);
        return;
      }

      if (data.type === 'BEARING_CHANGED' && typeof data.bearing === 'number') {
        if (!Number.isFinite(data.bearing)) return;
        setMapBearing(data.bearing);
        return;
      }

      if (
        (data.type === 'CURRENT_BOUNDS' || data.type === 'CURRENT_CENTER') &&
        typeof data.latitude === 'number' &&
        typeof data.longitude === 'number'
      ) {
        lastMapCenterRef.current = {
          latitude: data.latitude,
          longitude: data.longitude,
        };
        const reportedBounds =
          typeof data.minLat === 'number' &&
          typeof data.maxLat === 'number' &&
          typeof data.minLng === 'number' &&
          typeof data.maxLng === 'number'
            ? {
                minLat: data.minLat,
                maxLat: data.maxLat,
                minLng: data.minLng,
                maxLng: data.maxLng,
              }
            : null;
        const cameraBounds = viewportForCamera(
          reportedBounds,
          data.latitude,
          data.longitude
        );
        if (cameraBounds) {
          setCurrentViewportBounds((current) => {
            if (!current) {
              return cameraBounds;
            }
            if (mapViewportBoundsNearlyEqual(current, cameraBounds)) {
              return current;
            }
            const loadedBounds = useSpotsStore.getState().mapBounds;
            if (
              !shouldOfferSearchThisArea(loadedBounds ?? current, cameraBounds)
            ) {
              return current;
            }
            return cameraBounds;
          });
        }
        return;
      }

      if (data.type === 'MARKER_PRESS' && typeof data.id === 'string') {
        const now = Date.now();
        const lastPress = lastMarkerPressRef.current;
        if (
          lastPress &&
          now - lastPress.at < 80 &&
          lastPress.id !== data.id
        ) {
          return;
        }
        lastMarkerPressRef.current = { id: data.id, at: now };
        triggerHaptic('selection');
        selectionSourceRef.current = 'map';

        if (data.id === selectedSpotId) {
          const collapsedOffset = Math.max(
            sheetHeight.value - COLLAPSED_SHEET_HEIGHT,
            0
          );

          sheetTranslateY.value = withTiming(collapsedOffset, {
            duration: 160,
            easing: Easing.out(Easing.cubic),
          });
          setSelectedSpotId(undefined);
          setSheetSpots([]);
          setSheetOriginId(undefined);
          return;
        }

        const pressed = spots.find((spot) => spot.id === data.id);
        if (pressed) {
          openSheetForSpot(pressed, 'map');
        } else {
          setSelectedSpotId(data.id);
        }
      }
    } catch {
      // Ignore malformed WebView messages.
    }
  };

  return (
    <View className="flex-1 bg-brand">
      {mapLibreJs === null || !spotsHydrated ? null : (
      <WebView
        accessibilityLabel={`${currentSchool ? `Campus map for ${currentSchool.name}` : 'Explore map'}. ${spots.length} skate ${spots.length === 1 ? 'spot' : 'spots'} available. Use the map or the accessible spot actions to select a spot.`}
        accessibilityActions={spotAccessibilityActions}
        onAccessibilityAction={(event) => {
          const spotId = event.nativeEvent.actionName.replace('select-', '');
          if (spots.some((spot) => spot.id === spotId)) {
            const pressed = spots.find((spot) => spot.id === spotId);
            if (pressed) {
              openSheetForSpot(pressed, 'map');
            }
          }
        }}
        key={`${MAP_MARKER_SCHEMA}-${mapAttempt}`}
        ref={webViewRef}
        style={{ flex: 1, backgroundColor: 'transparent', elevation: 0 }}
        allowsLinkPreview={false}
        originWhitelist={['*']}
        source={webViewSource}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        mixedContentMode="always"
        // MapLibre WebGL needs a hardware layer on many Android WebViews.
        androidLayerType="hardware"
        setSupportMultipleWindows={false}
        onContentProcessDidTerminate={retryMap}
        onRenderProcessGone={retryMap}
        onLoadStart={() => {
          webViewReadyRef.current = false;
          tileErrorCountRef.current = 0;
          setMapStatus('loading');
          setMapError('');
        }}
        onError={() => {
          webViewReadyRef.current = false;
          setMapStatus('error');
          setMapError('Couldn’t load the campus map.');
        }}
        onHttpError={() => {
          // Tile and CDN misses must not hide cached pins.
          if (webViewReadyRef.current) {
            setTilesDegraded(true);
          }
        }}
        onMessage={handleWebViewMessage}
      />
      )}
      <MapExploreChrome
        topInset={insets.top}
        savedSchoolIds={favoriteSchoolIds}
        onSelectSchool={handleSelectExploreSchool}
        onToggleSaveResult={(school) => {
          upsertSchool(school);
          toggleFavoriteSchool(school);
        }}
        onSearchActiveChange={(active) => {
          if (active) {
            clearSelectedSpot();
          }
        }}
      />
      <View
        className="absolute left-4 z-[999] gap-2.5"
        style={{ bottom: 48 }}
        accessibilityRole="toolbar"
        accessibilityLabel="Map navigation"
      >
        <MapCompassButton
          disabled={mapStatus !== 'ready'}
          onPress={() => {
            webViewRef.current?.injectJavaScript(
              `if (window.resetMapNorth) { window.resetMapNorth(); } true;`
            );
          }}
        />
        <FeedbackPressable
          haptic="selection"
          onPress={() => {
            webViewRef.current?.injectJavaScript(`window.toggleLayer(); true;`);
          }}
          disabled={mapStatus !== 'ready'}
          className="h-14 w-14 items-center justify-center rounded-full bg-white"
          style={styles.mapControl}
          accessibilityLabel={
            mapLayer === 'satellite'
              ? 'Switch to standard map'
              : 'Switch to satellite map'
          }
          accessibilityRole="button"
          accessibilityState={{
            disabled: mapStatus !== 'ready',
            selected: mapLayer === 'satellite',
          }}
        >
          <Image source={images.layers} style={styles.mapControlIcon} />
        </FeedbackPressable>
        <FeedbackPressable
          haptic="light"
          onPress={handleGoToMyLocation}
          disabled={mapStatus !== 'ready'}
          className="h-14 w-14 items-center justify-center rounded-full bg-white"
          style={styles.mapControl}
          accessibilityRole="button"
          accessibilityLabel="Go to my location"
          accessibilityHint="Moves the map to your current location"
          accessibilityState={{
            disabled: mapStatus !== 'ready',
            busy:
              userLocationStatus === 'requesting' && userLocation == null,
          }}
        >
          {userLocationStatus === 'requesting' && userLocation == null ? (
            <ActivityIndicator color={colors.brand} />
          ) : (
            <Ionicons name="locate" size={26} color={colors.brand} />
          )}
        </FeedbackPressable>
      </View>
      <View
        className="absolute right-4 z-[999] items-end"
        style={{ bottom: 12 }}
      >
        {campusDrafts.length > 0 ? (
          <FeedbackPressable
            haptic="light"
            onPress={handleDraftsChipPress}
            className="mb-3 flex-row items-center rounded-full bg-white px-4 py-2.5"
            style={styles.mapControl}
            accessibilityRole="button"
            accessibilityLabel={
              campusDrafts.length === 1
                ? 'Continue campus draft'
                : `Open drafts, ${campusDrafts.length} on this campus`
            }
            accessibilityHint={
              campusDrafts.length === 1
                ? 'Opens the draft you started on this campus'
                : 'Opens your drafts list'
            }
          >
            <Feather name="edit-3" size={16} color={colors.brand} />
            <Text className="ml-2 font-outfit-bold text-sm text-brand">
              Drafts ({campusDrafts.length})
            </Text>
          </FeedbackPressable>
        ) : null}
        <FeedbackPressable
          haptic="light"
          pressLockMs={700}
          className="h-16 w-16 items-center justify-center rounded-full bg-accent"
          style={styles.fab}
          onPress={handleAddSpotPress}
          accessibilityLabel="Add new spot"
          accessibilityRole="button"
          accessibilityHint="Opens the form to add a skate spot"
        >
          <Feather name="plus" size={32} color={colors.brand} />
        </FeedbackPressable>
      </View>
      <FeedbackPressable
        onPress={() => setShowAttribution(true)}
        disabled={mapStatus !== 'ready'}
        className="absolute left-4 z-[998] max-w-[70%] self-start rounded-full bg-black/40 px-2.5 py-1"
        style={{ bottom: 10 }}
        accessibilityRole="button"
        accessibilityLabel="Map attribution"
        accessibilityHint="Shows full credit for the active map layer"
        accessibilityState={{ disabled: mapStatus !== 'ready' }}
      >
        <Text
          className="font-outfit-medium text-sm leading-4 text-white"
          numberOfLines={1}
        >
          {MAP_ATTRIBUTION_SHORT[mapLayer]}
        </Text>
      </FeedbackPressable>
      <LoginRequiredModal
        visible={showLoginRequired}
        onCancel={() => setShowLoginRequired(false)}
        title={
          loginRequiredReason === 'removal'
            ? 'Sign up to request removal'
            : loginRequiredReason === 'spot_problem'
              ? 'Sign up to report a problem'
              : loginRequiredReason === 'block'
                ? 'Sign up to block this user'
                : undefined
        }
        message={
          loginRequiredReason === 'removal'
            ? 'You can still browse campuses. Sign up if you want to request that a spot be removed.'
            : loginRequiredReason === 'spot_problem'
              ? 'You can still browse campuses. Sign up if you want to report a problem with this spot.'
              : loginRequiredReason === 'block'
                ? 'You can still browse campuses. Sign up if you want to block this user.'
                : undefined
        }
      />
      <SpotFullscreenViewer
        visible={fullscreenOpen && !commentsCoveringViewer}
        spots={viewerSpots}
        initialSpotId={fullscreenOriginId ?? selectedSpot?.id ?? ''}
        initialPhotoIndex={fullscreenPhotoIndex}
        variant="map"
        originSpotId={fullscreenOriginId}
        onClose={() => {
          setFullscreenOpen(false);
          if (selectedSpot) {
            setSheetSpots(nearbySpotsForSheet(spots, selectedSpot));
            setSheetOriginId(selectedSpot.id);
          }
        }}
        onChangeSpot={handleFullscreenSpotChange}
        onLike={(spot) => {
          void handleLikePress(spot);
        }}
        onOpenComments={handleOpenComments}
        ownedSpotIds={ownedSpotIds}
        reportedSpotIds={reportedSpotIds}
        mySpotsLoading={myLoading}
        isSignedIn={Boolean(session)}
        deletingSpotId={deletingSpotId}
        onEdit={handleEditSelectedSpot}
        onDelete={handleDeleteSelectedSpot}
        onReportProblem={handleReportProblemPress}
        onRequestRemoval={handleRequestRemovalPress}
      />
      <Modal
        visible={showAttribution}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAttribution(false)}
      >
        <View
          className="flex-1 justify-end bg-black/30"
          accessibilityViewIsModal
          accessibilityLabel="Map attribution"
        >
          <Pressable
            className="absolute inset-0"
            onPress={() => setShowAttribution(false)}
            accessibilityRole="button"
            accessibilityLabel="Close map attribution"
          />
          <View
            className="rounded-t-2xl bg-field px-5 pt-3"
            style={[styles.attributionSheet, { paddingBottom: Math.max(insets.bottom, 16) }]}
          >
            <View className="mb-4 h-1.5 w-12 self-center rounded-full bg-accent" />
            <View className="min-h-12 flex-row items-start justify-between gap-3">
              <Text className="min-w-0 flex-1 font-outfit-bold text-xl text-ink">
                Map attribution
              </Text>
              <FeedbackPressable
                haptic="selection"
                onPress={() => setShowAttribution(false)}
                className="h-10 w-10 items-center justify-center rounded-full bg-surface-soft"
                accessibilityRole="button"
                accessibilityLabel="Close map attribution"
              >
                <Ionicons name="close" size={18} color={colors.muted} />
              </FeedbackPressable>
            </View>
            <View className="mt-4 pb-6">
              <Text className="font-outfit-medium text-sm text-muted-strong">
                {MAP_ATTRIBUTIONS[mapLayer]}
              </Text>
            </View>
          </View>
        </View>
      </Modal>

      {mapStatus === 'loading' ? (
        <View
          className="absolute inset-0 z-40 items-center justify-center bg-brand/90 px-8"
          style={{ top: insets.top + exploreChromeHeight }}
        >
          <ActivityIndicator color="#FFFFFF" />
          <Text className="mt-3 text-center font-outfit-medium text-base text-white">
            Loading campus map…
          </Text>
        </View>
      ) : mapStatus === 'error' ? (
        <View
          className="absolute inset-0 z-40 items-center justify-center bg-brand/95 px-8"
          accessibilityLabel={`Map unavailable. ${mapError || 'Check your connection and try again.'}`}
        >
          <Text className="text-center font-outfit-bold text-xl text-white">
            Map unavailable
          </Text>
          <Text className="mt-2 text-center font-outfit-medium text-base text-white">
            Check your connection and try again.
          </Text>
          <FeedbackPressable
            onPress={retryMap}
            className="mt-5 rounded-2xl bg-accent px-6 py-3"
            accessibilityRole="button"
            accessibilityLabel="Retry loading campus map"
          >
            <Text className="font-outfit-bold text-base text-brand">Retry</Text>
          </FeedbackPressable>
        </View>
      ) : null}

      {mapStatus === 'ready' && tilesDegraded ? (
        <View
          className="absolute left-4 right-4 z-40"
          style={{ top: mapStatusBannerTop }}
        >
          <StaleCacheBanner
            message="Map tiles unavailable. Pins still work — retry when you’re online."
            onRetry={retryMap}
            retryAccessibilityLabel="Retry loading map tiles"
          />
        </View>
      ) : mapStatus === 'ready' && error && spots.length > 0 ? (
        <View
          className="absolute left-4 right-4 z-40"
          style={{ top: mapStatusBannerTop }}
        >
          <StaleCacheBanner
            message={
              spotsFromCache ? OFFLINE_MAP_SPOTS_MESSAGE : STALE_SPOTS_MESSAGE
            }
            onRetry={retrySpots}
            retryAccessibilityLabel="Retry loading skate spots"
          />
        </View>
      ) : mapStatus === 'ready' && error ? (
        <View
          className="absolute left-4 right-4 z-40 rounded-2xl border border-errorBorder bg-field px-4 py-3"
          style={{ top: mapStatusBannerTop }}
        >
            <View className="flex-row items-start justify-between">
            <View className="flex-1 pr-3">
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                className="font-outfit-bold text-sm text-errorText"
              >
                Spots unavailable
              </Text>
              <Text className="mt-0.5 font-outfit-medium text-xs text-muted-strong">
                Map’s up, but spots didn’t load.
              </Text>
            </View>
            <FeedbackPressable
              onPress={retrySpots}
              className="rounded-xl bg-accent px-4 py-2"
              accessibilityRole="button"
              accessibilityLabel="Retry loading skate spots"
            >
              <Text className="font-outfit-bold text-xs text-brand">Retry</Text>
            </FeedbackPressable>
          </View>
        </View>
      ) : mapStatus === 'ready' && spots.length === 0 && (loading || !spotsFetchedAt) ? (
        <View
          className="absolute left-0 right-0 z-40 items-center"
          style={{ top: mapStatusBannerTop }}
        >
          <View className="flex-row items-center rounded-full bg-white px-3 py-1.5">
            <ActivityIndicator size="small" color={colors.brand} />
            <Text className="ml-2 font-outfit-medium text-xs text-brand">
              Loading spots…
            </Text>
          </View>
        </View>
      ) : null}

      {mapStatus === 'ready' &&
      !loading &&
      !error &&
      spotsFetchedAt &&
      spots.length === 0 &&
      !emptySpotsNoticeDismissed ? (
        <View className="absolute left-6 right-6 top-1/2 z-30 -translate-y-1/2 items-center rounded-2xl bg-field px-6 py-6">
            <FeedbackPressable
              haptic="selection"
              onPress={() => setEmptySpotsNoticeDismissed(true)}
              className="absolute right-3 top-3 h-10 w-10 items-center justify-center rounded-full bg-surface-soft"
              accessibilityRole="button"
              accessibilityLabel="Dismiss empty campus message"
              accessibilityHint="Hides this message so you can move around the map"
            >
              <Ionicons name="close" size={18} color={colors.muted} />
            </FeedbackPressable>
            <Feather name="map-pin" size={28} color={colors.accent} />
            <Text className="mt-3 text-center font-outfit-bold text-xl text-ink">
              No skate spots here yet
            </Text>
            <Text className="mt-1.5 text-center font-outfit-medium text-sm text-muted-strong">
              Be the first to drop a spot.
            </Text>
            <FeedbackPressable
              onPress={handleAddSpotPress}
              pressLockMs={700}
              className="mt-5 rounded-2xl bg-accent px-5 py-3"
              accessibilityRole="button"
              accessibilityLabel="Add the first spot"
            >
              <Text className="font-outfit-bold text-base text-brand">Add the first spot</Text>
            </FeedbackPressable>
        </View>
      ) : null}

      {selectedSpot && liveSheetSpots.length > 0 ? (
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel={`${selectedSpot.name} spot details`}
          entering={SlideInDown.duration(140)}
          exiting={SlideOutDown.duration(120)}
          onLayout={(event) => {
            const nextHeight = event.nativeEvent.layout.height;
            sheetHeight.value = nextHeight;
            setSheetLayoutHeight(nextHeight);
          }}
          style={[
            styles.sheet,
            isTabletLayout && {
              left: TABLET_SHEET_INSET,
              right: undefined,
              width: tabletSheetWidth,
            },
            {
              ...(liveSheetSpots.length > 1
                ? { height: sheetBodyHeight }
                : { maxHeight: sheetBodyHeight }),
              paddingBottom: Math.max(insets.bottom, 16),
            },
            sheetAnimatedStyle,
          ]}
        >
          <GestureDetector gesture={sheetPanGesture}>
            <View className={liveSheetSpots.length > 1 ? 'mb-2' : 'mb-3'}>
              {liveSheetSpots.length > 1 ? (
                <>
                  <View className="h-1.5 w-12 self-center rounded-full bg-accent" />
                  <View className="mt-3 flex-row items-center px-5">
                  <FeedbackPressable
                    haptic="selection"
                    onPress={() =>
                      goToSheetIndex(
                        Math.max(
                          0,
                          liveSheetSpots.findIndex(
                            (item) => item.id === selectedSpot.id
                          ) - 1
                        )
                      )
                    }
                    disabled={selectedSpot.id === liveSheetSpots[0]?.id}
                    className="h-9 w-9 items-center justify-center rounded-full bg-surface-soft"
                    accessibilityRole="button"
                    accessibilityLabel="Previous nearby spot"
                  >
                    <Feather
                      name="chevron-left"
                      size={18}
                      color={
                        selectedSpot.id === liveSheetSpots[0]?.id
                          ? colors.mutedSoft
                          : colors.ink
                      }
                    />
                  </FeedbackPressable>
                  <Text
                    className="min-w-0 flex-1 text-center font-outfit-semibold text-xs text-muted"
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {liveSheetSpots.findIndex(
                      (item) => item.id === selectedSpot.id
                    ) + 1}{' '}
                    of {liveSheetSpots.length} nearby
                  </Text>
                  <FeedbackPressable
                    haptic="selection"
                    onPress={() =>
                      goToSheetIndex(
                        Math.min(
                          liveSheetSpots.length - 1,
                          liveSheetSpots.findIndex(
                            (item) => item.id === selectedSpot.id
                          ) + 1
                        )
                      )
                    }
                    disabled={
                      selectedSpot.id ===
                      liveSheetSpots[liveSheetSpots.length - 1]?.id
                    }
                    className="mr-2 h-9 w-9 items-center justify-center rounded-full bg-surface-soft"
                    accessibilityRole="button"
                    accessibilityLabel="Next nearby spot"
                  >
                    <Feather
                      name="chevron-right"
                      size={18}
                      color={
                        selectedSpot.id ===
                        liveSheetSpots[liveSheetSpots.length - 1]?.id
                          ? colors.mutedSoft
                          : colors.ink
                      }
                    />
                  </FeedbackPressable>
                  <FeedbackPressable
                    haptic="selection"
                    onPress={clearSelectedSpot}
                    className="h-10 w-10 items-center justify-center rounded-full bg-surface-soft"
                    accessibilityRole="button"
                    accessibilityLabel={`Close ${selectedSpot.name} details`}
                  >
                    <Ionicons name="close" size={18} color={colors.muted} />
                  </FeedbackPressable>
                </View>
                </>
              ) : (
                <View className="h-10 justify-center">
                  <View className="h-1.5 w-12 self-center rounded-full bg-accent" />
                  <FeedbackPressable
                    haptic="selection"
                    onPress={clearSelectedSpot}
                    className="absolute right-5 top-0 h-10 w-10 items-center justify-center rounded-full bg-surface-soft"
                    accessibilityRole="button"
                    accessibilityLabel={`Close ${selectedSpot.name} details`}
                  >
                    <Ionicons name="close" size={18} color={colors.muted} />
                  </FeedbackPressable>
                </View>
              )}
            </View>
          </GestureDetector>

          {liveSheetSpots.length > 1 ? (
          <FlatList
            ref={sheetListRef}
            style={{ flex: 1 }}
            data={liveSheetSpots}
            key={sheetOriginId ?? selectedSpot.id}
            keyExtractor={(item) => item.id}
            horizontal
            pagingEnabled
            nestedScrollEnabled
            directionalLockEnabled
            showsHorizontalScrollIndicator={false}
            getItemLayout={(_data, index) => ({
              length: sheetWidth,
              offset: sheetWidth * index,
              index,
            })}
            initialScrollIndex={0}
            onMomentumScrollEnd={handleSheetScrollEnd}
            extraData={commentCounts}
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            windowSize={3}
            removeClippedSubviews
            renderItem={({ item }) => (
              <MapSpotSheetPage
                spot={item}
                width={sheetWidth}
                commentCount={
                  commentCounts[item.id] ?? item.commentCount ?? 0
                }
                isOwned={ownedSpotIds.includes(item.id)}
                wasReported={reportedSpotIds.includes(item.id)}
                canShowRemoval={
                  !ownedSpotIds.includes(item.id) &&
                  (!session || !myLoading)
                }
                deletingSpotId={deletingSpotId}
                onOpenFullscreen={openFullscreen}
                onLike={() => {
                  void handleLikePress(item);
                }}
                onOpenComments={() => handleOpenComments(item)}
                onEdit={() => handleEditSelectedSpot(item)}
                onDelete={() => handleDeleteSelectedSpot(item)}
                onContributePhotos={() => handleContributePhotos(item)}
                onReportProblem={() => handleReportProblemPress(item)}
                onRequestRemoval={() => handleRequestRemovalPress(item)}
                onBlockCreator={() => handleBlockCreatorPress(item)}
              />
            )}
          />
          ) : (
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              showsVerticalScrollIndicator={false}
              nestedScrollEnabled
              directionalLockEnabled
              keyboardShouldPersistTaps="handled"
            >
              <MapSpotSheetPage
                spot={selectedSpot}
                width={sheetWidth}
                fill={false}
                commentCount={
                  commentCounts[selectedSpot.id] ??
                  selectedSpot.commentCount ??
                  0
                }
                isOwned={ownedSpotIds.includes(selectedSpot.id)}
                wasReported={reportedSpotIds.includes(selectedSpot.id)}
                canShowRemoval={
                  !ownedSpotIds.includes(selectedSpot.id) &&
                  (!session || !myLoading)
                }
                deletingSpotId={deletingSpotId}
                onOpenFullscreen={openFullscreen}
                onLike={() => {
                  void handleLikePress(selectedSpot);
                }}
                onOpenComments={() => handleOpenComments(selectedSpot)}
                onEdit={() => handleEditSelectedSpot(selectedSpot)}
                onDelete={() => handleDeleteSelectedSpot(selectedSpot)}
                onContributePhotos={() =>
                  handleContributePhotos(selectedSpot)
                }
                onReportProblem={() =>
                  handleReportProblemPress(selectedSpot)
                }
                onRequestRemoval={() =>
                  handleRequestRemovalPress(selectedSpot)
                }
                onBlockCreator={() => handleBlockCreatorPress(selectedSpot)}
              />
            </ScrollView>
          )}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  attributionSheet: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 16,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1000,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: colors.field,
    paddingTop: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 16,
  },
  mapControl: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 6,
  },
  mapControlIcon: {
    width: 26,
    height: 26,
    tintColor: colors.brand,
  },
  fab: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 8,
  },
});
