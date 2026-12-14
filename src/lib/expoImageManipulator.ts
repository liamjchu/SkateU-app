import { requireOptionalNativeModule } from 'expo-modules-core';

type ExpoImageManipulatorModule = typeof import('expo-image-manipulator');

let cached: ExpoImageManipulatorModule | null | undefined;

/**
 * Lazy-load expo-image-manipulator so a missing native binary does not crash
 * app startup (profileStore imports prepareUploadImage at module load).
 */
export function getExpoImageManipulator(): ExpoImageManipulatorModule | null {
  if (cached !== undefined) {
    return cached;
  }

  const nativeMissing =
    requireOptionalNativeModule('ExpoImageManipulator') == null &&
    process.env.NODE_ENV !== 'test';

  if (nativeMissing) {
    cached = null;
  } else {
    try {
      cached = require('expo-image-manipulator') as ExpoImageManipulatorModule;
    } catch {
      cached = null;
    }
  }

  return cached;
}
