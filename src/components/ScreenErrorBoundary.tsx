import * as Sentry from '@sentry/react-native';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import FeedbackPressable from './FeedbackPressable';

type Props = {
  children: ReactNode;
  /** Shown above the retry button. */
  title?: string;
  /** Analytics / Sentry tag so we can find this boundary in crash reports. */
  area?: string;
  onReset?: () => void;
};

type State = {
  hasError: boolean;
};

/**
 * Catches render/lifecycle JS errors in a screen subtree so a single bad
 * widget (e.g. ads) cannot take down the whole tab navigator.
 * Does not catch native SIGABRT — those need native/OTA isolation instead.
 */
export default class ScreenErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    Sentry.captureException(error, {
      tags: { area: this.props.area ?? 'screen_error_boundary' },
      extra: { componentStack: info.componentStack },
    });
  }

  private handleReset = () => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <View className="flex-1 items-center justify-center bg-surface px-8">
          <Text className="text-center font-outfit-bold text-lg text-ink">
            {this.props.title ?? 'Something went wrong'}
          </Text>
          <Text className="mt-2 text-center font-outfit-medium text-sm text-muted">
            You can keep using the rest of the app. Tap retry to reload this
            screen.
          </Text>
          <FeedbackPressable
            haptic="light"
            onPress={this.handleReset}
            className="mt-6 min-h-12 items-center justify-center rounded-2xl bg-accent px-6 py-3"
            accessibilityRole="button"
            accessibilityLabel="Retry"
          >
            <Text className="font-outfit-bold text-base text-brand">Retry</Text>
          </FeedbackPressable>
        </View>
      );
    }

    return this.props.children;
  }
}
