const { withInfoPlist } = require('expo/config-plugins');

const LOCATION_USAGE =
  'SkateU uses your location to show where you are on the campus map so you can place spots.';

function isSentryExpoPlugin(plugin) {
  if (plugin === '@sentry/react-native' || plugin === '@sentry/react-native/expo') {
    return true;
  }
  if (!Array.isArray(plugin)) {
    return false;
  }
  return plugin[0] === '@sentry/react-native' || plugin[0] === '@sentry/react-native/expo';
}

function withIosLocationUsageDescriptions(config) {
  return withInfoPlist(config, (modConfig) => {
    modConfig.modResults.NSLocationWhenInUseUsageDescription = LOCATION_USAGE;
    return modConfig;
  });
}

const IOS_ADMOB_APP_ID = 'ca-app-pub-2499014686169736~2693568673';
// Google sample App ID until EXPO_PUBLIC_ADMOB_ANDROID_APP_ID is set from AdMob.
const DEFAULT_ANDROID_ADMOB_APP_ID = 'ca-app-pub-3940256099942544~3347511713';

function withAdMobAppIds(plugins) {
  const androidAppId =
    process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID?.trim() ||
    DEFAULT_ANDROID_ADMOB_APP_ID;

  return plugins.map((plugin) => {
    if (!Array.isArray(plugin) || plugin[0] !== 'react-native-google-mobile-ads') {
      return plugin;
    }
    const options = plugin[1] && typeof plugin[1] === 'object' ? plugin[1] : {};
    return [
      'react-native-google-mobile-ads',
      {
        ...options,
        iosAppId: options.iosAppId || IOS_ADMOB_APP_ID,
        androidAppId,
      },
    ];
  });
}

module.exports = ({ config }) => {
  const org = process.env.SENTRY_ORG?.trim();
  const project = process.env.SENTRY_PROJECT?.trim();
  const hasAuthToken = Boolean(process.env.SENTRY_AUTH_TOKEN?.trim());
  const disableUpload = process.env.SENTRY_DISABLE_AUTO_UPLOAD === 'true';
  let plugins = (config.plugins ?? []).filter((plugin) => !isSentryExpoPlugin(plugin));
  const includeSentryPlugin = Boolean(org && project && (hasAuthToken || disableUpload));

  if (includeSentryPlugin) {
    plugins.push([
      '@sentry/react-native/expo',
      {
        url: 'https://sentry.io/',
        organization: org,
        project,
      },
    ]);
  }

  plugins = withAdMobAppIds(plugins);

  // Register first so this Info.plist write runs after expo-location's plugin.
  plugins.unshift(withIosLocationUsageDescriptions);

  const apiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  const androidAdMobAppId =
    process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID?.trim() ||
    DEFAULT_ANDROID_ADMOB_APP_ID;

  return {
    ...config,
    ios: {
      ...config.ios,
      infoPlist: {
        ...config.ios?.infoPlist,
        NSLocationWhenInUseUsageDescription: LOCATION_USAGE,
        // Belt-and-suspenders: plugin also writes these; missing App ID crashes iOS.
        GADApplicationIdentifier: IOS_ADMOB_APP_ID,
        NSUserTrackingUsageDescription:
          'SkateU uses this identifier to show you relevant ads when you choose to watch an ad for XP.',
        GADDelayAppMeasurementInit: true,
      },
    },
    plugins,
    extra: {
      ...config.extra,
      // Baked into the native manifest so standalone builds still have an API
      // origin if Metro did not inline process.env.EXPO_PUBLIC_API_URL.
      ...(apiUrl ? { apiUrl } : {}),
      admobAndroidAppId: androidAdMobAppId,
    },
  };
};
