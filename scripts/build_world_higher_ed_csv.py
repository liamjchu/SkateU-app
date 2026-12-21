#!/usr/bin/env python3
"""Build a CSV of non-US higher-education campuses from Wikidata.

Uses only the Python standard library. Queries the public Wikidata SPARQL
endpoint for universities/colleges outside the United States that have
coordinates. Output columns match the schools seeder:

  name,city,state,country,latitude,longitude,type,external_key

US higher-ed stays in all_us_schools.csv (IPEDS). This file is additive only.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


DEFAULT_OUTPUT = Path("world_higher_ed_schools.csv")
SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "SkateUSchoolImporter/1.0 (https://skateu.app; school directory build)"
PAGE_SIZE = 500
REQUEST_TIMEOUT_SECONDS = 90
RETRY_DELAY_SECONDS = 3
MAX_RETRIES = 4
OUTPUT_COLUMNS = [
    "name",
    "city",
    "state",
    "country",
    "latitude",
    "longitude",
    "type",
    "external_key",
]

# Higher education institution (Q38723) plus subclasses via P279*.
# Per-country queries stay under Wikidata timeouts; a global walk does not.
# Direct P31-only types miss country-specific classes (e.g. "university in
# France", grande école) that Lyon campuses use.
HIGHER_ED_CLASS = "wd:Q38723"

POINT_RE = re.compile(
    r"^Point\(\s*(?P<lng>-?\d+(?:\.\d+)?)\s+(?P<lat>-?\d+(?:\.\d+)?)\s*\)$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class SchoolRecord:
    name: str
    city: str
    state: str
    country: str
    latitude: str
    longitude: str
    external_key: str


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Query Wikidata for non-US higher-education campuses and write "
            "world_higher_ed_schools.csv."
        )
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--page-size",
        type=int,
        default=PAGE_SIZE,
        help=f"SPARQL page size per country (default {PAGE_SIZE}).",
    )
    parser.add_argument(
        "--countries",
        type=str,
        default="",
        help="Comma-separated ISO country codes to query (default: all non-US).",
    )
    parser.add_argument(
        "--max-countries",
        type=int,
        default=0,
        help="Stop after N countries (0 = no limit). Useful for smoke tests.",
    )
    return parser.parse_args()


def fetch_bindings(query: str) -> list[dict]:
    body = urllib.parse.urlencode({"query": query, "format": "json"}).encode("utf-8")
    request = urllib.request.Request(
        SPARQL_ENDPOINT,
        data=body,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/sparql-results+json",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )

    last_error: Exception | None = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
                payload = json.loads(response.read().decode("utf-8"))
            return payload.get("results", {}).get("bindings", [])
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
            last_error = error
            if attempt == MAX_RETRIES:
                break
            delay = RETRY_DELAY_SECONDS * attempt
            print(
                f"SPARQL request failed ({error}); retrying in {delay}s "
                f"(attempt {attempt}/{MAX_RETRIES})...",
                file=sys.stderr,
            )
            time.sleep(delay)

    raise RuntimeError(f"Wikidata SPARQL request failed after retries: {last_error}")


def binding_value(binding: dict, key: str) -> str:
    node = binding.get(key)
    if not isinstance(node, dict):
        return ""
    value = node.get("value")
    return value.strip() if isinstance(value, str) else ""


def parse_qid(item_uri: str) -> str | None:
    if not item_uri:
        return None
    match = re.search(r"/(Q\d+)$", item_uri)
    return match.group(1) if match else None


def parse_point(coord: str) -> tuple[float, float] | None:
    match = POINT_RE.match(coord.strip())
    if not match:
        return None
    lng = float(match.group("lng"))
    lat = float(match.group("lat"))
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None
    return lat, lng


def clean_label(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def fetch_country_qids() -> dict[str, str]:
    """Map ISO 3166-1 alpha-2 -> Wikidata country QID (excluding US)."""
    query = """
SELECT ?code ?country WHERE {
  ?country wdt:P31/wdt:P279* wd:Q6256 .
  ?country wdt:P297 ?code .
  FILTER(STRLEN(?code) = 2)
  FILTER(STR(?code) != "US")
}
""".strip()

    print("Fetching country ISO → Wikidata QID map...")
    bindings = fetch_bindings(query)
    mapping: dict[str, str] = {}
    for binding in bindings:
        code = binding_value(binding, "code").upper()
        qid = parse_qid(binding_value(binding, "country"))
        if len(code) == 2 and code.isalpha() and qid and code not in mapping:
            mapping[code] = qid

    print(f"  Found {len(mapping):,} countries.")
    return mapping


def build_query(country_qid: str, offset: int, page_size: int) -> str:
    return f"""
SELECT DISTINCT ?item ?itemLabel ?coord ?adminLabel WHERE {{
  ?item wdt:P31/wdt:P279* {HIGHER_ED_CLASS} .
  ?item wdt:P625 ?coord .
  ?item wdt:P17 wd:{country_qid} .
  OPTIONAL {{ ?item wdt:P131 ?admin . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul". }}
}}
ORDER BY ?item
LIMIT {page_size}
OFFSET {offset}
""".strip()


def record_from_binding(binding: dict, country: str) -> SchoolRecord | None:
    qid = parse_qid(binding_value(binding, "item"))
    name = clean_label(binding_value(binding, "itemLabel"))
    admin = clean_label(binding_value(binding, "adminLabel"))
    point = parse_point(binding_value(binding, "coord"))

    if not qid or not name or point is None:
        return None

    if name.upper() == qid:
        return None

    city = admin[:100] if admin and admin.upper() != qid else country
    state = ""

    lat, lng = point
    return SchoolRecord(
        name=name,
        city=city,
        state=state,
        country=country,
        latitude=f"{lat:.6f}",
        longitude=f"{lng:.6f}",
        external_key=f"wikidata:{qid}",
    )


def iter_country_records(
    country: str, country_qid: str, page_size: int
) -> Iterable[SchoolRecord]:
    offset = 0
    seen_keys: set[str] = set()

    while True:
        bindings = fetch_bindings(build_query(country_qid, offset, page_size))
        if not bindings:
            break

        for binding in bindings:
            record = record_from_binding(binding, country)
            if record is None or record.external_key in seen_keys:
                continue
            seen_keys.add(record.external_key)
            yield record

        if len(bindings) < page_size:
            break

        offset += page_size
        time.sleep(0.4)


def iter_records(
    country_qids: dict[str, str],
    countries: list[str],
    page_size: int,
    max_countries: int,
) -> Iterable[SchoolRecord]:
    seen_keys: set[str] = set()
    total = 0
    selected = [code for code in countries if code in country_qids]

    for index, country in enumerate(selected):
        if max_countries > 0 and index >= max_countries:
            break

        print(f"Fetching {country} ({index + 1}/{len(selected)})...")
        country_count = 0
        try:
            for record in iter_country_records(
                country, country_qids[country], page_size
            ):
                if record.external_key in seen_keys:
                    continue
                seen_keys.add(record.external_key)
                country_count += 1
                total += 1
                yield record
        except RuntimeError as error:
            print(f"  Skipping {country}: {error}", file=sys.stderr)
            continue

        print(f"  Kept {country_count:,} schools ({total:,} unique so far).")
        time.sleep(0.5)


def write_csv(output: Path, records: Iterable[SchoolRecord]) -> int:
    output.parent.mkdir(parents=True, exist_ok=True)
    count = 0

    with output.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        for record in records:
            writer.writerow(
                {
                    "name": record.name,
                    "city": record.city,
                    "state": record.state,
                    "country": record.country,
                    "latitude": record.latitude,
                    "longitude": record.longitude,
                    "type": "higher_ed",
                    "external_key": record.external_key,
                }
            )
            count += 1

    return count


def resolve_countries(raw: str, available: dict[str, str]) -> list[str]:
    if not raw.strip():
        return sorted(available.keys())

    codes: list[str] = []
    seen: set[str] = set()
    for part in raw.split(","):
        code = part.strip().upper()
        if (
            len(code) != 2
            or not code.isalpha()
            or code == "US"
            or code in seen
            or code not in available
        ):
            continue
        seen.add(code)
        codes.append(code)
    return codes


def main() -> int:
    args = parse_args()
    if args.page_size < 1 or args.page_size > 2000:
        print("--page-size must be between 1 and 2000.", file=sys.stderr)
        return 1

    try:
        country_qids = fetch_country_qids()
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return 1

    if not country_qids:
        print("No country QIDs returned from Wikidata.", file=sys.stderr)
        return 1

    countries = resolve_countries(args.countries, country_qids)
    if not countries:
        print("No valid non-US country codes to query.", file=sys.stderr)
        return 1

    try:
        count = write_csv(
            args.output,
            iter_records(
                country_qids, countries, args.page_size, args.max_countries
            ),
        )
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return 1

    print(f"Wrote {count:,} non-US higher-ed schools to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
