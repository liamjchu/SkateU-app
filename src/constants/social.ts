export const SOCIAL_LINKS = [
  {
    id: 'instagram',
    label: 'Instagram',
    url: 'https://www.instagram.com/skateuapp/',
    accessibilityLabel: 'Follow SkateU on Instagram',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    url: 'https://www.youtube.com/@skateuapp',
    accessibilityLabel: 'Follow SkateU on YouTube',
  },
] as const;

export type SocialLink = (typeof SOCIAL_LINKS)[number];
export type SocialPlatformId = SocialLink['id'];
