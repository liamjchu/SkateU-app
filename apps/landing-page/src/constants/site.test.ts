import { describe, expect, it } from "vitest";

import {
  DEFAULT_APP_STORE_URL,
  SITE_DESCRIPTION,
  SITE_TITLE,
  appStoreUrl,
} from "./site";

describe("site copy", () => {
  it("uses the landing-page title", () => {
    expect(SITE_TITLE).toBe("SkateU — Every school is a skatepark.");
    expect(SITE_DESCRIPTION).toContain("campus");
    expect(SITE_DESCRIPTION).toContain("App Store");
    expect(SITE_DESCRIPTION).toContain("Android beta");
    expect(SITE_DESCRIPTION).not.toContain("Google Play");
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
