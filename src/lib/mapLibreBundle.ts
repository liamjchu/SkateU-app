import { Image } from 'react-native';

let bundledJsPromise: Promise<string> | null = null;
let bundledJsCache: string | null = null;

/** Last successfully loaded MapLibre source, or null if it is not ready yet. */
export function getBundledMapLibreJsIfReady(): string | null {
  return bundledJsCache;
}

function escapeInlineScript(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}

async function readBundledMapLibreJs(): Promise<string> {
  const resolved = Image.resolveAssetSource(
    require('../../assets/map/maplibre-gl.html') as number
  );
  const uri = resolved?.uri;
  if (!uri) {
    throw new Error('Map library asset is missing.');
  }

  let source = '';
  try {
    const response = await fetch(uri);
    if (response.ok) {
      source = await response.text();
    }
  } catch {
    source = '';
  }

  if (source.length === 0) {
    // Same lazy require as other native file helpers so web bundles stay clean.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
    source = await FileSystem.readAsStringAsync(uri);
  }
  if (!source.includes('maplibregl')) {
    throw new Error('Bundled map library is invalid.');
  }

  const escaped = escapeInlineScript(source);
  bundledJsCache = escaped;
  return escaped;
}

/** MapLibre JS shipped with the app so pins can render without a CDN. */
export function loadBundledMapLibreJs(): Promise<string> {
  if (!bundledJsPromise) {
    bundledJsPromise = readBundledMapLibreJs().catch((error: unknown) => {
      bundledJsPromise = null;
      throw error;
    });
  }

  return bundledJsPromise;
}

export function resetBundledMapLibreJsForTests(): void {
  bundledJsPromise = null;
  bundledJsCache = null;
}
