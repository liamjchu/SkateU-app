import { Ionicons } from '@expo/vector-icons';
import { Image, Text, View } from 'react-native';
import IMAGES from '../constants/images';
import { colors } from '../constants/colors';
import type { ProductTourSlide as ProductTourSlideData } from '../data/productTour';

type ProductTourSlideProps = {
  slide: ProductTourSlideData;
  width: number;
};

export default function ProductTourSlide({
  slide,
  width,
}: ProductTourSlideProps) {
  return (
    <View
      className="flex-1 items-center justify-center px-8"
      style={{ width }}
      accessibilityRole="summary"
      accessibilityLabel={`${slide.title}. ${slide.body}`}
    >
      <View className="w-full max-w-[480px] items-center">
        {slide.showBrandLockup ? (
          <Image
            source={IMAGES.brandLockup}
            style={{ width: 195, height: 36, marginBottom: 28 }}
            resizeMode="contain"
            accessible={false}
          />
        ) : null}

        <View className="h-20 w-20 items-center justify-center rounded-full bg-accent">
          <Ionicons name={slide.icon} size={36} color={colors.brand} />
        </View>

        <Text className="mt-8 text-center font-outfit-black text-3xl leading-9 text-ink">
          {slide.title}
        </Text>
        <Text className="mt-3 text-center font-outfit-medium text-base leading-6 text-muted">
          {slide.body}
        </Text>
      </View>
    </View>
  );
}
