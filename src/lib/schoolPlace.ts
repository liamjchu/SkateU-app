/**
 * Formats a school location for display.
 * US: "Providence, RI"
 * Non-US with region: "Oxford, Oxfordshire, GB"
 * Non-US without region: "Tokyo, JP"
 */
export function formatSchoolPlace(
  city: string,
  state: string,
  country: string = 'US'
): string {
  const trimmedCity = city.trim();
  const trimmedState = state.trim();
  const trimmedCountry = country.trim().toUpperCase() || 'US';

  if (trimmedCountry === 'US') {
    if (trimmedCity && trimmedState) {
      return `${trimmedCity}, ${trimmedState}`;
    }
    return trimmedCity || trimmedState;
  }

  const parts = [trimmedCity, trimmedState, trimmedCountry].filter(
    (part) => part.length > 0
  );
  return parts.join(', ');
}
