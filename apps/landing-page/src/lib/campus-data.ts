import "server-only";

import {
  ALL_SPOTS_LIMIT,
  mapSchoolRow,
  mapSpotRow,
  MIN_SCHOOL_SEARCH_LENGTH,
  SCHOOL_SEARCH_LIMIT,
  SPOTS_PAGE_SIZE,
  isSchoolId,
  type CampusSchool,
  type CampusSpot,
} from "./campus";

export class CampusDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CampusDataError";
  }
}

const VISIBLE_SPOT_STATUSES = "in.(active,under_review)";
// Hint the creator FK so PostgREST does not confuse it with the many-to-many
// path through spot_contribution_awards (PGRST201).
const SPOT_SELECT =
  "id,name,description,latitude,longitude,image_urls,kind,likes_count,status,creator:profiles!spots_created_by_profile_fkey(username),schools(name)";

export async function searchSchools(query: string): Promise<CampusSchool[]> {
  const trimmed = query.trim().slice(0, 80);

  if (trimmed.length < MIN_SCHOOL_SEARCH_LENGTH) {
    return [];
  }

  const body = await postJson("/rest/v1/rpc/search_schools", {
    p_query: trimmed,
    p_types: null,
    p_limit: SCHOOL_SEARCH_LIMIT,
  });

  return mapRows(body, mapSchoolRow);
}

export async function getSchool(id: string): Promise<CampusSchool | null> {
  if (!isSchoolId(id)) {
    return null;
  }

  const rows = mapRows(
    await getJson("/rest/v1/schools", {
      id: `eq.${id}`,
      select: "id,name,city,state,country,latitude,longitude,numspots",
    }),
    mapSchoolRow
  );

  return rows[0] ?? null;
}

export async function getPopularSchool(): Promise<CampusSchool | null> {
  const rows = mapRows(
    await getJson("/rest/v1/schools", {
      select: "id,name,city,state,country,latitude,longitude,numspots",
      order: "numspots.desc,id.asc",
      limit: "1",
    }),
    mapSchoolRow
  );

  return rows[0] ?? null;
}

async function getPagedSpotRows(
  params: Record<string, string>,
  maxRows: number
): Promise<unknown[]> {
  const rows: unknown[] = [];

  for (let offset = 0; rows.length < maxRows; offset += SPOTS_PAGE_SIZE) {
    const pageLimit = Math.min(SPOTS_PAGE_SIZE, maxRows - rows.length);
    const page = await getJson("/rest/v1/spots", {
      ...params,
      limit: String(pageLimit),
      offset: String(offset),
    });

    if (!Array.isArray(page)) {
      throw new CampusDataError("School data could not be read.");
    }

    rows.push(...page);
    if (page.length < pageLimit) {
      break;
    }
  }

  return rows.slice(0, maxRows);
}

export async function getAllSpots(): Promise<CampusSpot[]> {
  return mapRows(
    await getPagedSpotRows(
      {
        status: VISIBLE_SPOT_STATUSES,
        select: SPOT_SELECT,
        order: "name.asc",
      },
      ALL_SPOTS_LIMIT
    ),
    mapSpotRow
  );
}

export async function getSchoolSpots(schoolId: string): Promise<CampusSpot[]> {
  if (!isSchoolId(schoolId)) {
    return [];
  }

  return mapRows(
    await getPagedSpotRows(
      {
        school_id: `eq.${schoolId}`,
        status: VISIBLE_SPOT_STATUSES,
        select: SPOT_SELECT,
        order: "name.asc",
      },
      ALL_SPOTS_LIMIT
    ),
    mapSpotRow
  );
}

function mapRows<T>(body: unknown, mapRow: (value: unknown) => T | null): T[] {
  if (!Array.isArray(body)) {
    throw new CampusDataError("School data could not be read.");
  }

  return body.flatMap((row) => {
    const mapped = mapRow(row);
    return mapped ? [mapped] : [];
  });
}

async function getJson(path: string, params: Record<string, string>): Promise<unknown> {
  const config = requiredConfig();
  const url = new URL(path, config.url);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  return readResponse(
    await fetch(url, {
      headers: authHeaders(config.apiKey),
      cache: "no-store",
    })
  );
}

async function postJson(path: string, body: unknown): Promise<unknown> {
  const config = requiredConfig();

  return readResponse(
    await fetch(new URL(path, config.url), {
      method: "POST",
      headers: {
        ...authHeaders(config.apiKey),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    })
  );
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new CampusDataError("School data is unavailable.");
  }

  try {
    return await response.json();
  } catch {
    throw new CampusDataError("School data could not be read.");
  }
}

function requiredConfig(): { url: string; apiKey: string } {
  // Server REST must hit the project API host. A custom auth domain such as
  // auth.skateu.app does not serve /rest/v1 and returns "Project not specified."
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const apiKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !apiKey) {
    throw new CampusDataError("School search database is not configured.");
  }

  return { url, apiKey };
}

function authHeaders(apiKey: string): HeadersInit {
  return {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
  };
}
