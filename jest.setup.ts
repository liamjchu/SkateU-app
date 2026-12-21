jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  wrap: (component: unknown) => component,
  setUser: jest.fn(),
  setTag: jest.fn(),
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));

if (!process.env.EXPO_PUBLIC_POSTHOG_API_KEY) {
  process.env.EXPO_PUBLIC_POSTHOG_API_KEY = 'test-posthog-key';
}
if (!process.env.EXPO_PUBLIC_POSTHOG_HOST) {
  process.env.EXPO_PUBLIC_POSTHOG_HOST = 'https://example.com';
}

jest.mock('expo-image', () => {
  const React = require('react');
  const { Image } = require('react-native');
  return {
    Image: Object.assign(
      (props: Record<string, unknown>) => React.createElement(Image, props),
      { prefetch: jest.fn(async () => true) }
    ),
  };
});

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
  manipulateAsync: jest.fn(async (uri: string) => ({
    uri,
    width: 100,
    height: 100,
  })),
}));

{
  const { Image } = require('react-native');
  Image.getSize = jest.fn(
    (
      _uri: string,
      success: (width: number, height: number) => void,
      _failure?: (error: unknown) => void
    ) => {
      success(2400, 1800);
    }
  );
}

jest.mock('expo-updates', () => ({
  isEnabled: false,
  updateId: null,
  channel: null,
  runtimeVersion: null,
}));

jest.mock('posthog-react-native', () => {
  const PostHog = jest.fn().mockImplementation(() => ({
    capture: jest.fn(),
    identify: jest.fn(),
    reset: jest.fn(),
    screen: jest.fn(),
  }));

  return {
    __esModule: true,
    default: PostHog,
    PostHog,
    PostHogProvider: ({ children }: { children: unknown }) => children,
  };
});
