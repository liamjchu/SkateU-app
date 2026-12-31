import type { LegalGate } from './legalAcceptance';
import { getClientStorage } from './clientStorage';

export const PRODUCT_TOUR_SEEN_KEY = '@skateu:product-tour-seen:v1';
export const PRODUCT_TOUR_REPLAY_VALUE = '1';

const PRODUCT_TOUR_EXEMPT_ROUTES = new Set([
  'welcome',
  'update-password',
  'forgot-password',
]);

export function isProductTourReplay(
  value: string | string[] | undefined
): boolean {
  if (Array.isArray(value)) {
    return value[0] === PRODUCT_TOUR_REPLAY_VALUE;
  }

  return value === PRODUCT_TOUR_REPLAY_VALUE;
}

export async function readProductTourSeen(): Promise<boolean> {
  try {
    const value = await getClientStorage().getItem(PRODUCT_TOUR_SEEN_KEY);
    return value === '1';
  } catch {
    return false;
  }
}

export async function writeProductTourSeen(): Promise<void> {
  await getClientStorage().setItem(PRODUCT_TOUR_SEEN_KEY, '1');
}

export function productTourHomeHref(tourSeen: boolean): '/' | '/welcome' {
  return tourSeen ? '/' : '/welcome';
}

export function shouldRedirectToProductTour(input: {
  legalGate: LegalGate;
  tourHydrated: boolean;
  tourSeen: boolean;
  replay: boolean;
  passwordRecovery: boolean;
  routeRoot: string | undefined;
}): boolean {
  if (!input.tourHydrated || input.tourSeen || input.replay) {
    return false;
  }

  if (input.legalGate !== 'none' || input.passwordRecovery) {
    return false;
  }

  if (input.routeRoot && PRODUCT_TOUR_EXEMPT_ROUTES.has(input.routeRoot)) {
    return false;
  }

  return true;
}

export function shouldLeaveWelcomeRoute(input: {
  tourHydrated: boolean;
  tourSeen: boolean;
  replay: boolean;
  routeRoot: string | undefined;
}): boolean {
  return (
    input.tourHydrated &&
    input.tourSeen &&
    !input.replay &&
    input.routeRoot === 'welcome'
  );
}

export function isSettledProductTourRoute(input: {
  legalGate: LegalGate;
  tourHydrated: boolean;
  tourSeen: boolean;
  replay: boolean;
  passwordRecovery: boolean;
  routeRoot: string | undefined;
}): boolean {
  if (!input.tourHydrated) {
    return false;
  }

  if (shouldRedirectToProductTour(input) || shouldLeaveWelcomeRoute(input)) {
    return false;
  }

  return true;
}
