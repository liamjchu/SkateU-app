import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    StyleSheet,
    Text,
    View
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import IMAGES from '../constants/images';
import { colors } from '../constants/colors';
import { useIsTabletLayout } from '../hooks/useIsTabletLayout';
import { useMapLibreJs } from '../hooks/useMapLibreJs';
import { useUserLocation } from '../hooks/useUserLocation';
import { goToMyLocation } from '../lib/goToMyLocation';
import { useLocationStore } from '../store/locationStore';
import {
    buildGoToUserLocationJavascript,
    buildSetUserLocationJavascript,
    CLEAR_USER_LOCATION_JAVASCRIPT,
} from '../lib/leafletUserLocation';
import { buildLocationPickerHtml } from '../lib/locationPickerMap';
import { MAP_TILES_UNAVAILABLE_GPS } from '../lib/readCache';
import { MAP_WEBVIEW_BASE_URL } from '../lib/openFreeMap';
import type { MapLayer } from '../store/mapViewStore';
import FeedbackPressable from './FeedbackPressable';
import MapCompassButton from './MapCompassButton';

export type LayerType = MapLayer;
/** `degraded` = tiles failed; pin still tracks GPS / last known coords. */
export type LocationPickerStatus = 'loading' | 'ready' | 'degraded' | 'error';

type LocationPickerWebViewMessage =
  | { type: 'WEBVIEW_READY' }
  | { type: 'CONSOLE_ERROR'; message?: unknown }
  | { type: 'LAYER_TOGGLED'; layer?: unknown }
  | { type: 'BEARING_CHANGED'; bearing?: unknown }
  | { type: 'CENTER_CHANGED'; latitude?: unknown; longitude?: unknown }
  | { type: 'INTERACTION_START' }
  | { type: 'INTERACTION_END' };

function isLocationPickerWebViewMessage(
  value: unknown
): value is LocationPickerWebViewMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string'
  );
}

type LocationPickerProps = {
  initialLatitude: number;
  initialLongitude: number;
  initialLayer: LayerType;
  onLocationChange: (latitude: number, longitude: number) => void;
  onStatusChange?: (status: LocationPickerStatus, error: string) => void;
  onInteractionChange?: (isInteracting: boolean) => void;
};

export default function LocationPicker({
  initialLatitude,
  initialLongitude,
  initialLayer,
  onLocationChange,
  onStatusChange,
  onInteractionChange,
}: LocationPickerProps) {
  const isTabletLayout = useIsTabletLayout();
  const isFocused = useIsFocused();
  const mapLibreJs = useMapLibreJs();
  const webViewRef = useRef<WebView>(null);
  const mapLayerRef = useRef<LayerType>(initialLayer);
  const [mapLayer, setMapLayer] = useState<LayerType>(initialLayer);
  const [webViewAttempt, setWebViewAttempt] = useState(0);
  const [mapStatus, setMapStatus] =
    useState<LocationPickerStatus>('loading');
  const [mapError, setMapError] = useState('');
  const [mapBearing, setMapBearing] = useState(0);
  const locationTracking =
    isFocused && (mapStatus === 'ready' || mapStatus === 'degraded');
  const {
    coords: userLocation,
    status: userLocationStatus,
    requestPermission: requestUserLocationPermission,
  } = useUserLocation(locationTracking);

  const initialRef = useRef({
    latitude: initialLatitude,
    longitude: initialLongitude,
    layer: initialLayer,
  });

  const [selectedLatitude, setSelectedLatitude] =
    useState<number>(initialLatitude);

  const [selectedLongitude, setSelectedLongitude] =
    useState<number>(initialLongitude);

  useEffect(() => {
    if (mapStatus === 'ready' || mapStatus === 'degraded') {
      onLocationChange(selectedLatitude, selectedLongitude);
    }
  }, [mapStatus, onLocationChange, selectedLatitude, selectedLongitude]);

  // In degraded mode, keep the pin on GPS when the user grants location.
  useEffect(() => {
    if (mapStatus !== 'degraded' || !userLocation) {
      return;
    }
    setSelectedLatitude(userLocation.latitude);
    setSelectedLongitude(userLocation.longitude);
  }, [mapStatus, userLocation]);

  useEffect(() => {
    onStatusChange?.(mapStatus, mapError);
  }, [mapError, mapStatus, onStatusChange]);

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

  const enterDegradedMode = useCallback((message?: string) => {
    setMapStatus('degraded');
    setMapError(message && message.length > 0 ? message : MAP_TILES_UNAVAILABLE_GPS);
  }, []);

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
        if (mapStatus === 'degraded') {
          setSelectedLatitude(coords.latitude);
          setSelectedLongitude(coords.longitude);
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
            undefined,
            coords.latitude,
            coords.longitude
          )
        );
      },
    });
  }, [
    mapStatus,
    requestUserLocationPermission,
    userLocation,
    userLocationStatus,
  ]);

  const html = useMemo(
    () =>
      buildLocationPickerHtml({
        ...initialRef.current,
        mapLibreJs: mapLibreJs ?? '',
      }),
    [mapLibreJs]
  );

  const webViewSource = useMemo(
    () => ({ html, baseUrl: MAP_WEBVIEW_BASE_URL }),
    [html]
  );

  useEffect(() => {
    if (mapStatus !== 'loading') {
      return;
    }

    const timeout = setTimeout(() => {
      enterDegradedMode('The location map took too long to load.');
    }, 12_000);

    return () => clearTimeout(timeout);
  }, [enterDegradedMode, mapStatus, webViewAttempt]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data: unknown = JSON.parse(event.nativeEvent.data);
      if (!isLocationPickerWebViewMessage(data)) {
        return;
      }

      if (data.type === 'WEBVIEW_READY') {
        setMapStatus('ready');
        setMapError('');
        setMapBearing(0);
        webViewRef.current?.injectJavaScript(
          `if (window.setMapLayer) { window.setMapLayer('${mapLayerRef.current}'); } true;`
        );
      }

      if (data.type === 'CONSOLE_ERROR') {
        enterDegradedMode(
          typeof data.message === 'string' && data.message.length > 0
            ? data.message
            : MAP_TILES_UNAVAILABLE_GPS
        );
      }

      if (data.type === 'LAYER_TOGGLED') {
        const layer: LayerType =
          data.layer === 'satellite' ? 'satellite' : 'default';
        mapLayerRef.current = layer;
        setMapLayer(layer);
      }

      if (data.type === 'BEARING_CHANGED' && typeof data.bearing === 'number') {
        if (Number.isFinite(data.bearing)) {
          setMapBearing(((data.bearing % 360) + 360) % 360);
        }
      }

      if (
        data.type === 'CENTER_CHANGED' &&
        typeof data.latitude === 'number' &&
        typeof data.longitude === 'number'
      ) {
        setSelectedLatitude(data.latitude);
        setSelectedLongitude(data.longitude);
      }

      if (data.type === 'INTERACTION_START') {
        onInteractionChange?.(true);
      }

      if (data.type === 'INTERACTION_END') {
        onInteractionChange?.(false);
      }
    } catch {
      // Ignore malformed WebView messages.
    }
  };

  const retryMap = () => {
    setMapError('');
    setMapStatus('loading');
    setWebViewAttempt((attempt) => attempt + 1);
  };

  return (
    <View className="overflow-hidden rounded-2xl bg-field">
      <View
        className="relative bg-black"
        style={{ height: isTabletLayout ? 320 : 224 }}
      >
        {mapLibreJs === null ? null : (
        <WebView
          key={webViewAttempt}
          accessibilityLabel="Interactive map. Drag to choose the spot location."
          accessible
          ref={webViewRef}
          originWhitelist={['*']}
          source={webViewSource}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="always"
          androidLayerType="hardware"
          setSupportMultipleWindows={false}
          onContentProcessDidTerminate={retryMap}
          onRenderProcessGone={retryMap}
          onLoadStart={() => {
            setMapStatus('loading');
            setMapError('');
          }}
          onError={() => {
            enterDegradedMode(MAP_TILES_UNAVAILABLE_GPS);
          }}
          onHttpError={() => {
            enterDegradedMode(MAP_TILES_UNAVAILABLE_GPS);
          }}
          onMessage={handleMessage}
          style={{ flex: 1, backgroundColor: colors.brand }}
        />
        )}

        {mapStatus === 'loading' || mapStatus === 'error' ? (
          <View
            className="absolute inset-0 items-center justify-center bg-brand/90 px-6"
            accessibilityLabel={`Location map unavailable. ${mapError || 'Check your connection and try again.'}`}
          >
            {mapStatus === 'loading' ? (
              <>
                <ActivityIndicator color="#FFFFFF" />
                <Text className="mt-3 text-center font-outfit-medium text-sm text-white">
                  Loading location map…
                </Text>
              </>
            ) : (
              <>
                <Text className="text-center font-outfit-bold text-base text-white">
                  Location map unavailable
                </Text>
                <Text className="mt-1 text-center font-outfit-medium text-sm text-white">
                  Check your connection and try again.
                </Text>
                <FeedbackPressable
                  onPress={retryMap}
                  className="mt-4 rounded-xl bg-accent px-5 py-2.5"
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading location map"
                >
                  <Text className="font-outfit-bold text-sm text-brand">Retry</Text>
                </FeedbackPressable>
              </>
            )}
          </View>
        ) : null}
        {mapStatus === 'degraded' ? (
          <View
            className="absolute inset-0 items-center justify-center bg-brand px-6"
            accessibilityLabel={MAP_TILES_UNAVAILABLE_GPS}
          >
            <Text className="text-center font-outfit-bold text-base text-white">
              {MAP_TILES_UNAVAILABLE_GPS}
            </Text>
            <Text className="mt-2 text-center font-outfit-medium text-sm text-white/80">
              Your pin uses GPS or the last map position. You can still save a
              draft.
            </Text>
            <Text className="mt-3 text-center font-outfit-medium text-xs text-white/70">
              {selectedLatitude.toFixed(5)}, {selectedLongitude.toFixed(5)}
            </Text>
            <View className="mt-4 flex-row items-center gap-3">
              <FeedbackPressable
                haptic="light"
                onPress={handleGoToMyLocation}
                className="rounded-xl bg-white px-4 py-2.5"
                accessibilityRole="button"
                accessibilityLabel="Use my GPS location"
                accessibilityState={{
                  busy:
                    userLocationStatus === 'requesting' && userLocation == null,
                }}
              >
                {userLocationStatus === 'requesting' && userLocation == null ? (
                  <ActivityIndicator color={colors.brand} />
                ) : (
                  <Text className="font-outfit-bold text-sm text-brand">
                    Use GPS
                  </Text>
                )}
              </FeedbackPressable>
              <FeedbackPressable
                onPress={retryMap}
                className="rounded-xl bg-accent px-4 py-2.5"
                accessibilityRole="button"
                accessibilityLabel="Retry loading location map"
              >
                <Text className="font-outfit-bold text-sm text-brand">Retry map</Text>
              </FeedbackPressable>
            </View>
          </View>
        ) : null}
        {mapStatus === 'ready' || mapStatus === 'degraded' ? (
          <View className="absolute left-3 top-3 z-10 gap-2">
            {mapStatus === 'ready' ? (
              <MapCompassButton
                size="sm"
                bearing={mapBearing}
                onPress={() => {
                  webViewRef.current?.injectJavaScript(
                    `if (window.resetMapNorth) { window.resetMapNorth(); } true;`
                  );
                }}
              />
            ) : null}
            {mapStatus === 'ready' ? (
              <FeedbackPressable
                haptic="light"
                onPress={handleGoToMyLocation}
                className="h-11 w-11 items-center justify-center rounded-full bg-white"
                style={styles.mapControl}
                accessibilityRole="button"
                accessibilityLabel="Go to my location"
                accessibilityHint="Moves the pin to your current location"
                accessibilityState={{
                  busy:
                    userLocationStatus === 'requesting' && userLocation == null,
                }}
              >
                {userLocationStatus === 'requesting' && userLocation == null ? (
                  <ActivityIndicator color={colors.brand} />
                ) : (
                  <Ionicons name="locate" size={20} color={colors.brand} />
                )}
              </FeedbackPressable>
            ) : null}
          </View>
        ) : null}
        {mapStatus === 'ready' ? (
          <FeedbackPressable
            haptic="selection"
            onPress={() => {
              webViewRef.current?.injectJavaScript(
                `window.toggleLayer(); true;`
              );
            }}
            className="absolute right-3 top-3 z-10 h-11 w-11 items-center justify-center rounded-full bg-white"
            style={styles.mapControl}
            accessibilityRole="button"
            accessibilityLabel={
              mapLayer === 'satellite'
                ? 'Switch to standard map'
                : 'Switch to satellite map'
            }
            accessibilityState={{ selected: mapLayer === 'satellite' }}
          >
            <Image source={IMAGES.layers} style={styles.layersIcon} />
          </FeedbackPressable>
        ) : null}
        {mapStatus === 'ready' ? (
          <View className="absolute left-1/2 top-1/2 h-[60px] w-[50px] -ml-[25px] -mt-[50px] items-center justify-start pointer-events-none">
            <Image
              source={IMAGES.markerShadow}
              className="absolute left-[12px] top-[8px] h-[41px] w-[41px]"
              accessible={false}
            />

            <Svg width={50} height={50} viewBox="0 0 24 24">
              <Path
                d="M12 22s7-6.4 7-12a7 7 0 1 0-14 0c0 5.6 7 12 7 12z"
                fill={colors.accent}
                stroke={colors.brand}
                strokeWidth={1.5}
                strokeLinejoin="round"
              />
              <Circle cx="12" cy="10" r="2.5" fill={colors.white} />
            </Svg>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mapControl: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 6,
  },
  layersIcon: {
    width: 18,
    height: 18,
    tintColor: colors.brand,
  },
});