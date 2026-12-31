jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

import { getClientStorage } from '../../lib/clientStorage';
import {
  PRODUCT_TOUR_SEEN_KEY,
  writeProductTourSeen,
} from '../../lib/productTour';
import { useProductTourStore } from '../productTourStore';

beforeEach(async () => {
  await getClientStorage().removeItem(PRODUCT_TOUR_SEEN_KEY);
  useProductTourStore.setState({
    seen: false,
    hasHydrated: false,
  });
});

describe('productTourStore', () => {
  it('hydrates an unseen tour by default', async () => {
    await useProductTourStore.getState().hydrate();
    expect(useProductTourStore.getState()).toMatchObject({
      seen: false,
      hasHydrated: true,
    });
  });

  it('hydrates a previously completed tour', async () => {
    await writeProductTourSeen();
    await useProductTourStore.getState().hydrate();
    expect(useProductTourStore.getState().seen).toBe(true);
  });

  it('marks the tour seen in memory and storage', async () => {
    await useProductTourStore.getState().markSeen();
    expect(useProductTourStore.getState().seen).toBe(true);
    await expect(getClientStorage().getItem(PRODUCT_TOUR_SEEN_KEY)).resolves.toBe(
      '1'
    );
  });
});
