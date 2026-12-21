// const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");
const { withNativeWind } = require("nativewind/metro");

// const config = getDefaultConfig(__dirname);
const config = withNativeWind(getSentryExpoConfig(__dirname), {
  input: "./global.css",
});

// Prefer the prebuilt CommonJS build. The package's "react-native" field points
// at src/, and Metro was failing SHA-1 lookups / double-registering Fabric
// views when bundling that tree during tab navigation.
const googleMobileAdsEntry = path.resolve(
  __dirname,
  "node_modules/react-native-google-mobile-ads/lib/commonjs/index.js"
);
const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "react-native-google-mobile-ads") {
    return {
      filePath: googleMobileAdsEntry,
      type: "sourceFile",
    };
  }
  if (typeof upstreamResolveRequest === "function") {
    return upstreamResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
