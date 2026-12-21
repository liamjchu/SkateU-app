import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { colors } from '../constants/colors';
import { prefetchRemoteImages } from '../lib/prefetchRemoteImages';
import { formatSchoolPlace } from '../lib/schoolPlace';
import type { School } from '../types/school';
import FeedbackPressable from './FeedbackPressable';
import HomeRailCard, { HomeRailScroller } from './home-rail-card';
import { SchoolSpotCount } from './PopularSchoolCard';

type HomeSchoolStoriesProps = {
  schools: School[];
  onPress: (school: School) => void;
  onToggleSave: (school: School) => void;
  showHeader?: boolean;
};

export default function HomeSchoolStories({
  schools,
  onPress,
  onToggleSave,
  showHeader = true,
}: HomeSchoolStoriesProps) {
  useEffect(() => {
    prefetchRemoteImages(
      schools.map((school) => school.spotImageUrl),
      'card'
    );
  }, [schools]);

  if (schools.length === 0) {
    return null;
  }

  return (
    <View>
      {showHeader ? (
        <View className="mb-4">
          <Text className="font-outfit-bold text-base text-ink">Your schools</Text>
          <Text className="mt-0.5 font-outfit-medium text-sm text-muted">
            Jump back to a campus you saved
          </Text>
        </View>
      ) : null}
      <HomeRailScroller>
        {schools.map((school) => (
          <HomeRailCard
            key={school.id}
            imageUrl={school.spotImageUrl}
            title={school.name}
            subtitle={formatSchoolPlace(school.city, school.state, school.country)}
            meta={
              <SchoolSpotCount count={school.numSpots} type={school.type} />
            }
            onPress={() => onPress(school)}
            accessibilityLabel={`Open ${school.name} campus map`}
            accessory={
              <FeedbackPressable
                haptic="selection"
                onPress={() => onToggleSave(school)}
                className="h-9 w-9 items-center justify-center rounded-full bg-accent"
                accessibilityRole="button"
                accessibilityLabel={`Remove ${school.name} from saved schools`}
                accessibilityState={{ selected: true }}
              >
                <Ionicons name="bookmark" size={16} color={colors.brand} />
              </FeedbackPressable>
            }
          />
        ))}
      </HomeRailScroller>
    </View>
  );
}
