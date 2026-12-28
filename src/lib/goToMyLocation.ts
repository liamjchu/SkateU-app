import { Alert, Linking } from 'react-native';

import type { UserLocationStatus } from '../hooks/useUserLocation';
import { useLocationStore } from '../store/locationStore';
import { getExpoLocation } from './expoLocation';
import { readUserCoordinates } from './readUserCoordinates';

type GoToMyLocationOptions = {
  status: UserLocationStatus;
  hasCoords: boolean;
  requestPermission: () => Promise<boolean>;
  onGoToLocation: () => void;
};

function showSettingsAlert(title: string, message: string): void {
  Alert.alert(title, message, [
    { text: 'Not now', style: 'cancel' },
    {
      text: 'Open Settings',
      onPress: () => {
        void Linking.openSettings();
      },
    },
  ]);
}

function showLocationAlert(title: string, message: string): void {
  Alert.alert(title, message);
}

async function readAndStoreCoordinates(): Promise<boolean> {
  const coords = await readUserCoordinates();
  if (!coords) {
    return false;
  }

  useLocationStore.getState().setLocation(coords);
  return true;
}

export async function goToMyLocation({
  hasCoords,
  requestPermission,
  onGoToLocation,
}: GoToMyLocationOptions): Promise<void> {
  if (hasCoords || useLocationStore.getState().coords) {
    onGoToLocation();
    return;
  }

  const Location = getExpoLocation();
  if (!Location) {
    showSettingsAlert(
      'Location is off',
      'Turn on Location Services to see where you are on the map.'
    );
    return;
  }

  const servicesEnabled = await Location.hasServicesEnabledAsync();
  if (!servicesEnabled) {
    showSettingsAlert(
      'Location is off',
      'Turn on Location Services to see where you are on the map.'
    );
    return;
  }

  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted) {
    if (permission.canAskAgain) {
      const granted = await requestPermission();
      if (!granted) {
        return;
      }
      permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) {
        return;
      }
    } else {
      showSettingsAlert(
        'Location permission needed',
        'Allow location access in Settings to show where you are on the map.'
      );
      return;
    }
  }

  if (useLocationStore.getState().coords) {
    onGoToLocation();
    return;
  }

  const found = await readAndStoreCoordinates();
  if (!found) {
    showLocationAlert(
      'Couldn’t find your location',
      'Try again in a moment, or check that Location Services are on.'
    );
    return;
  }

  onGoToLocation();
}
