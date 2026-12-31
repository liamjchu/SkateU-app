jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

import { PRODUCT_TOUR_SLIDES } from '../../data/productTour';
import { getClientStorage } from '../clientStorage';
import {
  PRODUCT_TOUR_SEEN_KEY,
  isProductTourReplay,
  isSettledProductTourRoute,
  productTourHomeHref,
  readProductTourSeen,
  shouldLeaveWelcomeRoute,
  shouldRedirectToProductTour,
  writeProductTourSeen,
} from '../productTour';

const firstRunRoute = {
  legalGate: 'none' as const,
  tourHydrated: true,
  tourSeen: false,
  replay: false,
  passwordRecovery: false,
  routeRoot: '(tabs)',
};

describe('product tour copy', () => {
  it('covers spots, adding, XP, and exploring in six slides', () => {
    expect(PRODUCT_TOUR_SLIDES).toHaveLength(6);
    expect(PRODUCT_TOUR_SLIDES.map((slide) => slide.id)).toEqual([
      'welcome',
      'find-spots',
      'use-spot',
      'add-spot',
      'xp-ranks',
      'keep-exploring',
    ]);
    expect(PRODUCT_TOUR_SLIDES[2]?.body.toLowerCase()).toContain('sign up');
    expect(PRODUCT_TOUR_SLIDES[4]?.body).toContain('10 XP');
    expect(PRODUCT_TOUR_SLIDES[4]?.body).toContain('Hobbyist');
    expect(PRODUCT_TOUR_SLIDES[4]?.body).toContain('Pro');
  });
});

describe('product tour persistence', () => {
  beforeEach(async () => {
    await getClientStorage().removeItem(PRODUCT_TOUR_SEEN_KEY);
  });

  it('starts unseen and remembers a completed tour', async () => {
    await expect(readProductTourSeen()).resolves.toBe(false);
    await writeProductTourSeen();
    await expect(readProductTourSeen()).resolves.toBe(true);
    await expect(getClientStorage().getItem(PRODUCT_TOUR_SEEN_KEY)).resolves.toBe(
      '1'
    );
  });
});

describe('product tour routing', () => {
  it('treats replay=1 as a replay visit', () => {
    expect(isProductTourReplay('1')).toBe(true);
    expect(isProductTourReplay(['1'])).toBe(true);
    expect(isProductTourReplay(undefined)).toBe(false);
    expect(isProductTourReplay('true')).toBe(false);
  });

  it('sends first-run users to the tour after the legal gate is clear', () => {
    expect(shouldRedirectToProductTour(firstRunRoute)).toBe(true);
    expect(productTourHomeHref(false)).toBe('/welcome');
    expect(productTourHomeHref(true)).toBe('/');
    expect(
      shouldRedirectToProductTour({
        ...firstRunRoute,
        legalGate: 'onboarding',
      })
    ).toBe(false);
    expect(
      shouldRedirectToProductTour({
        ...firstRunRoute,
        tourSeen: true,
      })
    ).toBe(false);
    expect(
      shouldRedirectToProductTour({
        ...firstRunRoute,
        routeRoot: 'welcome',
      })
    ).toBe(false);
  });

  it('does not interrupt password recovery or a Help replay', () => {
    expect(
      shouldRedirectToProductTour({
        ...firstRunRoute,
        passwordRecovery: true,
      })
    ).toBe(false);
    expect(
      shouldRedirectToProductTour({
        ...firstRunRoute,
        routeRoot: 'update-password',
      })
    ).toBe(false);
    expect(
      shouldRedirectToProductTour({
        ...firstRunRoute,
        replay: true,
        routeRoot: 'welcome',
      })
    ).toBe(false);
  });

  it('leaves welcome after a first-run finish, and stays during replay', () => {
    expect(
      shouldLeaveWelcomeRoute({
        tourHydrated: true,
        tourSeen: true,
        replay: false,
        routeRoot: 'welcome',
      })
    ).toBe(true);
    expect(
      shouldLeaveWelcomeRoute({
        tourHydrated: true,
        tourSeen: true,
        replay: true,
        routeRoot: 'welcome',
      })
    ).toBe(false);
  });

  it('keeps boot unsettled until the first-run tour route is showing', () => {
    expect(isSettledProductTourRoute(firstRunRoute)).toBe(false);
    expect(
      isSettledProductTourRoute({
        ...firstRunRoute,
        routeRoot: 'welcome',
      })
    ).toBe(true);
    expect(
      isSettledProductTourRoute({
        ...firstRunRoute,
        tourHydrated: false,
      })
    ).toBe(false);
    expect(
      isSettledProductTourRoute({
        ...firstRunRoute,
        tourSeen: true,
      })
    ).toBe(true);
  });
});
