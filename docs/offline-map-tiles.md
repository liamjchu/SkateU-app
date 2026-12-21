# Offline map tiles (Phase 2 follow-up)

Phase 1 (data-first offline) keeps the current **MapLibre GL JS in a WebView** stack over OpenFreeMap / Esri. That can show **cached pins and drafts** on a blank canvas when tiles fail, but it cannot guarantee a basemap without network.

## Goal

Let a skater open a campus offline and still see streets/satellite for that area, with the same pin and sheet UX as online.

## Recommended approach

1. Evaluate **`@maplibre/maplibre-react-native`** (or Mapbox GL native) inside the existing Expo **dev client**.
2. Add an opt-in **“Save this campus offline”** action that downloads a bounding-box pack while online.
3. Replace the WebView map in [`src/app/(tabs)/map.tsx`](../src/app/(tabs)/map.tsx) and [`src/components/LocationPicker.tsx`](../src/components/LocationPicker.tsx) with the native map, keeping marker selection / sheet contracts.
4. Keep Phase 1’s `cachedMapSpotsBySchool` and draft pins; only the basemap renderer changes.

## Licensing notes

- **OpenFreeMap / self-hosted vector tiles**: preferred if we host or pack our own MBTiles/PMTiles per campus.
- **Mapbox Offline**: productized region downloads, but requires a Mapbox token and usage billing.
- **Esri World Imagery**: satellite offline needs a separate license path; street-only offline is the safer first milestone.

## Non-goals for Phase 2 kickoff

- Guaranteeing worldwide offline tiles
- Offline likes / comments / search (stay online-only mutations)
