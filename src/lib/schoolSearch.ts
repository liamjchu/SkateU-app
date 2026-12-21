import type { School, SchoolTypeFilter } from '../types/school';

export function getSchoolSearchCopy(filter: SchoolTypeFilter): {
  placeholder: string;
  accessibilityLabel: string;
  accessibilityHint: string;
} {
  switch (filter) {
    case 'saved':
      return {
        placeholder: 'Search saved schools...',
        accessibilityLabel: 'Search saved schools',
        accessibilityHint: 'Filters your saved schools by name, city, state, or country',
      };
    case 'k12':
      return {
        placeholder: 'Search K-12 schools...',
        accessibilityLabel: 'Search K-12 schools',
        accessibilityHint: 'Type a school, city, state, or country code',
      };
    case 'college':
      return {
        placeholder: 'Search colleges...',
        accessibilityLabel: 'Search colleges',
        accessibilityHint: 'Type a school, city, state, or country code',
      };
    default:
      return {
        placeholder: 'Search all schools...',
        accessibilityLabel: 'Search all schools',
        accessibilityHint: 'Type a school, city, state, or country code',
      };
  }
}

// Matches GET /api/schools and search_schools. Two characters lets "RI" work.
export const MIN_SEARCH_LENGTH = 2;


// Strips punctuation so "st josephs" matches "St. Joseph's".
export function normalizeSchoolSearchText(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function schoolMatchesQuery(school: School, query: string) {
  const trimmedQuery = normalizeSchoolSearchText(query);

  if (trimmedQuery.length === 0) {
    return true;
  }

  return (
    normalizeSchoolSearchText(school.name).includes(trimmedQuery) ||
    normalizeSchoolSearchText(school.city).includes(trimmedQuery) ||
    normalizeSchoolSearchText(school.state).includes(trimmedQuery) ||
    normalizeSchoolSearchText(school.country).includes(trimmedQuery)
  );
}

export function schoolMatchesTypeFilter(
  school: School,
  filter: SchoolTypeFilter
) {
  if (filter === 'all' || filter === 'saved') {
    return true;
  }

  if (filter === 'k12') {
    return school.type === 'k12_public' || school.type === 'k12_private';
  }

  return school.type === 'higher_ed';
}
