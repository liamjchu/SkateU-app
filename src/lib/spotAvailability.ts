export type SpotSelectionStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'failed';

export function getSpotSelectionStatus(input: {
  requestedSpotId: string | undefined;
  selectedSpot: { id: string } | undefined;
  loading: boolean;
  spotsFetchedAt: string | null;
  error: string | null;
  /**
   * False while the map is still showing a previous viewport. A requested spot
   * is only missing after the destination area has actually loaded.
   */
  destinationLoaded?: boolean;
}): SpotSelectionStatus {
  if (!input.requestedSpotId) {
    return 'idle';
  }

  if (input.selectedSpot?.id === input.requestedSpotId) {
    return 'ready';
  }

  if (
    !input.spotsFetchedAt ||
    input.loading ||
    input.destinationLoaded === false
  ) {
    return 'loading';
  }

  if (input.error) {
    return 'failed';
  }

  return 'missing';
}

export const SPOT_LOAD_FAILED_MESSAGE =
  'We couldn’t load this spot. Please try again.';
