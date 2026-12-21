// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, render } from "../../test/react-dom";
import { BetaAccess } from "./beta-access";

vi.mock("next/image", () => ({
  default: () => null,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("BetaAccess", () => {
  it("links to the App Store and Play Store when URLs are configured", () => {
    vi.stubEnv(
      "NEXT_PUBLIC_APP_STORE_URL",
      "https://apps.apple.com/us/app/skateu/id6801704965"
    );
    vi.stubEnv(
      "NEXT_PUBLIC_PLAY_STORE_URL",
      "https://play.google.com/store/apps/details?id=app.skateu.mobile"
    );
    const container = render(<BetaAccess />);
    const iosLink = [...container.querySelectorAll("a")].find((item) =>
      item.textContent?.includes("Download SkateU for iOS")
    );
    const androidLink = [...container.querySelectorAll("a")].find((item) =>
      item.textContent?.includes("Download SkateU beta for Android")
    );

    expect(iosLink?.getAttribute("href")).toBe(
      "https://apps.apple.com/us/app/skateu/id6801704965"
    );
    expect(iosLink?.getAttribute("target")).toBe("_blank");
    expect(iosLink?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(androidLink?.getAttribute("href")).toBe(
      "https://play.google.com/store/apps/details?id=app.skateu.mobile"
    );
    expect(androidLink?.getAttribute("target")).toBe("_blank");
    expect(androidLink?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(
      container.querySelector('form[aria-label="Request Android beta access"]')
    ).toBeNull();
  });

  it("explains when the App Store link is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_STORE_URL", "https://example.test/app/skateu");
    const container = render(<BetaAccess />);

    expect(container.textContent).toContain(
      "The App Store link is not on this site yet"
    );
    expect(
      [...container.querySelectorAll("a")].some((item) =>
        item.textContent?.includes("Download SkateU for iOS")
      )
    ).toBe(false);
  });

  it("explains when the Play Store link is missing", () => {
    vi.stubEnv(
      "NEXT_PUBLIC_PLAY_STORE_URL",
      "https://example.test/store/apps/details"
    );
    const container = render(<BetaAccess />);

    expect(container.textContent).toContain(
      "The Play Store link is not on this site yet"
    );
    expect(
      [...container.querySelectorAll("a")].some((item) =>
        item.textContent?.includes("Download SkateU beta for Android")
      )
    ).toBe(false);
  });
});
