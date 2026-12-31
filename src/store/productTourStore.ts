import { create } from 'zustand';
import {
  readProductTourSeen,
  writeProductTourSeen,
} from '../lib/productTour';

type ProductTourStore = {
  seen: boolean;
  hasHydrated: boolean;
  hydrate: () => Promise<void>;
  markSeen: () => Promise<void>;
};

export const useProductTourStore = create<ProductTourStore>((set) => ({
  seen: false,
  hasHydrated: false,
  hydrate: async () => {
    const seen = await readProductTourSeen();
    set({ seen, hasHydrated: true });
  },
  markSeen: async () => {
    set({ seen: true });
    try {
      await writeProductTourSeen();
    } catch {
      // Keep the in-memory flag so this session can continue even if
      // persistence fails. The tour may show again on the next launch.
    }
  },
}));
