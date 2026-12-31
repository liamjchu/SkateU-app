export type ProductTourImageKey =
  | 'welcome'
  | 'findSpots'
  | 'useSpot'
  | 'addSpot'
  | 'xpRanks'
  | 'keepExploring';

export type ProductTourSlide = {
  id: string;
  imageKey: ProductTourImageKey;
  title: string;
  body: string;
  showBrandLockup?: boolean;
};

export const PRODUCT_TOUR_SLIDES: readonly ProductTourSlide[] = [
  {
    id: 'welcome',
    imageKey: 'welcome',
    title: 'Welcome to SkateU',
    body: 'School campuses are packed with skate spots that most people walk right past. SkateU helps you find them, and brings skaters together to share the spots they know with people on campus and around the world.',
    showBrandLockup: true,
  },
  {
    id: 'find-spots',
    imageKey: 'findSpots',
    title: 'Find spots on the map',
    body: 'Search or save a school, open Map, switch to satellite, and tap a pin to see the spot.',
  },
  {
    id: 'use-spot',
    imageKey: 'useSpot',
    title: 'Check out a spot',
    body: 'Open photos, get walking directions, and read comments. Sign up to like a spot or join the conversation.',
  },
  {
    id: 'add-spot',
    imageKey: 'addSpot',
    title: 'Add a spot',
    body: 'Tap + on the map, drop a pin, and add photos. New spots can be reviewed before they go live.',
  },
  {
    id: 'xp-ranks',
    imageKey: 'xpRanks',
    title: 'Earn XP and rank up',
    body: 'Approved spots earn 10 XP. Likes on your spots earn 5, and comments earn 1. Achievements add more as you go from Hobbyist to Pro.',
  },
  {
    id: 'keep-exploring',
    imageKey: 'keepExploring',
    title: 'Keep exploring',
    body: 'Home shows schools and latest spots. Feed is for browsing. Profile holds your XP, follows, and notifications.',
  },
];
