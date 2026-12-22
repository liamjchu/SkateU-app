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
  it("links to the App Store and asks Android users for a tester email", () => {
    vi.stubEnv(
      "NEXT_PUBLIC_APP_STORE_URL",
      "https://apps.apple.com/us/app/skateu/id6801704965"
    );
    const container = render(<BetaAccess />);
    const link = [...container.querySelectorAll("a")].find((item) =>
      item.textContent?.includes("Download SkateU for iOS")
    );

    expect(link?.getAttribute("href")).toBe(
      "https://apps.apple.com/us/app/skateu/id6801704965"
    );
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(container.textContent).toContain("Send your Play email");
    expect(
      container.querySelector('form[aria-label="Request Android beta access"]')
    ).not.toBeNull();
    expect(
      [...container.querySelectorAll("a")].some((item) =>
        item.textContent?.includes("Download SkateU beta for Android")
      )
    ).toBe(false);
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
});
