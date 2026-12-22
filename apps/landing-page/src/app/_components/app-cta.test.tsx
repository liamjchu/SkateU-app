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
  it("links to the App Store and shows the Android beta email form", () => {
    const container = render(<AppCta />);
    const link = container.querySelector(
      'a[href="https://apps.apple.com/us/app/skateu/id6801704965"]'
    );

    expect(container.textContent).toContain("Get SkateU on your phone");
    expect(container.textContent).toContain(
      "In the app you can explore the map, add spots, and share photos."
    );
    expect(container.textContent).toContain("Android beta");
    expect(link?.textContent).toContain("Download SkateU for iOS");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(
      container.querySelector('form[aria-label="Request Android beta access"]')
    ).not.toBeNull();
    expect(
      container.querySelector(
        'a[href="https://play.google.com/store/apps/details?id=app.skateu.mobile"]'
      )
    ).toBeNull();
  });

  it("explains when the App Store link is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_STORE_URL", "https://example.test/not-app-store");
    const container = render(<AppCta />);

    expect(container.textContent).toContain("The App Store link is not on this site yet");
  });
});
