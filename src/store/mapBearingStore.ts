import { create } from 'zustand';

type MapBearingStore = {
  bearing: number;
  setBearing: (bearing: number) => void;
};

export const useMapBearingStore = create<MapBearingStore>((set, get) => ({
  bearing: 0,
  setBearing: (bearing) => {
    const next = ((bearing % 360) + 360) % 360;
    if (Math.abs(get().bearing - next) < 0.4) {
      return;
    }
    set({ bearing: next });
  },
}));
