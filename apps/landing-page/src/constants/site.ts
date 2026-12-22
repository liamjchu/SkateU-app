export const SITE_TITLE = "SkateU — Every school is a skatepark.";
export const SITE_DESCRIPTION =
  "The all-in-one skate spot map for your campus. Download SkateU on the App Store or request the Android beta.";

export const WAITLIST_EMAIL_STORAGE_KEY = "skateu.waitlistEmail";
export const WAITLIST_MAX_BODY_BYTES = 4_096;

export const DEFAULT_APP_STORE_URL =
  "https://apps.apple.com/us/app/skateu/id6801704965";

export function appStoreUrl(
  value = process.env.NEXT_PUBLIC_APP_STORE_URL
): string | null {
  const trimmed = value?.trim() || DEFAULT_APP_STORE_URL;

  try {
    const url = new URL(trimmed);

    if (url.protocol !== "https:") {
      return null;
    }

    if (url.hostname !== "apps.apple.com") {
      return null;
    }

    if (!url.pathname.includes("/app/")) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}
