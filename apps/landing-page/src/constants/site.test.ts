import { describe, expect, it } from "vitest";

import {
  DEFAULT_APP_STORE_URL,
  DEFAULT_PLAY_STORE_URL,
  SITE_DESCRIPTION,
  SITE_TITLE,
  appStoreUrl,
  playStoreUrl,
} from "./site";

describe("site copy", () => {
  it("uses the landing-page title", () => {
    expect(SITE_TITLE).toBe("SkateU — Every school is a skatepark.");
    expect(SITE_DESCRIPTION).toContain("campus");
    expect(SITE_DESCRIPTION).toContain("App Store");
    expect(SITE_DESCRIPTION).toContain("Google Play");
    expect(SITE_TITLE).not.toContain("Land tricks");
  });
});

describe("appStoreUrl", () => {
  it("accepts a public App Store URL", () => {
    expect(
      appStoreUrl("https://apps.apple.com/us/app/skateu/id6801704965")
    ).toBe("https://apps.apple.com/us/app/skateu/id6801704965");
  });

  it("uses the public SkateU App Store URL when none is provided", () => {
    expect(appStoreUrl(undefined)).toBe(DEFAULT_APP_STORE_URL);
    expect(appStoreUrl("")).toBe(DEFAULT_APP_STORE_URL);
  });

  it("rejects non-App Store URLs", () => {
    expect(appStoreUrl("https://example.test/app/skateu")).toBeNull();
    expect(appStoreUrl("http://apps.apple.com/us/app/skateu/id6801704965")).toBeNull();
    expect(appStoreUrl("https://apps.apple.com/us/developer/liam")).toBeNull();
  });
});

describe("playStoreUrl", () => {
  it("accepts a public Play Store URL", () => {
    expect(
      playStoreUrl(
        "https://play.google.com/store/apps/details?id=app.skateu.mobile"
      )
    ).toBe("https://play.google.com/store/apps/details?id=app.skateu.mobile");
  });

  it("uses the public SkateU Play Store URL when none is provided", () => {
    expect(playStoreUrl(undefined)).toBe(DEFAULT_PLAY_STORE_URL);
    expect(playStoreUrl("")).toBe(DEFAULT_PLAY_STORE_URL);
  });

  it("rejects non-Play Store URLs", () => {
    expect(playStoreUrl("https://example.test/store/apps/details")).toBeNull();
    expect(
      playStoreUrl(
        "http://play.google.com/store/apps/details?id=app.skateu.mobile"
      )
    ).toBeNull();
    expect(playStoreUrl("https://play.google.com/store/apps")).toBeNull();
  });
});
