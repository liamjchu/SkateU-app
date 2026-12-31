import { Image } from 'expo-image';
import { ScrollView, Text, View } from 'react-native';
import IMAGES from '../constants/images';
import { colors } from '../constants/colors';
import type { ProductTourSlide as ProductTourSlideData } from '../data/productTour';

type ProductTourSlideProps = {
  slide: ProductTourSlideData;
  width: number;
};

const SCREENSHOT_ASPECT_RATIO = 4 / 5;
const WELCOME_ASPECT_RATIO = 4 / 3;

export default function ProductTourSlide({
  slide,
  width,
}: ProductTourSlideProps) {
  const isWelcome = slide.imageKey === 'welcome';
  const frameColor =
    slide.imageKey === 'addSpot' ? '#3F5A38' : colors.accent;

  return (
    <ScrollView
      style={{ width, flex: 1 }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: isWelcome ? 'center' : 'flex-start',
        paddingHorizontal: 24,
        paddingTop: 20,
        paddingBottom: 16,
      }}
      showsVerticalScrollIndicator={false}
      accessibilityRole="summary"
      accessibilityLabel={`${slide.title}. ${slide.body}`}
    >
      <View className="w-full max-w-[480px] self-center">
        <View
          className="w-full overflow-hidden rounded-3xl"
          style={{
            aspectRatio: isWelcome
              ? WELCOME_ASPECT_RATIO
              : SCREENSHOT_ASPECT_RATIO,
            backgroundColor: frameColor,
          }}
        >
          <Image
            source={IMAGES.productTour[slide.imageKey]}
            style={{
              width: '100%',
              height: '100%',
              backgroundColor: frameColor,
            }}
            contentFit={isWelcome ? 'cover' : 'contain'}
            accessible={false}
          />
        </View>

        <Text className="mt-6 text-center font-outfit-black text-3xl leading-9 text-ink">
          {slide.title}
        </Text>
        <Text className="mt-3 text-center font-outfit-medium text-base leading-6 text-muted">
          {slide.body}
        </Text>
      </View>
    </ScrollView>
  );
}
