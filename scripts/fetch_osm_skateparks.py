#!/usr/bin/env python3
"""Fetch worldwide OSM skatepark features via Overpass and write a CSV.

Includes:
  - leisure=skatepark
  - leisure=pitch + sport=skateboard (common tagging, e.g. Burnside)
  - leisure=sports_centre + sport=skateboard

Excludes shop=* (skate shops). Attribution: © OpenStreetMap contributors.

Usage:
  python scripts/fetch_osm_skateparks.py
  python scripts/fetch_osm_skateparks.py --countries US,CA,GB --output osm_skateparks.csv
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

OVERPASS_URLS = [
    "https://overpass.openstreetmap.fr/api/interpreter",
    "https://overpass.osm.ch/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
DEFAULT_OUTPUT = Path("osm_skateparks.csv")
OUTPUT_COLUMNS = ["external_id", "name", "latitude", "longitude"]
USER_AGENT = "SkateU-osm-skateparks/1.0 (https://skateu.app; support@skateu.app)"
REQUEST_PAUSE_SEC = 1.5
MAX_RETRIES = 4

# ISO 3166-1 alpha-2 codes used for area["ISO3166-1"=..] queries.
DEFAULT_COUNTRIES = [
    "AD", "AE", "AF", "AL", "AM", "AO", "AR", "AT", "AU", "AZ",
    "BA", "BD", "BE", "BG", "BH", "BO", "BR", "BY", "BZ", "CA",
    "CH", "CL", "CN", "CO", "CR", "CU", "CY", "CZ", "DE", "DK",
    "DO", "DZ", "EC", "EE", "EG", "ES", "ET", "FI", "FR", "GB",
    "GE", "GH", "GR", "GT", "HK", "HN", "HR", "HU", "ID", "IE",
    "IL", "IN", "IQ", "IR", "IS", "IT", "JM", "JO", "JP", "KE",
    "KG", "KH", "KR", "KW", "KZ", "LA", "LB", "LK", "LT", "LU",
    "LV", "MA", "MD", "ME", "MK", "MM", "MN", "MT", "MX", "MY",
    "NG", "NI", "NL", "NO", "NP", "NZ", "PA", "PE", "PH", "PK",
    "PL", "PR", "PT", "PY", "QA", "RO", "RS", "RU", "SA", "SE",
    "SG", "SI", "SK", "SV", "TH", "TN", "TR", "TW", "TZ", "UA",
    "UG", "US", "UY", "UZ", "VE", "VN", "ZA", "ZM", "ZW",
]


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch OSM skateparks into a CSV for SkateU seeding."
    )
    parser.add_argument(
        "--countries",
        default="",
        help="Comma-separated ISO country codes (default: built-in world list).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Output CSV path (default: {DEFAULT_OUTPUT}).",
    )
    parser.add_argument(
        "--pause",
        type=float,
        default=REQUEST_PAUSE_SEC,
        help=f"Seconds to sleep between country queries (default: {REQUEST_PAUSE_SEC}).",
    )
    return parser.parse_args(argv)


def country_list(raw: str) -> list[str]:
    if not raw.strip():
        return list(DEFAULT_COUNTRIES)
    codes = []
    for part in raw.split(","):
        code = part.strip().upper()
        if len(code) == 2 and code.isalpha():
            codes.append(code)
    if not codes:
        raise SystemExit("No valid ISO country codes in --countries.")
    return codes


def overpass_query(country: str) -> str:
    # out center gives a lat/lon for ways and relations.
    return f"""
[out:json][timeout:180];
area["ISO3166-1"="{country}"][admin_level=2]->.searchArea;
(
  nwr["leisure"="skatepark"](area.searchArea);
  nwr["leisure"="pitch"]["sport"="skateboard"](area.searchArea);
  nwr["leisure"="sports_centre"]["sport"="skateboard"](area.searchArea);
);
out center tags;
""".strip()


def fetch_overpass(query: str) -> dict[str, Any]:
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_error: Exception | None = None
    attempt = 0
    for url in OVERPASS_URLS:
        for _ in range(MAX_RETRIES):
            attempt += 1
            request = urllib.request.Request(
                url,
                data=body,
                method="POST",
                headers={
                    "Content-Type": "application/x-www-form-urlencoded",
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json",
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=240) as response:
                    payload = response.read().decode("utf-8")
                parsed = json.loads(payload)
                if not isinstance(parsed, dict):
                    raise json.JSONDecodeError("expected object", payload, 0)
                return parsed
            except (
                urllib.error.HTTPError,
                urllib.error.URLError,
                TimeoutError,
                json.JSONDecodeError,
            ) as error:
                last_error = error
                sleep_for = min(45.0, REQUEST_PAUSE_SEC * (2 ** min(attempt - 1, 4)))
                print(
                    f"  Overpass attempt {attempt} ({url}) failed: {error}; "
                    f"sleeping {sleep_for:.1f}s",
                    file=sys.stderr,
                )
                time.sleep(sleep_for)
    raise RuntimeError(f"Overpass failed after retries: {last_error}")


def element_coords(element: dict[str, Any]) -> tuple[float, float] | None:
    if element.get("type") == "node":
        lat = element.get("lat")
        lon = element.get("lon")
    else:
        center = element.get("center") or {}
        lat = center.get("lat")
        lon = center.get("lon")
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return None
    if not (-90 <= float(lat) <= 90 and -180 <= float(lon) <= 180):
        return None
    return float(lat), float(lon)


def element_name(tags: dict[str, Any]) -> str:
    for key in ("name", "name:en", "official_name", "alt_name"):
        value = tags.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()[:100]
    return "Unnamed skatepark"


def element_external_id(element: dict[str, Any]) -> str | None:
    osm_type = element.get("type")
    osm_id = element.get("id")
    if osm_type not in ("node", "way", "relation") or not isinstance(osm_id, int):
        return None
    return f"{osm_type}/{osm_id}"


def is_skatepark_feature(tags: dict[str, Any]) -> bool:
    # Skip shops / retail even if they carry sport=skateboard.
    if tags.get("shop"):
        return False
    leisure = tags.get("leisure")
    sport = tags.get("sport")
    if leisure == "skatepark":
        return True
    if leisure in ("pitch", "sports_centre") and sport == "skateboard":
        return True
    return False


def collect_rows(elements: list[dict[str, Any]]) -> dict[str, dict[str, str]]:
    rows: dict[str, dict[str, str]] = {}
    for element in elements:
        external_id = element_external_id(element)
        coords = element_coords(element)
        if not external_id or coords is None:
            continue
        tags = element.get("tags") if isinstance(element.get("tags"), dict) else {}
        if not is_skatepark_feature(tags):
            continue
        lat, lon = coords
        rows[external_id] = {
            "external_id": external_id,
            "name": element_name(tags),
            "latitude": f"{lat:.7f}",
            "longitude": f"{lon:.7f}",
        }
    return rows


def write_csv(path: Path, rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    countries = country_list(args.countries)
    merged: dict[str, dict[str, str]] = {}

    print(f"Fetching skateparks for {len(countries)} countries…")
    for index, country in enumerate(countries, start=1):
        print(f"[{index}/{len(countries)}] {country}")
        try:
            payload = fetch_overpass(overpass_query(country))
        except Exception as error:  # noqa: BLE001 — continue other countries
            print(f"  Skipping {country}: {error}", file=sys.stderr)
            time.sleep(args.pause)
            continue

        elements = payload.get("elements")
        if not isinstance(elements, list):
            print(f"  Skipping {country}: unexpected Overpass payload", file=sys.stderr)
            time.sleep(args.pause)
            continue

        batch = collect_rows(elements)
        print(f"  {len(batch)} features")
        merged.update(batch)
        time.sleep(args.pause)

    rows = sorted(merged.values(), key=lambda row: row["external_id"])
    write_csv(args.output, rows)
    print(f"Wrote {len(rows)} skateparks to {args.output}")
    print("Data © OpenStreetMap contributors (ODbL).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
