// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, render } from "../../test/react-dom";
import { AppCta } from "./app-cta";

vi.mock("next/image", () => ({
  default: () => null,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("AppCta", () => {
  it("links to the App Store and Play Store side by side", () => {
    const container = render(<AppCta />);
    const iosLink = container.querySelector(
      'a[href="https://apps.apple.com/us/app/skateu/id6801704965"]'
    );
    const androidLink = container.querySelector(
      'a[href="https://play.google.com/store/apps/details?id=app.skateu.mobile"]'
    );

    expect(container.textContent).toContain("Get SkateU on your phone");
    expect(iosLink?.textContent).toContain("Download SkateU for iOS");
    expect(iosLink?.getAttribute("target")).toBe("_blank");
    expect(androidLink?.textContent).toContain(
      "Download SkateU beta for Android"
    );
    expect(androidLink?.getAttribute("target")).toBe("_blank");
    expect(
      container.querySelector('form[aria-label="Request Android beta access"]')
    ).toBeNull();
  });

  it("explains when the App Store link is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_STORE_URL", "https://example.test/not-app-store");
    const container = render(<AppCta />);

    expect(container.textContent).toContain("The App Store link is not on this site yet");
  });

  it("explains when the Play Store link is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_PLAY_STORE_URL", "https://example.test/not-play-store");
    const container = render(<AppCta />);

    expect(container.textContent).toContain("The Play Store link is not on this site yet");
  });
});
