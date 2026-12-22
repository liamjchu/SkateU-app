import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';

type UpdatesModule = {
  isEnabled?: boolean;
  updateId?: string | null;
  channel?: string | null;
  runtimeVersion?: string | null;
  createdAt?: string | null;
  isEmbeddedLaunch?: boolean;
};

function getUpdates(): UpdatesModule | null {
  if (
    requireOptionalNativeModule('ExpoUpdates') == null &&
    process.env.NODE_ENV !== 'test'
  ) {
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-updates') as UpdatesModule;
  } catch {
    return null;
  }
}

/** Short label so we can confirm an OTA actually landed on a device. */
export function getUpdateDebugLabel(): string {
  const version =
    Constants.expoConfig?.version ??
    Constants.nativeAppVersion ??
    'unknown';
  const Updates = getUpdates();
  if (!Updates?.isEnabled) {
    return `${version} · no updates`;
  }

  const updateId = Updates.updateId;
  if (!updateId || Updates.isEmbeddedLaunch) {
    return `${version} · embedded`;
  }

  return `${version} · ${updateId.slice(0, 8)} · safe6`;
}
