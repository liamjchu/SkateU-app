import fc from 'fast-check';

import { IMAGE_SANITIZE_ERROR } from '../../../lib/sanitizeImage';
import { HOME_SPOTS_PAGE_SIZE } from '../../../lib/homeFeed';
import {
    CAMERA_MAKE,
    CAPTURE_TIME,
    containsAscii,
    jpegWithPrivateMetadata,
} from '../../../lib/__tests__/imageFixtures';
import {
    ALLOWED_IMAGE_TYPES,
    buildInsertRecord,
    DatabaseSpot,
    DELETE,
    DESCRIPTION_MAX,
    finalizePendingSpotEdit,
    finalizePendingSpotModeration,
    GET,
    isHiddenSpotStatus,
    mapSpot,
    MAX_IMAGE_BYTES,
    MAX_IMAGES,
    LEGACY_MAP_SPOTS_LIMIT,
    MAP_PIN_PAGE_SIZE,
    MAP_PIN_SELECT_COLUMNS,
    MAP_SPOTS_LIMIT,
    MAX_SCHOOL_ID_LENGTH,
    NAME_MAX,
    PATCH,
    parseSpotStatus,
    POST,
    parseImageOrder,
    PENDING_SPOT_STATUS,
    resolveImageOrder,
    sanitizeUploadedImages,
    SpotImageFile,
    uploadImages,
    ValidatedPostBody,
    validateImageFile,
    validatePatchBody,
    validatePostBody,
    validateSchoolId,
    validateSpotId,
    VISIBLE_SPOT_STATUS_FILTER,
    applyRecentFeedSpotFilter,
} from '../spots+api';

const mockDeferredTasks: Array<() => Promise<unknown> | void> = [];

jest.mock('expo-server', () => ({
  deferTask: (fn: () => Promise<unknown> | void) => {
    mockDeferredTasks.push(fn);
  },
}));

async function flushDeferredSpotModeration(): Promise<void> {
  const tasks = mockDeferredTasks.splice(0, mockDeferredTasks.length);
  for (const task of tasks) {
    await task();
  }
}

// --- Test helpers -----------------------------------------------------------

type FetchMock = jest.Mock<Promise<Response>, [string | URL | Request, RequestInit?]>;

const originalFetch = global.fetch;
const originalEnv = { ...process.env };

function setConfigured(): void {
  process.env.SUPABASE_URL = 'https://project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret-key';
  process.env.OPENAI_API_KEY = 'test-openai-key';
  delete process.env.SUPABASE_ANON_KEY;
}

function openAIApprovalResponse(): Response {
  return jsonResponse({
    choices: [
      {
        message: {
          content: JSON.stringify({ approved: true, flag: 'NONE', reason: '' }),
        },
      },
    ],
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeImageFile(type: string, size: number, bytes = 4): SpotImageFile {
  return {
    type,
    size,
    arrayBuffer: async () => new ArrayBuffer(bytes),
  };
}

function jpegFile(bytes: Uint8Array, name = 'spot.jpg'): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type: 'image/jpeg' });
}

function requestBodyBytes(body: BodyInit | null | undefined): Uint8Array {
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(body);
  }
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  throw new Error('Expected an ArrayBuffer upload body.');
}

afterEach(() => {
  mockDeferredTasks.length = 0;
  global.fetch = originalFetch;
  process.env = { ...originalEnv };
  jest.restoreAllMocks();
});

// --- Property 1 (3.2): schoolId validation ----------------------------------

describe('validateSchoolId', () => {
  // Feature: global-spots, Property 1: schoolId validation accepts valid ids
  // and rejects invalid ones
  // Validates: Requirements 4.2, 4.4, 4.5
  it('accepts iff it matches the pattern and length is 1-64', () => {
    fc.assert(
      fc.property(fc.string(), (value: string) => {
        const expected =
          value.length >= 1 &&
          value.length <= MAX_SCHOOL_ID_LENGTH &&
          /^[A-Za-z0-9_-]+$/.test(value);
        expect(validateSchoolId(value).ok).toBe(expected);
      }),
      { numRuns: 100 }
    );
  });

  it('rejects null (missing) ids', () => {
    expect(validateSchoolId(null).ok).toBe(false);
  });

  it('rejects ids longer than 64 characters', () => {
    expect(validateSchoolId('a'.repeat(65)).ok).toBe(false);
  });

  it('accepts a representative valid id', () => {
    const result = validateSchoolId('school_123-ABC');
    expect(result).toEqual({ ok: true, value: 'school_123-ABC' });
  });
});

// --- Property 2 (3.4): row -> Spot mapping ----------------------------------

describe('mapSpot', () => {
  // Feature: global-spots, Property 2: row->Spot mapping populates every
  // required field
  // Validates: Requirements 4.6, 5.7, 8.4
  it('populates every required field with the correct type', () => {
    const rowArb = fc.record({
      id: fc.string({ minLength: 1 }),
      school_id: fc.option(fc.string({ minLength: 1 }), { nil: null }),
      name: fc.string(),
      description: fc.string(),
      latitude: fc.double({ noNaN: true }),
      longitude: fc.double({ noNaN: true }),
      city: fc.option(fc.string(), { nil: null }),
      state: fc.option(fc.string(), { nil: null }),
      image_urls: fc.array(fc.string()),
      created_at: fc.date({ noInvalidDate: true }).map((d) => d.toISOString()),
      updated_at: fc.date({ noInvalidDate: true }).map((d) => d.toISOString()),
      schools: fc.option(
        fc.record({ name: fc.string(), city: fc.string(), state: fc.string() }),
        { nil: null }
      ),
      creator: fc.option(
        fc.record({ username: fc.option(fc.string(), { nil: null }) }),
        { nil: null }
      ),
    });

    fc.assert(
      fc.property(rowArb, (row: DatabaseSpot) => {
        const spot = mapSpot(row);
        expect(typeof spot.id).toBe('string');
        expect(typeof spot.name).toBe('string');
        expect(typeof spot.description).toBe('string');
        expect(typeof spot.latitude).toBe('number');
        expect(typeof spot.longitude).toBe('number');
        expect(Array.isArray(spot.imageUris)).toBe(true);
        expect(typeof spot.city).toBe('string');
        expect(typeof spot.state).toBe('string');
        expect(typeof spot.schoolName).toBe('string');
        if (row.school_id) {
          expect(spot.schoolId).toBe(row.school_id);
        } else {
          expect(spot.schoolId).toBeUndefined();
        }
        expect(typeof spot.commentCount).toBe('number');
      }),
      { numRuns: 100 }
    );
  });
});

// --- Property 3 (3.6): POST body validation ---------------------------------

describe('validatePostBody', () => {
  // Feature: global-spots, Property 3: POST body validation enforces required
  // fields, lengths, and coordinate ranges
  // Validates: Requirements 5.2, 5.3, 5.4, 5.5
  it('succeeds iff all field predicates hold and names the offending field otherwise', () => {
    const fieldsArb = fc.record({
      schoolId: fc.string(),
      name: fc.string(),
      description: fc.string(),
      latitude: fc.oneof(
        fc.double({ noNaN: true }).map(String),
        fc.string()
      ),
      longitude: fc.oneof(
        fc.double({ noNaN: true }).map(String),
        fc.string()
      ),
    });

    fc.assert(
      fc.property(fieldsArb, (fields: Record<string, string>) => {
        const schoolId = fields.schoolId.trim();
        const name = fields.name.trim();
        const description = fields.description.trim();
        const rawLat = fields.latitude.trim();
        const rawLng = fields.longitude.trim();
        const lat = Number(rawLat);
        const lng = Number(rawLng);

        const schoolOk =
          schoolId.length === 0 ||
          (schoolId.length <= MAX_SCHOOL_ID_LENGTH &&
            /^[A-Za-z0-9_-]+$/.test(schoolId));
        const nameOk = name.length >= 1 && name.length <= NAME_MAX;
        const descOk = description.length >= 1 && description.length <= DESCRIPTION_MAX;
        const latOk =
          rawLat.length > 0 && Number.isFinite(lat) && lat >= -90 && lat <= 90;
        const lngOk =
          rawLng.length > 0 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
        // Bootstrap default map center is rejected even when coords parse.
        const notDefaultCenter = !(
          Math.abs(lat - 41.8268) < 1e-9 && Math.abs(lng - -71.401) < 1e-9
        );
        const expected =
          schoolOk && nameOk && descOk && latOk && lngOk && notDefaultCenter;

        const result = validatePostBody(fields);
        expect(result.ok).toBe(expected);

        if (!result.ok) {
          if (!schoolOk) {
            expect(result.message).toContain('schoolId');
          } else if (!nameOk) {
            expect(result.message.toLowerCase()).toContain('name');
          } else if (!descOk) {
            expect(result.message.toLowerCase()).toContain('description');
          } else if (!latOk) {
            expect(result.message).toContain('latitude');
          } else if (!lngOk) {
            expect(result.message).toContain('longitude');
          }
        }
      }),
      { numRuns: 100 }
    );
  });
});

// --- Property 4 (3.8): server-verified ownership ----------------------------

describe('buildInsertRecord', () => {
  // Feature: global-spots, Property 4: created_by_user_id is always the
  // verified user, never the client value
  // Validates: Requirements 6.5, 6.6
  it('always sets created_by_user_id to the verified id', () => {
    fc.assert(
      fc.property(
        fc.record({
          schoolId: fc.string({ minLength: 1 }),
          name: fc.string({ minLength: 1, maxLength: NAME_MAX }),
          description: fc.string({ minLength: 1, maxLength: DESCRIPTION_MAX }),
          latitude: fc.double({ min: -90, max: 90, noNaN: true }),
          longitude: fc.double({ min: -180, max: 180, noNaN: true }),
          city: fc.constant(null),
          state: fc.constant(null),
          country: fc.constant(null),
          isoCountryCode: fc.constant(null),
        }),
        fc.string({ minLength: 1 }),
        fc.string({ minLength: 1 }),
        fc.array(fc.string()),
        (
          body: ValidatedPostBody,
          verifiedUserId: string,
          clientUserId: string,
          imageUrls: string[]
        ) => {
          // Simulate a body that also carries a client-supplied user id field.
          const bodyWithClientId = {
            ...body,
            created_by_user_id: clientUserId,
            userId: clientUserId,
          } as ValidatedPostBody;

          const record = buildInsertRecord(bodyWithClientId, verifiedUserId, imageUrls);
          expect(record.created_by_user_id).toBe(verifiedUserId);
          expect(record.status).toBe(PENDING_SPOT_STATUS);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// --- Property 5 (3.10): image file validation -------------------------------

describe('validateImageFile', () => {
  // Feature: global-spots, Property 5: image file validation
  // Validates: Requirements 7.2
  it('accepts iff size <= 10 MB and content type is allowed', () => {
    const typeArb = fc.oneof(
      fc.constantFrom(...ALLOWED_IMAGE_TYPES),
      fc.string()
    );

    fc.assert(
      fc.property(
        typeArb,
        fc.integer({ min: 0, max: MAX_IMAGE_BYTES * 2 }),
        (type: string, size: number) => {
          const expected =
            size <= MAX_IMAGE_BYTES &&
            (ALLOWED_IMAGE_TYPES as readonly string[]).includes(type);
          expect(validateImageFile({ type, size }).ok).toBe(expected);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// --- Property 6 (5.2): upload URL ordering ----------------------------------

describe('uploadImages', () => {
  // Feature: global-spots, Property 6: uploaded image URLs preserve selection
  // order
  // Validates: Requirements 7.3
  it('returns one URL per image in the same order', async () => {
    setConfigured();

    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...ALLOWED_IMAGE_TYPES), {
          minLength: 1,
          maxLength: MAX_IMAGES,
        }),
        async (types: string[]) => {
          const requestedKeys: string[] = [];
          const fetchMock: FetchMock = jest.fn(async (input) => {
            const requestUrl = input.toString();
            const key = requestUrl.split('/object/spot-images/')[1];
            requestedKeys.push(key);
            return new Response('', { status: 200 });
          });
          global.fetch = fetchMock as unknown as typeof fetch;

          const files = types.map((type) => makeImageFile(type, 1024));
          const config = { url: 'https://project.supabase.co', apiKey: 'secret' };
          const urls = await uploadImages(config, 'school1', files);

          expect(urls).toHaveLength(files.length);
          // Each returned public URL must reference the object key uploaded at
          // the same position, proving order is preserved.
          urls.forEach((url, index) => {
            const publicKey = url.split('/public/spot-images/')[1];
            expect(publicKey).toBe(requestedKeys[index]);
          });
        }
      ),
      { numRuns: 100 }
    );
  });

  it('throws when an upload fails so no record is inserted', async () => {
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) => new Response('boom', { status: 500 }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const config = { url: 'https://project.supabase.co', apiKey: 'secret' };
    await expect(
      uploadImages(config, 'school1', [makeImageFile('image/png', 1024)])
    ).rejects.toThrow();
  });
});

describe('sanitizeUploadedImages', () => {
  it('returns sanitized bytes and rejects corrupt files', async () => {
    const original = jpegWithPrivateMetadata();
    const originalCopy = new Uint8Array(original.byteLength);
    originalCopy.set(original);
    const result = await sanitizeUploadedImages([
      {
        type: 'image/jpeg',
        size: originalCopy.byteLength,
        arrayBuffer: async () => originalCopy.buffer,
      },
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const sanitized = new Uint8Array(await result.value[0].arrayBuffer());
    expect(containsAscii(sanitized, CAMERA_MAKE)).toBe(false);
    expect(containsAscii(sanitized, CAPTURE_TIME)).toBe(false);
    expect(containsAscii(original, CAMERA_MAKE)).toBe(true);

    await expect(
      sanitizeUploadedImages([makeImageFile('image/jpeg', 4)])
    ).resolves.toEqual({ ok: false, message: IMAGE_SANITIZE_ERROR });
  });
});

// --- GET edge cases (4.2) ---------------------------------------------------

describe('GET /api/spots', () => {
  it('returns the capped global list when no viewport bounds are provided', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) => jsonResponse([]));
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(new Request('https://app.test/api/spots'));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('limit')).toBe(String(LEGACY_MAP_SPOTS_LIMIT));
    expect(spotsUrl.searchParams.get('and')).toBeNull();
    expect(spotsUrl.searchParams.get('status')).toBe(VISIBLE_SPOT_STATUS_FILTER);
    expect(spotsUrl.searchParams.get('school_id')).toBeNull();
  });

  it('does not return the global list when the viewport is missing or globe-sized', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const missingCorner = await GET(
      new Request('https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98')
    );
    expect(missingCorner.status).toBe(200);
    await expect(missingCorner.json()).resolves.toEqual({ spots: [] });

    const globe = await GET(
      new Request(
        'https://app.test/api/spots?minLat=-85&maxLat=85&minLng=-180&maxLng=180'
      )
    );
    expect(globe.status).toBe(200);
    await expect(globe.json()).resolves.toEqual({ spots: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still queries when padding pushes a camera just over the search max', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(
        'https://app.test/api/spots?minLat=40&maxLat=44.16&minLng=-72&maxLng=-65.76'
      )
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });
    expect(fetchMock).toHaveBeenCalled();
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('and')).toContain('latitude.gte.');
  });

  it('returns 200 with an empty collection when no rows match the viewport', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) => jsonResponse([]));
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(
        'https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98&maxLng=-97'
      )
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('status')).toBe(VISIBLE_SPOT_STATUS_FILTER);
    expect(spotsUrl.searchParams.get('school_id')).toBeNull();
    expect(spotsUrl.searchParams.get('limit')).toBe(String(MAP_SPOTS_LIMIT));
    expect(spotsUrl.searchParams.get('and')).toContain('latitude.gte.30');
  });

  it('returns the densest user-generated spot cluster for hotspot=1', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([
        { latitude: 41.826, longitude: -71.402 },
        { latitude: 41.827, longitude: -71.401 },
        { latitude: 41.825, longitude: -71.403 },
        { latitude: 34.05, longitude: -118.25 },
      ])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?hotspot=1')
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      latitude: number;
      longitude: number;
      count: number;
    };
    expect(body.count).toBe(3);
    expect(body.latitude).toBeCloseTo(41.826, 3);
    expect(body.longitude).toBeCloseTo(-71.402, 3);
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('kind')).toBe('eq.street');
    expect(spotsUrl.searchParams.get('select')).toBe('latitude,longitude');
  });

  it('returns lean map pins for a viewport when fields=map', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([
        {
          id: 'spot1',
          school_id: 'school1',
          name: 'Rail',
          latitude: 10,
          longitude: 20,
          city: 'Austin',
          state: 'TX',
          kind: 'street',
          source: null,
          schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
        },
      ])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(
        'https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98&maxLng=-97&fields=map'
      )
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      spots: [
        {
          id: 'spot1',
          name: 'Rail',
          description: '',
          latitude: 10,
          longitude: 20,
          imageUris: [],
          city: 'Austin',
          state: 'TX',
          kind: 'street',
          source: null,
          schoolId: 'school1',
          schoolName: 'UT Austin',
          creatorUserId: null,
          creatorUsername: null,
          creatorAvatarUrl: null,
          createdAt: '',
          updatedAt: '',
        },
      ],
    });
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('select')).toBe(MAP_PIN_SELECT_COLUMNS);
    expect(spotsUrl.searchParams.get('limit')).toBe(String(MAP_PIN_PAGE_SIZE));
    expect(spotsUrl.searchParams.get('offset')).toBe('0');
  });

  it('returns every lean map pin when fields=map has no viewport', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?fields=map')
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('select')).toBe(MAP_PIN_SELECT_COLUMNS);
    expect(spotsUrl.searchParams.get('limit')).toBe(String(MAP_PIN_PAGE_SIZE));
    expect(spotsUrl.searchParams.get('and')).toBeNull();
  });

  it('pages lean map pins past the PostgREST max-rows cap', async () => {
    setConfigured();
    const firstPage = Array.from({ length: MAP_PIN_PAGE_SIZE }, (_, index) => ({
      id: `spot-${index}`,
      school_id: 'school1',
      name: `Spot ${index}`,
      latitude: 10,
      longitude: 20,
      city: 'Austin',
      state: 'TX',
      kind: 'street',
      source: null,
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
    }));
    const fetchMock: FetchMock = jest.fn(async (input: string | URL | Request) => {
      const offset = new URL(String(input)).searchParams.get('offset');
      if (offset === '0') {
        return new Response(JSON.stringify(firstPage), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Range': `0-${MAP_PIN_PAGE_SIZE - 1}/${MAP_PIN_PAGE_SIZE + 1}`,
          },
        });
      }
      return jsonResponse([
        {
          id: 'spot-last',
          school_id: 'school1',
          name: 'Last rail',
          latitude: 11,
          longitude: 21,
          city: 'Austin',
          state: 'TX',
          kind: 'street',
          source: null,
          schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
        },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?fields=map')
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spots: Array<{ id: string }> };
    expect(body.spots).toHaveLength(MAP_PIN_PAGE_SIZE + 1);
    expect(body.spots.at(-1)?.id).toBe('spot-last');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns one full spot for GET /api/spots?id=', async () => {
    setConfigured();
    const row: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: ['https://img/1.jpg'],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      likes_count: 4,
      comments_count: 12,
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    global.fetch = jest.fn(async () => jsonResponse([row])) as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?id=spot1')
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spot?: { id?: string; description?: string } };
    expect(body.spot?.id).toBe('spot1');
    expect(body.spot?.description).toBe('A rail');
  });

  const VIEWPORT_SPOTS_URL =
    'https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98&maxLng=-97';

  it('filters blocked creators when a bearer token is present', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'viewer-1' });
      }
      if (url.includes('/rest/v1/user_blocks')) {
        return jsonResponse([{ blocked_id: 'blocked-user' }]);
      }
      if (url.includes('/rest/v1/spots')) {
        return jsonResponse([]);
      }
      if (url.includes('/rest/v1/spot_likes')) {
        return jsonResponse([]);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(VIEWPORT_SPOTS_URL, {
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(200);
    const spotsCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes('/rest/v1/spots')
    );
    expect(spotsCall).toBeDefined();
    const spotsUrl = new URL(String(spotsCall?.[0]));
    expect(spotsUrl.searchParams.get('or')).toBe(
      '(created_by_user_id.is.null,created_by_user_id.not.in.(blocked-user))'
    );
  });

  it('returns 200 with mapped spots when rows match', async () => {
    setConfigured();
    const row: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: ['https://img/1.jpg'],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      likes_count: 4,
      comments_count: 12,
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    global.fetch = jest.fn(async () => jsonResponse([row])) as unknown as typeof fetch;

    const response = await GET(new Request(VIEWPORT_SPOTS_URL));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      spots: [
        {
          id: 'spot1',
          name: 'Rail',
          description: 'A rail',
          latitude: 10,
          longitude: 20,
          imageUris: ['https://img/1.jpg'],
          city: 'Austin',
          state: 'TX',
          kind: 'street',
          source: null,
          schoolId: 'school1',
          creatorUsername: 'skater_jane',
          creatorAvatarUrl: null,
          creatorRank: 'hobbyist',
          creatorUserId: null,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
          likeCount: 4,
          commentCount: 12,
          likedByUser: false,
          schoolName: 'UT Austin',
        },
      ],
    });
  });

  it('returns viewport spots without requiring a schoolId', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(new Request(VIEWPORT_SPOTS_URL));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('school_id')).toBeNull();
  });

  it('ignores a leftover schoolId query param when a viewport is present', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(`${VIEWPORT_SPOTS_URL}&schoolId=school1`)
    );
    expect(response.status).toBe(200);
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('school_id')).toBeNull();
    expect(spotsUrl.searchParams.get('limit')).toBe(String(MAP_SPOTS_LIMIT));
  });

  it('returns recent spots without a schoolId', async () => {
    setConfigured();
    const row: DatabaseSpot = {
      id: 'spot-recent',
      school_id: 'school1',
      name: 'Ledge',
      description: 'A ledge',
      latitude: 10,
      longitude: 20,
      image_urls: ['https://img/2.jpg'],
      created_at: '2024-06-01T00:00:00.000Z',
      updated_at: '2024-06-01T00:00:00.000Z',
      likes_count: 1,
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([row])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?recent=1')
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spots: Array<{ id: string }> };
    expect(body.spots).toEqual([
      expect.objectContaining({
        id: 'spot-recent',
        name: 'Ledge',
        schoolId: 'school1',
        schoolName: 'UT Austin',
      }),
    ]);
    expect(fetchMock).toHaveBeenCalled();
    const recentUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(recentUrl.searchParams.get('order')).toBe('created_at.desc,id.desc');
    expect(recentUrl.searchParams.get('limit')).toBe(String(HOME_SPOTS_PAGE_SIZE));
    expect(recentUrl.searchParams.get('status')).toBe(VISIBLE_SPOT_STATUS_FILTER);
    expect(recentUrl.searchParams.get('or')).toBe(
      '(kind.eq.street,and(kind.eq.skatepark,image_urls.neq.{},description.neq.))'
    );
    expect(recentUrl.searchParams.get('offset')).toBeNull();
  });

  it('drops bare skateparks from the recent feed', async () => {
    setConfigured();
    const barePark: DatabaseSpot = {
      id: 'park-bare',
      school_id: 'school1',
      name: 'Empty Park',
      description: 'Skatepark listed on OpenStreetMap.',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      kind: 'skatepark',
      source: 'osm',
      created_at: '2024-06-02T00:00:00.000Z',
      updated_at: '2024-06-02T00:00:00.000Z',
      likes_count: 0,
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: null,
    };
    const filledPark: DatabaseSpot = {
      ...barePark,
      id: 'park-filled',
      name: 'Filled Park',
      description: 'Smooth bowls near campus.',
      image_urls: ['https://cdn.test/park.jpg'],
    };
    const street: DatabaseSpot = {
      ...barePark,
      id: 'spot-street',
      name: 'Ledge',
      description: 'A ledge',
      image_urls: ['https://cdn.test/ledge.jpg'],
      kind: 'street',
      source: null,
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([barePark, filledPark, street])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?recent=1')
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spots: Array<{ id: string }> };
    expect(body.spots.map((spot) => spot.id).sort()).toEqual([
      'park-filled',
      'spot-street',
    ]);
  });

  it('builds the recent-feed skatepark eligibility filter', () => {
    const query = new URL('https://example.test/rest/v1/spots');
    applyRecentFeedSpotFilter(query);
    expect(query.searchParams.get('or')).toBe(
      '(kind.eq.street,and(kind.eq.skatepark,image_urls.neq.{},description.neq.))'
    );
  });

  it('ranks recent spots by recency and engagement then pages them', async () => {
    setConfigured();
    const now = Date.now();
    const quiet: DatabaseSpot = {
      id: 'spot-quiet',
      school_id: 'school1',
      name: 'Quiet',
      description: 'New but unused',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: new Date(now).toISOString(),
      updated_at: new Date(now).toISOString(),
      likes_count: 0,
      comments_count: 0,
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const hot: DatabaseSpot = {
      ...quiet,
      id: 'spot-hot',
      name: 'Hot',
      created_at: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      likes_count: 40,
      comments_count: 10,
    };
    const filler: DatabaseSpot[] = Array.from({ length: 6 }, (_, index) => ({
      ...quiet,
      id: `spot-fill-${index}`,
      name: `Fill ${index}`,
      created_at: new Date(now - (index + 8) * 60 * 60 * 1000).toISOString(),
    }));
    const allRows = [quiet, hot, ...filler];
    const fetchMock: FetchMock = jest.fn(async (input: string | URL | Request) => {
      const requestUrl = new URL(String(input));
      const offset = Number(requestUrl.searchParams.get('offset') ?? '0');
      const limit = Number(
        requestUrl.searchParams.get('limit') ?? HOME_SPOTS_PAGE_SIZE
      );
      return jsonResponse(allRows.slice(offset, offset + limit));
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const firstPage = await GET(
      new Request('https://app.test/api/spots?recent=1')
    );
    const firstBody = (await firstPage.json()) as { spots: Array<{ id: string }> };
    expect(firstBody.spots[0]?.id).toBe('spot-hot');
    expect(firstBody.spots).toHaveLength(HOME_SPOTS_PAGE_SIZE);

    const secondPage = await GET(
      new Request(
        `https://app.test/api/spots?recent=1&offset=${HOME_SPOTS_PAGE_SIZE}`
      )
    );
    const secondBody = (await secondPage.json()) as {
      spots: Array<{ id: string }>;
    };
    expect(secondBody.spots).toHaveLength(2);
    expect(secondBody.spots.map((spot) => spot.id)).not.toContain('spot-hot');

    const firstUrl = new URL(String(fetchMock.mock.calls[0][0]));
    const secondUrl = new URL(String(fetchMock.mock.calls[1][0]));
    expect(firstUrl.searchParams.get('offset')).toBeNull();
    expect(firstUrl.searchParams.get('limit')).toBe(String(HOME_SPOTS_PAGE_SIZE));
    expect(secondUrl.searchParams.get('offset')).toBe(String(HOME_SPOTS_PAGE_SIZE));
    expect(secondUrl.searchParams.get('limit')).toBe(String(HOME_SPOTS_PAGE_SIZE));
  });

  it('filters recent spots by school type and includes offset', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(
        `https://app.test/api/spots?recent=1&type=k12_public&offset=${HOME_SPOTS_PAGE_SIZE}`
      )
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });

    const recentUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(recentUrl.searchParams.get('schools.type')).toBe('in.(k12_public)');
    expect(recentUrl.searchParams.get('offset')).toBe(String(HOME_SPOTS_PAGE_SIZE));
    expect(recentUrl.searchParams.get('limit')).toBe(String(HOME_SPOTS_PAGE_SIZE));
    expect(recentUrl.searchParams.get('order')).toBe('created_at.desc,id.desc');
  });

  it('omits an invalid recent-spots type from the request URL', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?recent=1&type=not_a_school_type')
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ spots: [] });

    const recentUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(recentUrl.searchParams.get('schools.type')).toBeNull();
  });

  it('ignores an invalid leftover schoolId query param when a viewport is present', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input: string | URL | Request) =>
      jsonResponse([])
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(
        'https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98&maxLng=-97&schoolId=bad%20id'
      )
    );
    expect(response.status).toBe(200);
    const spotsUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(spotsUrl.searchParams.get('school_id')).toBeNull();
  });

  it('returns 500 when Supabase is not configured', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;

    const response = await GET(
      new Request(
        'https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98&maxLng=-97'
      )
    );
    expect(response.status).toBe(500);
  });

  it('returns 500 when the upstream fetch fails', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      new Response('upstream error', { status: 500 })
    ) as unknown as typeof fetch;

    const response = await GET(
      new Request(
        'https://app.test/api/spots?minLat=30&maxLat=31&minLng=-98&maxLng=-97'
      )
    );
    expect(response.status).toBe(500);
  });
});

// --- POST error paths (5.5) -------------------------------------------------

describe('POST /api/spots', () => {
  function makePostRequest(
    body: BodyInit | null,
    headers: Record<string, string> = {}
  ): Request {
    return new Request('https://app.test/api/spots', {
      method: 'POST',
      headers,
      body,
    });
  }

  function validForm(): FormData {
    const form = new FormData();
    form.append('schoolId', 'school1');
    form.append('name', 'Rail');
    form.append('description', 'A nice rail');
    form.append('latitude', '10');
    form.append('longitude', '20');
    return form;
  }

  it('returns 401 when the Authorization header is absent', async () => {
    setConfigured();
    const response = await POST(makePostRequest(validForm()));
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: string };
    expect(body.error.toLowerCase()).toContain('log in');
  });

  it('returns 401 when the token is invalid', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ msg: 'invalid token' }), { status: 401 })
    ) as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(validForm(), { Authorization: 'Bearer bad-token' })
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: string };
    expect(body.error.toLowerCase()).toContain('log in');
  });

  it('returns 401 when the token is expired', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ msg: 'token is expired' }), { status: 401 })
    ) as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(validForm(), { Authorization: 'Bearer expired-token' })
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: string };
    expect(body.error.toLowerCase()).toContain('expired');
  });

  it('returns 400 when the body is malformed', async () => {
    setConfigured();
    // Valid auth, then a non-multipart body that formData() cannot parse.
    global.fetch = jest.fn(async () =>
      jsonResponse({ id: 'user-1' })
    ) as unknown as typeof fetch;

    const response = await POST(
      makePostRequest('not-a-form', {
        Authorization: 'Bearer good-token',
        'Content-Type': 'application/json',
      })
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when required fields are invalid', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      jsonResponse({ id: 'user-1' })
    ) as unknown as typeof fetch;

    const form = new FormData();
    form.append('schoolId', 'school1');
    form.append('name', '');
    form.append('description', 'A rail');
    form.append('latitude', '10');
    form.append('longitude', '20');

    const response = await POST(
      makePostRequest(form, { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when more than MAX_IMAGES files are sent', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      jsonResponse({ id: 'user-1' })
    ) as unknown as typeof fetch;

    const form = validForm();
    for (let index = 0; index < MAX_IMAGES + 1; index += 1) {
      form.append(
        'image',
        new File([Uint8Array.from([1, 2, 3, 4])], `spot-${index}.jpg`, {
          type: 'image/jpeg',
        })
      );
    }

    const response = await POST(
      makePostRequest(form, { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe(`A spot can have at most ${MAX_IMAGES} images.`);
  });

  it('returns 500 with no partial spot when the insert fails', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('/rpc/nearest_school')) {
        return jsonResponse([
          {
            id: 'school1',
            name: 'RISD',
            city: 'Providence',
            state: 'RI',
            country: 'US',
            latitude: 41.826,
            longitude: -71.408,
            numspots: 8,
            type: 'higher_ed',
          },
        ]);
      }
      if (requestUrl.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      // insert fails
      return new Response('insert error', { status: 500 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(providenceForm(), { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.spot).toBeUndefined();
  });

  it('returns 201 with the created spot on success', async () => {
    setConfigured();
    const createdRow: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A nice rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      return jsonResponse([createdRow], 201);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(validForm(), { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as { spot: { id: string } };
    expect(body.spot.id).toBe('spot1');
    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('api.openai.com')
      )
    ).toBe(true);

    const insertCall = fetchMock.mock.calls.find(
      (call) =>
        call[0].toString().includes('/rest/v1/spots') &&
        call[1]?.method === 'POST'
    );
    expect(insertCall).toBeDefined();
    const inserted = JSON.parse(String(insertCall?.[1]?.body)) as {
      status: string;
    };
    expect(inserted.status).toBe(PENDING_SPOT_STATUS);

    const statusPatch = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes(`status=eq.${PENDING_SPOT_STATUS}`)
    );
    expect(statusPatch?.[1]?.method).toBe('PATCH');
    expect(JSON.parse(String(statusPatch?.[1]?.body))).toEqual({
      status: 'active',
    });
  });

  function providenceForm(schoolId = 'school1'): FormData {
    const form = new FormData();
    form.append('schoolId', schoolId);
    form.append('name', 'Rail');
    form.append('description', 'A nice rail');
    form.append('latitude', '41.82');
    form.append('longitude', '-71.41');
    return form;
  }

  it('saves the geographically closest school, not the selected schoolId', async () => {
    setConfigured();
    const createdRow: DatabaseSpot = {
      id: 'spot1',
      school_id: 'closest-school',
      name: 'Rail',
      description: 'A nice rail',
      latitude: 41.82,
      longitude: -71.41,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'RISD', city: 'Providence', state: 'RI' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('/rpc/nearest_school')) {
        return jsonResponse([
          {
            id: 'closest-school',
            name: 'RISD',
            city: 'Providence',
            state: 'RI',
            country: 'US',
            latitude: 41.826,
            longitude: -71.408,
            numspots: 8,
            type: 'higher_ed',
          },
        ]);
      }
      if (requestUrl.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      return jsonResponse([createdRow], 201);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(providenceForm('brown'), {
        Authorization: 'Bearer good-token',
      })
    );
    expect(response.status).toBe(201);

    const insertCall = fetchMock.mock.calls.find(
      (call) =>
        call[0].toString().includes('/rest/v1/spots') &&
        call[1]?.method === 'POST'
    );
    const inserted = JSON.parse(String(insertCall?.[1]?.body)) as {
      school_id: string;
    };
    expect(inserted.school_id).toBe('closest-school');
  });

  it('overrides the selected schoolId when nearest_school RPC is unavailable', async () => {
    setConfigured();
    const createdRow: DatabaseSpot = {
      id: 'spot1',
      school_id: 'closest-school',
      name: 'Rail',
      description: 'A nice rail',
      latitude: 41.82,
      longitude: -71.41,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'RISD', city: 'Providence', state: 'RI' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('/rpc/nearest_school')) {
        return new Response('missing', { status: 404 });
      }
      if (requestUrl.includes('/rest/v1/schools')) {
        return jsonResponse([
          {
            id: 'closest-school',
            name: 'RISD',
            city: 'Providence',
            state: 'RI',
            country: 'US',
            latitude: 41.826,
            longitude: -71.408,
            numspots: 8,
            type: 'higher_ed',
          },
        ]);
      }
      if (requestUrl.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      return jsonResponse([createdRow], 201);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(providenceForm('brown'), {
        Authorization: 'Bearer good-token',
      })
    );
    expect(response.status).toBe(201);

    const insertCall = fetchMock.mock.calls.find(
      (call) =>
        call[0].toString().includes('/rest/v1/spots') &&
        call[1]?.method === 'POST'
    );
    const inserted = JSON.parse(String(insertCall?.[1]?.body)) as {
      school_id: string;
    };
    expect(inserted.school_id).toBe('closest-school');
    expect(inserted.school_id).not.toBe('brown');
  });

  it('saves a place-labeled spot when no campus is within 50 km', async () => {
    setConfigured();
    const createdRow: DatabaseSpot = {
      id: 'spot-place-1',
      school_id: null,
      name: 'Rail',
      description: 'A nice rail',
      latitude: 34.05,
      longitude: -118.25,
      city: 'Los Angeles',
      state: 'CA',
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: null,
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('/rpc/nearest_school')) {
        return jsonResponse([]);
      }
      if (requestUrl.includes('/rest/v1/schools')) {
        return jsonResponse([
          {
            id: 'brown',
            name: 'Brown University',
            city: 'Providence',
            state: 'RI',
            country: 'US',
            latitude: 41.8268,
            longitude: -71.4025,
            numspots: 12,
            type: 'higher_ed',
          },
        ]);
      }
      if (requestUrl.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      return jsonResponse([createdRow], 201);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const form = new FormData();
    form.append('schoolId', 'brown');
    form.append('name', 'Rail');
    form.append('description', 'A nice rail');
    form.append('latitude', '34.05');
    form.append('longitude', '-118.25');
    form.append('city', 'Los Angeles');
    form.append('state', 'CA');
    form.append('country', 'United States');

    const response = await POST(
      makePostRequest(form, { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(201);

    const insertCall = fetchMock.mock.calls.find(
      (call) =>
        call[0].toString().includes('/rest/v1/spots') &&
        call[1]?.method === 'POST'
    );
    const inserted = JSON.parse(String(insertCall?.[1]?.body)) as {
      school_id: string | null;
      city: string;
      state: string;
      country: string;
    };
    expect(inserted.school_id).toBeNull();
    expect(inserted.city).toBe('Los Angeles');
    expect(inserted.state).toBe('CA');
    expect(inserted.country).toBe('US');
  });

  it('returns 422 with a gentle reason when moderation rejects the spot', async () => {
    setConfigured();
    const createdRow: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A nice rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('api.openai.com')) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  approved: false,
                  flag: 'IRRELEVANT',
                  reason: 'That photo is a meme.',
                }),
              },
            },
          ],
        });
      }
      return jsonResponse([createdRow], 201);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await POST(
      makePostRequest(validForm(), { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(422);
    const body = (await response.json()) as {
      approved: boolean;
      reason: string;
      spot?: unknown;
    };
    expect(body.approved).toBe(false);
    expect(body.spot).toBeUndefined();
    expect(body.reason).toBe(
      'That photo’s a little hard to read as a skate spot — a clearer shot of the obstacle would help.'
    );
    const statusPatch = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes(`status=eq.${PENDING_SPOT_STATUS}`)
    );
    expect(JSON.parse(String(statusPatch?.[1]?.body))).toEqual({
      status: 'removed',
    });
  });

  it('returns 400 and does not upload when an image cannot be sanitized', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (_input) =>
      jsonResponse({ id: 'user-1' })
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const form = validForm();
    form.append(
      'image',
      jpegFile(Uint8Array.from([1, 2, 3, 4]))
    );

    const response = await POST(
      makePostRequest(form, { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe(IMAGE_SANITIZE_ERROR);
    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('/storage/v1/object/spot-images/')
      )
    ).toBe(false);
  });

  it('uploads and moderates sanitized bytes instead of the original JPEG', async () => {
    setConfigured();
    const original = jpegWithPrivateMetadata();
    const createdRow: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A nice rail',
      latitude: 10,
      longitude: 20,
      image_urls: [
        'https://project.supabase.co/storage/v1/object/public/spot-images/school1/new.jpg',
      ],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const requestUrl = input.toString();
      if (requestUrl.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (requestUrl.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      if (requestUrl.includes('/storage/v1/object/spot-images/')) {
        return new Response('', { status: 200 });
      }
      return jsonResponse([createdRow], 201);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const form = validForm();
    form.append('image', jpegFile(original));
    const response = await POST(
      makePostRequest(form, { Authorization: 'Bearer good-token' })
    );
    expect(response.status).toBe(201);
    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('api.openai.com')
      )
    ).toBe(true);

    const storageCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/spot-images/')
    );
    expect(storageCall).toBeDefined();
    const uploaded = requestBodyBytes(storageCall?.[1]?.body ?? null);
    expect(containsAscii(uploaded, CAMERA_MAKE)).toBe(false);
    expect(containsAscii(uploaded, CAPTURE_TIME)).toBe(false);
    expect(containsAscii(original, CAMERA_MAKE)).toBe(true);

    const openaiCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('api.openai.com')
    );
    const openaiBody = JSON.parse(String(openaiCall?.[1]?.body)) as {
      messages: { content: { type: string; image_url?: { url: string } }[] }[];
    };
    const imageUrl = openaiBody.messages[1].content.find(
      (part) => part.type === 'image_url'
    )?.image_url?.url;
    expect(imageUrl).toEqual(
      expect.stringMatching(/\/storage\/v1\/object\/public\/spot-images\/school1\/.+\.jpg$/)
    );
    expect(imageUrl?.startsWith('data:')).toBe(false);
  });

  it('never includes the service-role key in any response body', async () => {
    setConfigured();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY as string;

    const scenarios: Array<() => Promise<Response>> = [
      // Missing auth
      () => POST(makePostRequest(validForm())),
      // Invalid token
      () => {
        global.fetch = jest.fn(async () =>
          new Response('invalid', { status: 401 })
        ) as unknown as typeof fetch;
        return POST(
          makePostRequest(validForm(), { Authorization: 'Bearer bad' })
        );
      },
      // Insert failure
      () => {
        global.fetch = jest.fn(async (input) => {
          const url = input.toString();
          if (url.includes('/auth/v1/user')) {
            return jsonResponse({ id: 'user-1' });
          }
          return url.includes('api.openai.com')
            ? openAIApprovalResponse()
            : new Response('insert error', { status: 500 });
        }) as unknown as typeof fetch;
        return POST(
          makePostRequest(validForm(), { Authorization: 'Bearer good' })
        );
      },
      // Success
      () => {
        global.fetch = jest.fn(async (input) => {
          const url = input.toString();
          if (url.includes('/auth/v1/user')) {
            return jsonResponse({ id: 'user-1' });
          }
          if (url.includes('api.openai.com')) {
            return openAIApprovalResponse();
          }
          return jsonResponse(
            [
              {
                id: 'spot1',
                school_id: 'school1',
                name: 'Rail',
                description: 'A nice rail',
                latitude: 10,
                longitude: 20,
                image_urls: [],
                schools: { city: 'Austin', state: 'TX' },
              },
            ],
            201
          );
        }) as unknown as typeof fetch;
        return POST(
          makePostRequest(validForm(), { Authorization: 'Bearer good' })
        );
      },
    ];

    for (const scenario of scenarios) {
      const response = await scenario();
      const text = await response.text();
      expect(text).not.toContain(serviceKey);
    }
  });
});

// --- validateSpotId ---------------------------------------------------------

describe('validateSpotId', () => {
  it('accepts iff it matches the pattern and length is 1-64', () => {
    fc.assert(
      fc.property(fc.string(), (value: string) => {
        const expected =
          value.length >= 1 &&
          value.length <= MAX_SCHOOL_ID_LENGTH &&
          /^[A-Za-z0-9_-]+$/.test(value);
        expect(validateSpotId(value).ok).toBe(expected);
      }),
      { numRuns: 100 }
    );
  });

  it('rejects null (missing) ids', () => {
    expect(validateSpotId(null).ok).toBe(false);
  });

  it('rejects ids longer than 64 characters', () => {
    expect(validateSpotId('a'.repeat(65)).ok).toBe(false);
  });

  it('accepts a UUID spot id', () => {
    const id = '3f1fe457-ffd2-9cd1-ef3d-231096210000';
    expect(validateSpotId(id)).toEqual({ ok: true, value: id });
  });
});

// --- validatePatchBody ------------------------------------------------------

describe('validatePatchBody', () => {
  it('succeeds iff name, description, and coordinates are all valid; names the offending field otherwise', () => {
    const fieldsArb = fc.record({
      name: fc.string(),
      description: fc.string(),
      latitude: fc.oneof(fc.double({ noNaN: true }).map(String), fc.string()),
      longitude: fc.oneof(fc.double({ noNaN: true }).map(String), fc.string()),
    });

    fc.assert(
      fc.property(fieldsArb, (fields: Record<string, string>) => {
        const name = fields.name.trim();
        const description = fields.description.trim();
        const rawLat = fields.latitude.trim();
        const rawLng = fields.longitude.trim();
        const lat = Number(rawLat);
        const lng = Number(rawLng);

        const nameOk = name.length >= 1 && name.length <= NAME_MAX;
        const descOk =
          description.length >= 1 && description.length <= DESCRIPTION_MAX;
        const latOk =
          rawLat.length > 0 && Number.isFinite(lat) && lat >= -90 && lat <= 90;
        const lngOk =
          rawLng.length > 0 && Number.isFinite(lng) && lng >= -180 && lng <= 180;
        const expected = nameOk && descOk && latOk && lngOk;

        const result = validatePatchBody(fields);
        expect(result.ok).toBe(expected);

        if (!result.ok) {
          if (!nameOk) {
            expect(result.message).toContain('name');
          } else if (!descOk) {
            expect(result.message).toContain('description');
          } else if (!latOk) {
            expect(result.message).toContain('latitude');
          } else {
            expect(result.message).toContain('longitude');
          }
        }
      }),
      { numRuns: 100 }
    );
  });

  it('does not require a schoolId (location + text only)', () => {
    const result = validatePatchBody({
      name: 'Updated rail',
      description: 'Now with wax',
      latitude: '41.8',
      longitude: '-71.4',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Updated rail',
        description: 'Now with wax',
        latitude: 41.8,
        longitude: -71.4,
      },
    });
  });
});

describe('parseImageOrder', () => {
  it('accepts a mixed existing/new list within the 3-photo cap', () => {
    const result = parseImageOrder(
      JSON.stringify([
        { kind: 'existing', url: 'https://img/1.jpg' },
        { kind: 'new', index: 0 },
      ])
    );
    expect(result).toEqual({
      ok: true,
      value: [
        { kind: 'existing', url: 'https://img/1.jpg' },
        { kind: 'new', index: 0 },
      ],
    });
  });

  it('accepts exactly MAX_IMAGES entries and rejects one more', () => {
    const atCap = Array.from({ length: MAX_IMAGES }, (_, index) => ({
      kind: 'existing' as const,
      url: `https://img/${index}.jpg`,
    }));
    const overCap = [
      ...atCap,
      { kind: 'existing' as const, url: 'https://img/extra.jpg' },
    ];

    expect(parseImageOrder(JSON.stringify(atCap)).ok).toBe(true);
    expect(parseImageOrder(JSON.stringify(overCap))).toEqual({
      ok: false,
      message: `A spot can have at most ${MAX_IMAGES} images.`,
    });
  });

  it('rejects an empty list and malformed JSON', () => {
    expect(parseImageOrder('[]').ok).toBe(false);
    expect(parseImageOrder('not-json').ok).toBe(false);
    expect(parseImageOrder(JSON.stringify({ kind: 'new', index: 0 })).ok).toBe(
      false
    );
  });
});

describe('resolveImageOrder', () => {
  it('accepts iff existing URLs belong to the spot and new indexes cover the files', () => {
    const existing = ['https://img/a.jpg', 'https://img/b.jpg'];
    expect(
      resolveImageOrder(
        [
          { kind: 'existing', url: 'https://img/a.jpg' },
          { kind: 'new', index: 0 },
        ],
        existing,
        1
      ).ok
    ).toBe(true);
    expect(
      resolveImageOrder(
        [{ kind: 'existing', url: 'https://img/missing.jpg' }],
        existing,
        0
      ).ok
    ).toBe(false);
    expect(
      resolveImageOrder(
        [{ kind: 'existing', url: 'https://img/a.jpg' }],
        existing,
        1
      ).ok
    ).toBe(false);
  });
});

// --- mapSpot: new fields ----------------------------------------------------

describe('mapSpot new fields', () => {
  it('maps updated_at -> updatedAt and schools.name -> schoolName', () => {
    const row: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-02-02T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const spot = mapSpot(row);
    expect(spot.updatedAt).toBe('2024-02-02T00:00:00.000Z');
    expect(spot.schoolName).toBe('UT Austin');
    expect(spot.kind).toBe('street');
    expect(spot.commentCount).toBe(0);
    expect(spot.creatorAvatarUrl).toBeNull();
    expect(spot.creatorRank).toBe('hobbyist');
  });

  it('maps skatepark kind and source from the database row', () => {
    const row = {
      id: 'park1',
      school_id: 'school1',
      name: 'Burnside',
      description: '',
      latitude: 45.5,
      longitude: -122.6,
      image_urls: [],
      kind: 'skatepark',
      source: 'osm',
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'PSU', city: 'Portland', state: 'OR' },
      creator: null,
    };
    const spot = mapSpot(row);
    expect(spot.kind).toBe('skatepark');
    expect(spot.source).toBe('osm');
    expect(spot.creatorUserId).toBeNull();
  });

  it('defaults schoolName and timestamps to empty string when absent', () => {
    const row = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: null,
      updated_at: null,
      schools: null,
      creator: null,
    } as unknown as DatabaseSpot;
    const spot = mapSpot(row);
    expect(spot.schoolName).toBe('');
    expect(spot.updatedAt).toBe('');
    expect(spot.creatorUsername).toBeNull();
    expect(spot.creatorAvatarUrl).toBeNull();
    expect(spot.creatorRank).toBeUndefined();
    expect(spot.commentCount).toBe(0);
  });

  it('uses town/state as schoolName when the spot has no campus', () => {
    const spot = mapSpot({
      id: 'spot-place',
      school_id: null,
      name: 'Rail',
      description: 'A rail',
      latitude: 34.05,
      longitude: -118.25,
      city: 'Los Angeles',
      state: 'CA',
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: null,
      creator: null,
    });
    expect(spot.schoolId).toBeUndefined();
    expect(spot.city).toBe('Los Angeles');
    expect(spot.state).toBe('CA');
    expect(spot.schoolName).toBe('Los Angeles, CA');
  });

  it('maps moderated SkateU avatars and ignores OAuth photo URLs', () => {
    const skateU =
      'https://project.supabase.co/storage/v1/object/public/avatars/user-1/pic.jpg';
    const withAvatar = mapSpot({
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane', avatar_url: skateU },
    });
    expect(withAvatar.creatorAvatarUrl).toBe(skateU);

    const oauth = mapSpot({
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: {
        username: 'skater_jane',
        avatar_url: 'https://lh3.googleusercontent.com/photo.jpg',
      },
    });
    expect(oauth.creatorAvatarUrl).toBeNull();
  });

  it('maps creator rank from live XP without exposing the number', () => {
    const pro = mapSpot({
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane', xp_total: 5000 },
    });
    expect(pro.creatorRank).toBe('pro');
  });
});

// --- GET /api/spots?mine=1 --------------------------------------------------

describe('GET /api/spots?mine=1', () => {
  it('returns 401 when the Authorization header is absent', async () => {
    setConfigured();
    const response = await GET(
      new Request('https://app.test/api/spots?mine=1')
    );
    expect(response.status).toBe(401);
  });

  it('returns 401 when the token is invalid', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ msg: 'invalid token' }), { status: 401 })
    ) as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?mine=1', {
        headers: { Authorization: 'Bearer bad-token' },
      })
    );
    expect(response.status).toBe(401);
  });

  it('returns 200 with the caller-owned mapped spots when authorized', async () => {
    setConfigured();
    const row: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'My Rail',
      description: 'Mine',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      if (input.toString().includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      return jsonResponse([row]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request('https://app.test/api/spots?mine=1', {
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spots: { id: string }[] };
    expect(body.spots).toHaveLength(1);
    expect(body.spots[0].id).toBe('spot1');

    // The listing must be scoped to the verified user id, never a client value.
    const listingCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('created_by_user_id=eq.')
    );
    expect(listingCall?.[0].toString()).toContain('created_by_user_id=eq.user-1');
    expect(new URL(String(listingCall?.[0])).searchParams.get('status')).toBe(
      VISIBLE_SPOT_STATUS_FILTER
    );
  });
});

describe('GET /api/spots?creatorUserId=', () => {
  const creatorId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it('returns 400 for an invalid creator id', async () => {
    setConfigured();
    const response = await GET(
      new Request(`https://app.test/api/spots?creatorUserId=${'x'.repeat(65)}`)
    );
    expect(response.status).toBe(400);
  });

  it('returns 200 with mapped public spots', async () => {
    setConfigured();
    const row: DatabaseSpot = {
      id: 'spot1',
      school_id: 'school1',
      name: 'Rail',
      description: 'A rail',
      latitude: 10,
      longitude: 20,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-01-01T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
    };
    const fetchMock: FetchMock = jest.fn(async (input) => {
      const url = String(input);
      if (url.includes('/rest/v1/spots')) {
        return jsonResponse([row]);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await GET(
      new Request(`https://app.test/api/spots?creatorUserId=${creatorId}`)
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spots: { id: string }[] };
    expect(body.spots).toHaveLength(1);
    expect(body.spots[0].id).toBe('spot1');
    const listingCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/rest/v1/spots')
    );
    expect(String(listingCall?.[0])).toContain(`created_by_user_id=eq.${creatorId}`);
    expect(new URL(String(listingCall?.[0])).searchParams.get('status')).toBe(
      VISIBLE_SPOT_STATUS_FILTER
    );
    expect(new URL(String(listingCall?.[0])).searchParams.get('limit')).toBe('12');
    expect(listingCall?.[1]).toEqual(
      expect.objectContaining({
        headers: expect.objectContaining({ Prefer: 'count=exact' }),
      })
    );
  });

  it('returns 403 when the viewer is blocked either way', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'viewer-1' });
      }
      if (url.includes('/rest/v1/user_blocks')) {
        return jsonResponse([{ blocked_id: creatorId }]);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    const response = await GET(
      new Request(`https://app.test/api/spots?creatorUserId=${creatorId}`, {
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(403);
  });
});

// --- PATCH /api/spots?id=<id> -----------------------------------------------

describe('PATCH /api/spots', () => {
  function validPatchForm(): FormData {
    const form = new FormData();
    form.append('name', 'Updated rail');
    form.append('description', 'Now with wax');
    form.append('latitude', '41.8');
    form.append('longitude', '-71.4');
    return form;
  }

  function ownedRow(overrides: Partial<DatabaseSpot> = {}): DatabaseSpot {
    return {
      id: 'spot1',
      school_id: 'school1',
      name: 'Updated rail',
      description: 'Now with wax',
      latitude: 41.8,
      longitude: -71.4,
      image_urls: [],
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2024-02-02T00:00:00.000Z',
      schools: { name: 'UT Austin', city: 'Austin', state: 'TX' },
      creator: { username: 'skater_jane' },
      ...overrides,
    };
  }

  it('returns 401 when the Authorization header is absent', async () => {
    setConfigured();
    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(401);
  });

  it('returns 400 when the spot id is missing', async () => {
    setConfigured();
    const response = await PATCH(
      new Request('https://app.test/api/spots', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when the body is invalid (empty name)', async () => {
    setConfigured();
    global.fetch = jest.fn(async () =>
      jsonResponse({ id: 'user-1' })
    ) as unknown as typeof fetch;

    const form = new FormData();
    form.append('name', '');
    form.append('description', 'Now with wax');
    form.append('latitude', '41.8');
    form.append('longitude', '-71.4');

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: form,
      })
    );
    expect(response.status).toBe(400);
  });

  it('returns 404 when the spot does not exist', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) =>
      input.toString().includes('/auth/v1/user')
        ? jsonResponse({ id: 'user-1' })
        : jsonResponse([]) // ownership lookup: no rows
    ) as unknown as typeof fetch;

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(404);
  });

  it('returns 404 when the spot has been removed', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) =>
      input.toString().includes('/auth/v1/user')
        ? jsonResponse({ id: 'user-1' })
        : jsonResponse([
            {
              created_by_user_id: 'user-1',
              school_id: 'school1',
              status: 'removed',
            },
          ])
    ) as unknown as typeof fetch;

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(404);
  });

  it('returns 404 when the spot is still pending moderation', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) =>
      input.toString().includes('/auth/v1/user')
        ? jsonResponse({ id: 'user-1' })
        : jsonResponse([
            {
              created_by_user_id: 'user-1',
              school_id: 'school1',
              status: PENDING_SPOT_STATUS,
            },
          ])
    ) as unknown as typeof fetch;

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(404);
  });

  it('returns 403 when the spot belongs to another user', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) =>
      input.toString().includes('/auth/v1/user')
        ? jsonResponse({ id: 'user-1' })
        : jsonResponse([{ created_by_user_id: 'user-2', school_id: 'school1' }])
    ) as unknown as typeof fetch;

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(403);
  });

  it('stores pending_edit and returns the live spot without waiting on AI', async () => {
    setConfigured();
    const live = ownedRow({
      name: 'Old rail',
      description: 'Before the edit',
      image_urls: [],
    });
    const pending = {
      name: 'Updated rail',
      description: 'Now with wax',
      latitude: 41.8,
      longitude: -71.4,
      image_urls: [] as string[],
    };
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (url.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      if (init?.method === 'PATCH') {
        const payload = JSON.parse(String(init.body)) as {
          pending_edit?: typeof pending;
          name?: string;
        };
        if (payload.pending_edit) {
          return jsonResponse([live]);
        }
        return jsonResponse([ownedRow({ name: payload.name ?? pending.name })]);
      }
      if (url.includes('created_by_user_id')) {
        return jsonResponse([
          { created_by_user_id: 'user-1', school_id: 'school1', image_urls: [] },
        ]);
      }
      return jsonResponse([{ pending_edit: pending, image_urls: [] }]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: validPatchForm(),
      })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spot: { name: string } };
    expect(body.spot.name).toBe('Old rail');
    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('api.openai.com')
      )
    ).toBe(false);

    const storeCall = fetchMock.mock.calls.find(
      (call) => call[1]?.method === 'PATCH'
    );
    expect(JSON.parse(String(storeCall?.[1]?.body))).toEqual({
      pending_edit: pending,
    });

    await flushDeferredSpotModeration();
    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('api.openai.com')
      )
    ).toBe(true);
    const applyCall = fetchMock.mock.calls.find((call) => {
      if (call[1]?.method !== 'PATCH') {
        return false;
      }
      const payload = JSON.parse(String(call[1]?.body)) as { name?: string };
      return payload.name === 'Updated rail';
    });
    expect(applyCall).toBeDefined();
    expect(JSON.parse(String(applyCall?.[1]?.body))).toEqual({
      name: pending.name,
      description: pending.description,
      latitude: pending.latitude,
      longitude: pending.longitude,
      image_urls: [],
      pending_edit: null,
    });
  });

  it('keeps existing photos and appends new ones from imageOrder', async () => {
    setConfigured();
    const existingUrl =
      'https://project.supabase.co/storage/v1/object/public/spot-images/school1/old.jpg';
    const pending = {
      name: 'Updated rail',
      description: 'Now with wax',
      latitude: 41.8,
      longitude: -71.4,
      image_urls: [existingUrl],
    };
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (url.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      if (url.includes('/storage/v1/object/spot-images/')) {
        return new Response('', { status: 200 });
      }
      if (url.includes('/storage/v1/object/remove')) {
        return jsonResponse({});
      }
      if (init?.method === 'PATCH') {
        const payload = JSON.parse(String(init.body)) as {
          pending_edit?: { image_urls: string[] };
        };
        if (payload.pending_edit) {
          pending.image_urls = payload.pending_edit.image_urls;
          return jsonResponse([ownedRow({ image_urls: [existingUrl] })]);
        }
        return jsonResponse([ownedRow({ image_urls: pending.image_urls })]);
      }
      if (url.includes('created_by_user_id')) {
        return jsonResponse([
          {
            created_by_user_id: 'user-1',
            school_id: 'school1',
            image_urls: [existingUrl],
          },
        ]);
      }
      return jsonResponse([
        { pending_edit: pending, image_urls: [existingUrl] },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const form = validPatchForm();
    form.append(
      'imageOrder',
      JSON.stringify([
        { kind: 'existing', url: existingUrl },
        { kind: 'new', index: 0 },
      ])
    );
    form.append('image', jpegFile(jpegWithPrivateMetadata()));

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: form,
      })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { spot: { imageUris: string[] } };
    expect(body.spot.imageUris).toEqual([existingUrl]);

    const storeCall = fetchMock.mock.calls.find(
      (call) => call[1]?.method === 'PATCH'
    );
    const stored = JSON.parse(String(storeCall?.[1]?.body)) as {
      pending_edit: { image_urls: string[] };
    };
    expect(stored.pending_edit.image_urls).toHaveLength(2);
    expect(stored.pending_edit.image_urls[0]).toBe(existingUrl);
    expect(stored.pending_edit.image_urls[1]).toContain(
      '/storage/v1/object/public/spot-images/'
    );

    const storageCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/spot-images/')
    );
    expect(storageCall).toBeDefined();
    const uploaded = requestBodyBytes(storageCall?.[1]?.body ?? null);
    expect(containsAscii(uploaded, CAMERA_MAKE)).toBe(false);
    expect(containsAscii(uploaded, CAPTURE_TIME)).toBe(false);

    const removeCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/remove')
    );
    expect(removeCall).toBeUndefined();
  });

  it('deletes dropped photos only after the pending edit is approved', async () => {
    setConfigured();
    const keepUrl =
      'https://project.supabase.co/storage/v1/object/public/spot-images/school1/keep.jpg';
    const dropUrl =
      'https://project.supabase.co/storage/v1/object/public/spot-images/school1/drop.jpg';
    const pending = {
      name: 'Updated rail',
      description: 'Now with wax',
      latitude: 41.8,
      longitude: -71.4,
      image_urls: [keepUrl],
    };
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (url.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      if (url.includes('/storage/v1/object/remove')) {
        return jsonResponse({});
      }
      if (init?.method === 'PATCH') {
        return jsonResponse([ownedRow({ image_urls: [keepUrl, dropUrl] })]);
      }
      if (url.includes('created_by_user_id')) {
        return jsonResponse([
          {
            created_by_user_id: 'user-1',
            school_id: 'school1',
            image_urls: [keepUrl, dropUrl],
          },
        ]);
      }
      return jsonResponse([
        { pending_edit: pending, image_urls: [keepUrl, dropUrl] },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const form = validPatchForm();
    form.append(
      'imageOrder',
      JSON.stringify([{ kind: 'existing', url: keepUrl }])
    );

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: form,
      })
    );
    expect(response.status).toBe(200);

    const removeDuringRequest = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/remove')
    );
    expect(removeDuringRequest).toBeUndefined();

    await flushDeferredSpotModeration();

    const removeCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/remove')
    );
    expect(removeCall).toBeDefined();
    const removeBody = JSON.parse(String(removeCall?.[1]?.body)) as {
      prefixes: string[];
    };
    expect(removeBody.prefixes).toEqual(['school1/drop.jpg']);
  });

  it('rejects imageOrder that injects a foreign URL', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) => {
      const url = input.toString();
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      return jsonResponse([
        {
          created_by_user_id: 'user-1',
          school_id: 'school1',
          image_urls: [
            'https://project.supabase.co/storage/v1/object/public/spot-images/school1/old.jpg',
          ],
        },
      ]);
    }) as unknown as typeof fetch;

    const form = validPatchForm();
    form.append(
      'imageOrder',
      JSON.stringify([
        {
          kind: 'existing',
          url: 'https://evil.example/not-ours.jpg',
        },
      ])
    );

    const response = await PATCH(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer good-token' },
        body: form,
      })
    );
    expect(response.status).toBe(400);
  });
});

// --- DELETE /api/spots?id=<id> ----------------------------------------------

describe('DELETE /api/spots', () => {
  it('returns 401 when the Authorization header is absent', async () => {
    setConfigured();
    const response = await DELETE(
      new Request('https://app.test/api/spots?id=spot1', { method: 'DELETE' })
    );
    expect(response.status).toBe(401);
  });

  it('returns 403 when the spot belongs to another user', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) =>
      input.toString().includes('/auth/v1/user')
        ? jsonResponse({ id: 'user-1' })
        : jsonResponse([{ created_by_user_id: 'user-2', school_id: 'school1' }])
    ) as unknown as typeof fetch;

    const response = await DELETE(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(403);
  });

  it('treats an already-missing spot as a successful delete', async () => {
    setConfigured();
    global.fetch = jest.fn(async (input) =>
      input.toString().includes('/auth/v1/user')
        ? jsonResponse({ id: 'user-1' })
        : jsonResponse([]) // ownership lookup: no rows
    ) as unknown as typeof fetch;

    const response = await DELETE(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });
  });

  it('returns success when the caller owns the spot', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      // ownership lookup
      return jsonResponse([{ created_by_user_id: 'user-1', school_id: 'school1' }]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await DELETE(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });

    // The actual DELETE request must have been issued to the REST endpoint.
    const deleteCall = fetchMock.mock.calls.find(
      (call) =>
        call[1]?.method === 'DELETE' &&
        call[0].toString().includes('/rest/v1/spots')
    );
    expect(deleteCall?.[0].toString()).toContain('id=eq.spot1');

    const unapproveCall = fetchMock.mock.calls.find(
      (call) =>
        call[1]?.method === 'PATCH' &&
        call[0].toString().includes('/rest/v1/spots')
    );
    expect(unapproveCall?.[1]?.body).toBe(JSON.stringify({ status: 'removed' }));
  });

  it('lets the owner delete a spot that is still pending review', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: 'user-1' });
      }
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return jsonResponse([
        {
          created_by_user_id: 'user-1',
          school_id: 'school1',
          status: 'pending_moderation',
        },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const response = await DELETE(
      new Request('https://app.test/api/spots?id=spot1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer good-token' },
      })
    );
    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.some((call) => call[1]?.method === 'PATCH')
    ).toBe(false);
  });
});

describe('parseSpotStatus', () => {
  it('keeps pending_moderation distinct from active', () => {
    expect(parseSpotStatus('pending_moderation')).toBe('pending_moderation');
    expect(parseSpotStatus('under_review')).toBe('under_review');
    expect(parseSpotStatus('removed')).toBe('removed');
    expect(parseSpotStatus('active')).toBe('active');
    expect(parseSpotStatus('unknown')).toBe('active');
    expect(isHiddenSpotStatus('pending_moderation')).toBe(true);
    expect(isHiddenSpotStatus('removed')).toBe(true);
    expect(isHiddenSpotStatus('active')).toBe(false);
    expect(isHiddenSpotStatus('under_review')).toBe(false);
  });
});

describe('finalizePendingSpotModeration', () => {
  it('marks a rejected pending spot as removed', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (input) => {
      if (input.toString().includes('api.openai.com')) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  approved: false,
                  flag: 'IRRELEVANT',
                  reason: 'That photo is a meme.',
                }),
              },
            },
          ],
        });
      }
      return jsonResponse({}, 200);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const config = {
      url: 'https://project.supabase.co',
      apiKey: 'service-role-secret-key',
    };
    await finalizePendingSpotModeration(config, 'spot1', {
      title: 'Rail',
      description: 'A nice rail',
      imageUrls: ['https://img/meme.jpg'],
    });

    const statusPatch = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes(`status=eq.${PENDING_SPOT_STATUS}`)
    );
    expect(JSON.parse(String(statusPatch?.[1]?.body))).toEqual({
      status: 'removed',
    });
  });

  it('leaves the spot pending when moderation fails twice', async () => {
    setConfigured();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchMock: FetchMock = jest.fn(async (_input) =>
      new Response('down', { status: 500 })
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const config = {
      url: 'https://project.supabase.co',
      apiKey: 'service-role-secret-key',
    };
    await finalizePendingSpotModeration(config, 'spot1', {
      title: 'Rail',
      description: 'A nice rail',
      imageUrls: [],
    });

    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('/rest/v1/spots')
      )
    ).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe('finalizePendingSpotEdit', () => {
  const payload = {
    name: 'Updated rail',
    description: 'Now with wax',
    latitude: 41.8,
    longitude: -71.4,
    image_urls: [
      'https://project.supabase.co/storage/v1/object/public/spot-images/school1/new.jpg',
    ],
  };

  it('applies the pending fields when moderation approves', async () => {
    setConfigured();
    const liveUrl =
      'https://project.supabase.co/storage/v1/object/public/spot-images/school1/old.jpg';
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      if (url.includes('/storage/v1/object/remove')) {
        return jsonResponse({});
      }
      if (init?.method === 'PATCH') {
        return jsonResponse({}, 200);
      }
      return jsonResponse([
        { pending_edit: payload, image_urls: [liveUrl] },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await finalizePendingSpotEdit(
      { url: 'https://project.supabase.co', apiKey: 'service-role-secret-key' },
      'spot1',
      payload
    );

    const applyCall = fetchMock.mock.calls.find(
      (call) => call[1]?.method === 'PATCH'
    );
    expect(JSON.parse(String(applyCall?.[1]?.body))).toEqual({
      ...payload,
      pending_edit: null,
    });
    const removeCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/remove')
    );
    expect(JSON.parse(String(removeCall?.[1]?.body))).toEqual({
      prefixes: ['school1/old.jpg'],
    });
  });

  it('discards the pending edit and unused images when moderation rejects', async () => {
    setConfigured();
    const liveUrl =
      'https://project.supabase.co/storage/v1/object/public/spot-images/school1/old.jpg';
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      const url = input.toString();
      if (url.includes('api.openai.com')) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  approved: false,
                  flag: 'IRRELEVANT',
                  reason: 'That photo is a meme.',
                }),
              },
            },
          ],
        });
      }
      if (url.includes('/storage/v1/object/remove')) {
        return jsonResponse({});
      }
      if (init?.method === 'PATCH') {
        return jsonResponse({}, 200);
      }
      return jsonResponse([
        { pending_edit: payload, image_urls: [liveUrl] },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await finalizePendingSpotEdit(
      { url: 'https://project.supabase.co', apiKey: 'service-role-secret-key' },
      'spot1',
      payload
    );

    const clearCall = fetchMock.mock.calls.find(
      (call) => call[1]?.method === 'PATCH'
    );
    expect(JSON.parse(String(clearCall?.[1]?.body))).toEqual({
      pending_edit: null,
    });
    const removeCall = fetchMock.mock.calls.find((call) =>
      call[0].toString().includes('/storage/v1/object/remove')
    );
    expect(JSON.parse(String(removeCall?.[1]?.body))).toEqual({
      prefixes: ['school1/new.jpg'],
    });
  });

  it('skips apply when a newer pending edit superseded this payload', async () => {
    setConfigured();
    const fetchMock: FetchMock = jest.fn(async (input) => {
      if (input.toString().includes('api.openai.com')) {
        return openAIApprovalResponse();
      }
      return jsonResponse([
        {
          pending_edit: { ...payload, name: 'Newer edit' },
          image_urls: [],
        },
      ]);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await finalizePendingSpotEdit(
      { url: 'https://project.supabase.co', apiKey: 'service-role-secret-key' },
      'spot1',
      payload
    );

    expect(
      fetchMock.mock.calls.some((call) => call[1]?.method === 'PATCH')
    ).toBe(false);
    expect(
      fetchMock.mock.calls.some((call) =>
        call[0].toString().includes('api.openai.com')
      )
    ).toBe(false);
  });

  it('leaves the pending edit when moderation fails twice', async () => {
    setConfigured();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchMock: FetchMock = jest.fn(async (input, init) => {
      if (init?.method === 'PATCH') {
        return jsonResponse({}, 200);
      }
      if (input.toString().includes('/rest/v1/spots')) {
        return jsonResponse([{ pending_edit: payload, image_urls: [] }]);
      }
      return new Response('down', { status: 500 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await finalizePendingSpotEdit(
      { url: 'https://project.supabase.co', apiKey: 'service-role-secret-key' },
      'spot1',
      payload
    );

    expect(
      fetchMock.mock.calls.some((call) => call[1]?.method === 'PATCH')
    ).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });
});
