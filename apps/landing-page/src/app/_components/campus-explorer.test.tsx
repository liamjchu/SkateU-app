// @vitest-environment jsdom

import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, click, render, waitFor } from "../../test/react-dom";
import type { CampusSchool, CampusSpot } from "../../lib/campus";
import { CampusExplorer } from "./campus-explorer";

vi.mock("next/dynamic", () => ({
  default: () =>
    function MockCampusMap(props: {
      schoolName: string;
      spots: Array<{ id: string; name: string }>;
      onSelectSpot: (spotId: string) => void;
      onMapClick?: () => void;
    }) {
      return (
        <div aria-label={`Map of ${props.schoolName}`} onClick={() => props.onMapClick?.()}>
          {props.spots.map((spot) => (
            <button
              key={spot.id}
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                props.onSelectSpot(spot.id);
              }}
            >
              {spot.name} marker
            </button>
          ))}
        </div>
      );
    },
}));

const school: CampusSchool = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "George Mason University",
  city: "Fairfax",
  state: "VA",
  country: "US",
  lat: 38.83,
  lng: -77.3,
  numSpots: 2,
};

const ledge: CampusSpot = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Ledge",
  description: "Waxed curb",
  latitude: 38.831,
  longitude: -77.307,
  imageUrl: "https://cdn.example/ledge.jpg",
  likeCount: 1,
  creatorUsername: "ada",
  kind: "street",
};

const gap: CampusSpot = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Gap",
  description: "   ",
  latitude: 38.832,
  longitude: -77.308,
  imageUrl: null,
  likeCount: 0,
  creatorUsername: null,
  kind: "street",
};

const rail: CampusSpot = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "Rail",
  description: "Big stair",
  latitude: 37.23,
  longitude: -80.42,
  imageUrl: null,
  likeCount: 3,
  creatorUsername: null,
  schoolName: "Virginia Tech",
  kind: "street",
};

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as unknown as Response;
}

function buttonNamed(container: HTMLElement, name: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent === name);

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`${name} button missing.`);
  }

  return button;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("CampusExplorer", () => {
  it("opens spot info from a pin and closes it", async () => {
    window.history.replaceState(null, "", `/school/${school.id}`);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ spots: [ledge, gap] }))
    );
    const container = render(
      <CampusExplorer school={school} spots={[ledge, gap]} initialSpotId={null} />
    );

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/api/spots");
    });

    expect(container.textContent).toContain("George Mason University");
    expect(container.textContent).not.toContain("This school");
    expect(container.textContent).not.toContain("All spots");
    expect(container.querySelector("article")).toBeNull();

    click(buttonNamed(container, "Gap marker"));
    expect(container.querySelector("article")?.getAttribute("aria-label")).toBe("Gap");
    expect(container.textContent).toContain("No photo yet");
    expect(container.textContent).toContain("0 likes");
    expect(container.textContent).not.toContain("Added by");
    expect(window.location.search).toBe(`?spot=${gap.id}`);

    click(buttonNamed(container, "Close"));
    expect(container.querySelector("article")).toBeNull();
    expect(window.location.search).toBe("");

    click(buttonNamed(container, "Ledge marker"));
    expect(container.querySelector("img")?.getAttribute("src")).toBe(ledge.imageUrl);
    expect(container.textContent).toContain("Waxed curb");
    expect(container.textContent).toContain("1 like");
    expect(container.textContent).toContain("Added by @ada");
    expect(window.location.search).toBe(`?spot=${ledge.id}`);

    const image = container.querySelector("img");

    if (!(image instanceof HTMLImageElement)) {
      throw new Error("Photo missing.");
    }

    image.dispatchEvent(new Event("error"));
    await act(async () => undefined);
    expect(container.textContent).toContain("No photo yet");

    const map = container.querySelector("[aria-label='Map of George Mason University']");

    if (!(map instanceof HTMLElement)) {
      throw new Error("Map missing.");
    }

    click(map);
    expect(container.querySelector("article")).toBeNull();
  });

  it("opens a shared spot and ignores an unknown one", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ spots: [ledge] }))
    );
    const container = render(
      <CampusExplorer school={school} spots={[ledge]} initialSpotId={ledge.id} />
    );

    expect(container.textContent).toContain("Waxed curb");

    cleanup();
    const emptySelection = render(
      <CampusExplorer school={school} spots={[ledge]} initialSpotId={gap.id} />
    );

    expect(emptySelection.querySelector("article")).toBeNull();
    expect(emptySelection.textContent).toContain("Ledge marker");
  });

  it("shows an empty campus as just the map", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ spots: [] }))
    );
    const container = render(
      <CampusExplorer school={{ ...school, numSpots: 0 }} spots={[]} initialSpotId={null} />
    );

    expect(container.querySelector("[aria-label='Map of George Mason University']")).not.toBeNull();
    expect(container.querySelector("article")).toBeNull();
    expect(container.textContent).not.toContain("This school");
    expect(container.textContent).not.toContain("All spots");
  });

  it("loads every spot on the map", async () => {
    let resolveSpots: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveSpots = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(pending));
    const container = render(
      <CampusExplorer school={school} spots={[ledge, gap]} initialSpotId={null} />
    );

    expect(container.textContent).toContain("Ledge marker");
    expect(container.textContent).not.toContain("This school");
    await act(async () => {
      resolveSpots(jsonResponse({ spots: [ledge, rail, { name: "skip" }] }));
    });
    await waitFor(() => {
      expect(container.textContent).toContain("Rail marker");
    });

    expect(container.textContent).not.toContain("Gap marker");
    expect(fetch).toHaveBeenCalledTimes(1);

    click(buttonNamed(container, "Rail marker"));
    expect(container.textContent).toContain("Big stair");
    expect(container.textContent).toContain("Virginia Tech");
    expect(window.location.search).toBe(`?spot=${rail.id}`);
  });

  it("keeps this school’s spots when every spot fails to load", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: "down" }, false)));
    const container = render(
      <CampusExplorer school={school} spots={[ledge]} initialSpotId={null} />
    );

    await waitFor(() => {
      expect(container.textContent).toContain("All spots didn’t load.");
    });
    expect(container.textContent).toContain("Ledge marker");

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ spots: "nope" }));
    click(buttonNamed(container, "Retry"));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledTimes(2);
    });
    expect(container.textContent).toContain("All spots didn’t load.");

    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ spots: [rail] }));
    click(buttonNamed(container, "Retry"));
    await waitFor(() => {
      expect(container.textContent).toContain("Rail marker");
    });
    expect(container.textContent).not.toContain("All spots didn’t load.");
  });

  it("shows an empty map when every campus has no spots", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ spots: [] })));
    const container = render(
      <CampusExplorer school={school} spots={[ledge]} initialSpotId={null} />
    );

    await waitFor(() => {
      expect(container.textContent).not.toContain("Ledge marker");
    });
    expect(container.querySelector("[aria-label='Map of George Mason University']")).not.toBeNull();
    expect(container.querySelector("article")).toBeNull();
  });
});
