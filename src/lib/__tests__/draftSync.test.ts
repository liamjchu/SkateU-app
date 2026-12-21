import {
  resetDraftSyncAttemptsForTests,
  selectDraftsForAutoSync,
  syncPendingDrafts,
} from '../draftSync';
import { CONNECTION_REQUIRED_SAVE } from '../readCache';
import type { SpotDraft } from '../../types/spotDraft';
import type { Spot } from '../../types/spot';

function makeDraft(overrides: Partial<SpotDraft> = {}): SpotDraft {
  return {
    id: 'draft-1',
    userId: 'user-1',
    schoolId: 'school-1',
    schoolName: 'Brown',
    name: 'Library five-stair',
    description: 'Icy in winter',
    latitude: 41.82,
    longitude: -71.4,
    images: [{ uri: 'file:///cover.jpg' }],
    status: 'draft',
    lastError: CONNECTION_REQUIRED_SAVE,
    pendingSync: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

function makeSpot(): Spot {
  return {
    id: 'spot-1',
    name: 'Library five-stair',
    description: 'Icy in winter',
    latitude: 41.82,
    longitude: -71.4,
    imageUris: [],
    city: 'Providence',
    state: 'RI',
    kind: 'street',
    schoolName: 'Brown',
    schoolId: 'school-1',
    creatorUsername: null,
    creatorAvatarUrl: null,
    createdAt: '2026-01-03T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z',
  };
}

describe('draftSync', () => {
  beforeEach(() => {
    resetDraftSyncAttemptsForTests();
  });

  it('selects pending connection drafts that are ready to post', () => {
    const selected = selectDraftsForAutoSync(
      [
        makeDraft(),
        makeDraft({
          id: 'draft-2',
          pendingSync: false,
          lastError: 'Photo rejected',
        }),
        makeDraft({ id: 'draft-3', name: '', images: [] }),
      ],
      'user-1'
    );
    expect(selected.map((draft) => draft.id)).toEqual(['draft-1']);
  });

  it('publishes pending drafts and deletes them on success', async () => {
    const drafts = [makeDraft()];
    const deleteDraft = jest.fn(async (id: string) => {
      const index = drafts.findIndex((draft) => draft.id === id);
      if (index >= 0) {
        drafts.splice(index, 1);
      }
    });
    const setDraftStatus = jest.fn();
    const addSpot = jest.fn(async () => makeSpot());

    const result = await syncPendingDrafts({
      userId: 'user-1',
      accessToken: 'token',
      deps: {
        getDrafts: () => drafts,
        setDraftStatus,
        deleteDraft,
        addSpot,
      },
    });

    expect(result).toEqual({ attempted: 1, published: 1 });
    expect(addSpot).toHaveBeenCalledTimes(1);
    expect(deleteDraft).toHaveBeenCalledWith('draft-1');
    expect(drafts).toHaveLength(0);
  });

  it('keeps pendingSync when publish still fails offline', async () => {
    const drafts = [makeDraft()];
    const setDraftStatus = jest.fn(
      (
        id: string,
        status: SpotDraft['status'],
        lastError?: string | null,
        options?: { pendingSync?: boolean }
      ) => {
        const draft = drafts.find((item) => item.id === id);
        if (!draft) {
          return;
        }
        draft.status = status;
        if (lastError !== undefined) {
          draft.lastError = lastError;
        }
        if (options?.pendingSync !== undefined) {
          draft.pendingSync = options.pendingSync;
        }
      }
    );

    const result = await syncPendingDrafts({
      userId: 'user-1',
      accessToken: 'token',
      deps: {
        getDrafts: () => drafts,
        setDraftStatus,
        deleteDraft: jest.fn(async () => undefined),
        addSpot: jest.fn(async () => {
          throw new Error('network request failed');
        }),
      },
    });

    expect(result.published).toBe(0);
    expect(drafts[0]?.pendingSync).toBe(true);
    expect(drafts[0]?.status).toBe('draft');
  });
});
