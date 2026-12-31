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
};

export const PRODUCT_TOUR_SLIDES: readonly ProductTourSlide[] = [
  {
    id: 'welcome',
    imageKey: 'welcome',
    title: 'Welcome to SkateU',
    body: 'School campuses are packed with skatespots that most people walk right past. SkateU helps you find them and brings skaters together to share the spots they know with people on and off campus and around the world.',
  },
  {
    id: 'find-spots',
    imageKey: 'findSpots',
    title: 'Find spots on the map',
    body: 'Search for or save a school, explore the map, switch to satellite mode, press the crosshair icon to zoom to your location, and tap a pin to view skateparks and spots.',
  },
  {
    id: 'use-spot',
    imageKey: 'useSpot',
    title: 'Check out a spot',
    body: 'Open photos, get directions, and read comments. Sign up to like a spot or join the conversation.',
  },
  {
    id: 'add-spot',
    imageKey: 'addSpot',
    title: 'Add a spot',
    body: 'Tap + on the map, add a title, photos, a description, drop a pin, and submit spots to help grow the community.',
  },
  {
    id: 'xp-ranks',
    imageKey: 'xpRanks',
    title: 'Earn XP and rank up',
    body: 'Approved spots and skatepark photos earn 10 XP. Likes on your spots earn 5, and comments earn 1. Comments describing skateparks earn you 2 XP. Unlock new badges for bigger XP boosts, and watch an ad every now and then for an easy XP bump as you go from rank Hobbyist to Pro.',
  },
  {
    id: 'keep-exploring',
    imageKey: 'keepExploring',
    title: 'Keep exploring',
    body: "Home shows schools and latest spots, Feed is for browsing, and Profile holds your XP, follows, badges, spots you've added, and more. Enjoy SkateU and have fun finding and helping others find new places to skate!",
  },
];
