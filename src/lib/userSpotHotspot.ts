export type UserSpotPoint = {
  latitude: number;
  longitude: number;
};

export type UserSpotHotspot = {
  latitude: number;
  longitude: number;
  count: number;
};

/** About 1.5–2 km, tight enough to pick a campus or plaza cluster. */
export const USER_SPOT_HOTSPOT_CELL_DEGREES = 0.018;

function cellKey(latitude: number, longitude: number): string {
  const latCell = Math.floor(latitude / USER_SPOT_HOTSPOT_CELL_DEGREES);
  const lngCell = Math.floor(longitude / USER_SPOT_HOTSPOT_CELL_DEGREES);
  return `${latCell}:${lngCell}`;
}

/**
 * Densest cluster of user-generated spots. Recalculated from the live list so
 * the fallback map camera can move as people add spots.
 */
export function densestUserSpotHotspot(
  spots: readonly UserSpotPoint[]
): UserSpotHotspot | null {
  const cells = new Map<
    string,
    { count: number; latSum: number; lngSum: number }
  >();

  for (const spot of spots) {
    if (
      !Number.isFinite(spot.latitude) ||
      !Number.isFinite(spot.longitude)
    ) {
      continue;
    }

    const key = cellKey(spot.latitude, spot.longitude);
    const current = cells.get(key);
    if (current) {
      current.count += 1;
      current.latSum += spot.latitude;
      current.lngSum += spot.longitude;
      continue;
    }

    cells.set(key, {
      count: 1,
      latSum: spot.latitude,
      lngSum: spot.longitude,
    });
  }

  let best: { key: string; count: number; latSum: number; lngSum: number } | null =
    null;
  for (const [key, cell] of cells) {
    if (
      !best ||
      cell.count > best.count ||
      (cell.count === best.count && key.localeCompare(best.key) < 0)
    ) {
      best = { key, ...cell };
    }
  }

  if (!best || best.count === 0) {
    return null;
  }

  return {
    latitude: best.latSum / best.count,
    longitude: best.lngSum / best.count,
    count: best.count,
  };
}
