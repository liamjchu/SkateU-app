import { Tabs } from 'expo-router';
import AppTabBar from '../../components/app-tab-bar';
import { colors } from '../../constants/colors';
import { usePrefetchUserLocation } from '../../hooks/usePrefetchUserLocation';

export const unstable_settings = {
  initialRouteName: 'index',
};

export default function TabsLayout() {
  usePrefetchUserLocation();

  return (
    <Tabs
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        // freezeOnBlur + iOS 26 react-native-screens kills the app when a heavy
        // tab (Profile) is focused. Leave screens attached.
        freezeOnBlur: false,
        lazy: true,
        sceneStyle: { backgroundColor: colors.surface },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarAccessibilityLabel: 'Home',
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: 'Map',
          tabBarAccessibilityLabel: 'Map',
          sceneStyle: { backgroundColor: colors.brand },
        }}
      />
      <Tabs.Screen
        name="feed"
        options={{
          title: 'Feed',
          tabBarAccessibilityLabel: 'Feed',
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarAccessibilityLabel: 'Profile',
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          href: null,
          tabBarAccessibilityLabel: 'Settings',
        }}
      />
    </Tabs>
  );
}
