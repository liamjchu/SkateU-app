"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  readClientSpots,
  type CampusSchool,
  type CampusSpot,
} from "../../lib/campus";

const CampusMap = dynamic(() => import("./campus-map").then((module) => module.CampusMap), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center bg-surface-soft text-sm font-medium text-muted">
      Loading map…
    </div>
  ),
});

type CampusExplorerProps = {
  school: CampusSchool;
  spots: CampusSpot[];
  initialSpotId: string | null;
  startWithAllSpots?: boolean;
};

export function CampusExplorer({
  school,
  spots,
  initialSpotId,
  startWithAllSpots = false,
}: CampusExplorerProps) {
  const [selectedSpotId, setSelectedSpotId] = useState(initialSpotId);
  const [allSpots, setAllSpots] = useState<CampusSpot[] | null>(null);
  const [allSpotsError, setAllSpotsError] = useState(false);
  const allSpotsRequest = useRef<Promise<CampusSpot[]> | null>(null);
  const visibleSpots = startWithAllSpots && allSpots ? allSpots : spots;
  const selectedSpot = visibleSpots.find((spot) => spot.id === selectedSpotId) ?? null;
  const selectSpot = useCallback((spotId: string) => {
    setSelectedSpotId(spotId);
    writeSpotParam(spotId);
  }, []);
  const clearSpot = useCallback(() => {
    setSelectedSpotId(null);
    writeSpotParam(null);
  }, []);

  const loadAllSpots = useCallback(async () => {
    try {
      if (!allSpotsRequest.current) {
        allSpotsRequest.current = requestAllSpots().catch((error: unknown) => {
          allSpotsRequest.current = null;
          throw error;
        });
      }

      const parsed = await allSpotsRequest.current;
      setAllSpots(parsed);
      setAllSpotsError(false);
    } catch {
      setAllSpotsError(true);
    }
  }, []);

  useEffect(() => {
    if (!startWithAllSpots) {
      return;
    }

    void loadAllSpots();
  }, [loadAllSpots, startWithAllSpots]);

  return (
    <div className="absolute inset-0">
      <h1 className="sr-only">{school.name}</h1>
      <CampusMap
        schoolName={school.name}
        latitude={school.lat}
        longitude={school.lng}
        spots={visibleSpots}
        selectedSpotId={selectedSpot?.id ?? null}
        onSelectSpot={selectSpot}
        onMapClick={clearSpot}
      />

      {allSpotsError ? (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
          <div
            role="alert"
            className="pointer-events-auto flex items-center gap-3 rounded-full bg-field px-4 py-2 shadow-[0_8px_24px_rgba(42,34,36,0.16)]"
          >
            <p className="text-sm font-medium text-ink">All spots didn’t load.</p>
            <button type="button" className="min-h-11 text-sm font-bold text-brand" onClick={() => void loadAllSpots()}>
              Retry
            </button>
          </div>
        </div>
      ) : null}

      {selectedSpot ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center p-3 sm:p-4">
          <div className="pointer-events-auto w-full max-w-md rounded-2xl bg-field p-4 shadow-[0_8px_24px_rgba(42,34,36,0.16)]">
            <SpotCard
              spot={selectedSpot}
              showSchoolName={startWithAllSpots}
              onClose={clearSpot}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SpotCard({
  spot,
  showSchoolName,
  onClose,
}: {
  spot: CampusSpot;
  showSchoolName: boolean;
  onClose: () => void;
}) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const description = spot.description.trim();
  const showPhoto = spot.imageUrl !== null && !photoFailed;

  return (
    <article aria-label={spot.name}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-bold text-ink">{spot.name}</h2>
          {showSchoolName && spot.schoolName ? (
            <p className="mt-1 text-sm font-medium text-muted">{spot.schoolName}</p>
          ) : null}
        </div>
        <button
          type="button"
          className="min-h-11 shrink-0 text-sm font-bold text-brand"
          onClick={onClose}
        >
          Close
        </button>
      </div>
      {showPhoto ? (
        <img
          src={spot.imageUrl ?? undefined}
          alt={spot.name}
          className="mb-3 h-40 w-full rounded-xl object-cover"
          referrerPolicy="no-referrer"
          onError={() => setPhotoFailed(true)}
        />
      ) : (
        <p className="mb-3 rounded-xl bg-surface-soft px-4 py-8 text-center text-sm font-medium text-muted">
          No photo yet
        </p>
      )}
      {description ? (
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-muted-strong">
          {description}
        </p>
      ) : null}
      <p className="mt-3 text-sm font-bold text-ink">{likeLabel(spot.likeCount)}</p>
      {spot.creatorUsername ? (
        <p className="mt-1 text-sm font-medium text-muted">Added by @{spot.creatorUsername}</p>
      ) : null}
    </article>
  );
}

async function requestAllSpots(): Promise<CampusSpot[]> {
  const response = await fetch("/api/spots");

  if (!response.ok) {
    throw new Error("All spots are unavailable.");
  }

  const body: unknown = await response.json();

  if (typeof body !== "object" || body === null || !("spots" in body) || !Array.isArray(body.spots)) {
    throw new Error("All spots could not be read.");
  }

  return readClientSpots(body.spots);
}

function likeLabel(count: number): string {
  return count === 1 ? "1 like" : `${count} likes`;
}

function writeSpotParam(spotId: string | null) {
  const url = new URL(window.location.href);

  if (spotId) {
    url.searchParams.set("spot", spotId);
  } else {
    url.searchParams.delete("spot");
  }

  const search = url.searchParams.toString();
  window.history.replaceState(null, "", search ? `${url.pathname}?${search}` : url.pathname);
}
