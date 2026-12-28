import { useNavigation } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import { useGuardedRouter } from '../lib/navigationGuard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Keyboard,
    ScrollView,
    Text,
    TextInput,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import FeedbackPressable from '../components/FeedbackPressable';
import KeyboardShiftView from '../components/keyboard-shift-view';
import LocationPicker, {
    type LocationPickerStatus,
} from '../components/LocationPicker';
import ScreenHeader from '../components/screen-header';
import SpotImagePicker from '../components/SpotImagePicker';
import SpotSocialNotice from '../components/spot-social-notice';
import { colors } from '../constants/colors';
import {
    getSpotFormErrors,
    getSpotFormMissingSummary,
    isAddSpotFormValid,
    SPOT_DESCRIPTION_MAX,
    SPOT_NAME_MAX,
} from '../lib/addSpotForm';
import { triggerHaptic } from '../lib/haptics';
import {
  fetchNearestSchoolClient,
  isUnsetMapCenter,
  nearestSchoolWithin,
} from '../lib/mapFocus';
import {
    draftImagesToMedia,
    isMeaningfulDraftContent,
    mediaToDraftImages,
} from '../lib/spotDraft';
import { filterExistingDraftImages } from '../lib/spotDraftFiles';
import { mediaListsEqual } from '../lib/spotMedia';
import {
    beginDraftSubmission,
    CANCEL_SUBMISSION_MESSAGE,
    CANCEL_SUBMISSION_TITLE,
    finishDraftSubmission,
    isSpotSubmissionCancelledError,
    SUBMISSION_CANCELLED_ERROR,
} from '../lib/spotSubmission';
import { CONNECTION_REQUIRED_SAVE, MAP_TILES_UNAVAILABLE_GPS } from '../lib/readCache';
import { toMutationError } from '../lib/userFacingError';
import { useAuthStore } from '../store/authStore';
import { useDraftSpotsStore } from '../store/draftSpotsStore';
import { useMapViewStore } from '../store/mapViewStore';
import { useProfileStore } from '../store/profileStore';
import { useSchools } from '../store/schoolsStore';
import { useSpotsStore } from '../store/spotsStore';
import type { SpotMediaItem } from '../types/spot';

function isLocationReadyForDraft(status: LocationPickerStatus): boolean {
  return status === 'ready' || status === 'degraded';
}

type Coordinates = {
  latitude: number;
  longitude: number;
};

const AUTH_REQUIRED_ERROR = 'Log in to add a spot.';
const PLACE_LOOKUP_ERROR =
  'Couldn’t resolve a town for this pin. Check your connection and try again.';
const PENDING_CAMPUS_NAME = 'Nearby campus';
const UNSET_LOCATION_ERROR =
  'Move the map pin to the real spot before posting. It is still on the default map.';
const DRAFT_AUTOSAVE_MS = 400;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return undefined;
}

function parseCoordinate(
  value: string | string[] | undefined,
  fallback: number
): number {
  const parsed = Number(firstParam(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function coordinatesDiffer(left: Coordinates, right: Coordinates): boolean {
  return (
    Math.abs(left.latitude - right.latitude) > 1e-5 ||
    Math.abs(left.longitude - right.longitude) > 1e-5
  );
}

export default function AddSpotScreen() {
  const router = useGuardedRouter();
  const navigation = useNavigation();
  const searchParams = useLocalSearchParams();

  const draftIdParam = firstParam(searchParams.draftId);
  const schoolIdParam = firstParam(searchParams.schoolId);
  const schoolNameParam = firstParam(searchParams.schoolName);

  const [media, setMedia] = useState<SpotMediaItem[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [resolvedSchoolId, setResolvedSchoolId] = useState(schoolIdParam);
  const [resolvedSchoolName, setResolvedSchoolName] = useState(
    schoolNameParam ?? ''
  );
  const [activeDraftId, setActiveDraftId] = useState(draftIdParam);
  const [draftReady, setDraftReady] = useState(!draftIdParam);

  const sharedMapLayer = useMapViewStore((state) => state.mapLayer);
  const layer =
    searchParams.layer === 'satellite' || searchParams.layer === 'default'
      ? searchParams.layer
      : sharedMapLayer;

  const initialLocationRef = useRef<Coordinates>({
    latitude: parseCoordinate(searchParams.lat, 41.8268),
    longitude: parseCoordinate(searchParams.lng, -71.401),
  });
  const [selectedLocation, setSelectedLocation] = useState<Coordinates>(
    initialLocationRef.current
  );

  const [scrollEnabled, setScrollEnabled] = useState(true);
  const [locationPickerStatus, setLocationPickerStatus] =
    useState<LocationPickerStatus>('loading');
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [posted, setPosted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [hasSubmitted, setHasSubmitted] = useState(false);

  const interactionTimeoutRef = useRef<number | null>(null);
  const allowRemovalRef = useRef(false);
  const postedRef = useRef(false);
  const savingRef = useRef(false);
  const submittedRef = useRef(false);
  const draftIdRef = useRef(draftIdParam);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistInFlightRef = useRef<Promise<void> | null>(null);
  const activeSubmissionSignalRef = useRef<AbortSignal | null>(null);
  const mountedRef = useRef(true);

  const addSpot = useSpotsStore((s) => s.addSpot);
  const session = useAuthStore((s) => s.session);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const fetchProfile = useProfileStore((s) => s.fetchProfile);
  const hasHydratedDrafts = useDraftSpotsStore((s) => s.hasHydrated);
  const getDraft = useDraftSpotsStore((s) => s.getDraft);
  const upsertDraft = useDraftSpotsStore((s) => s.upsertDraft);
  const setDraftStatus = useDraftSpotsStore((s) => s.setDraftStatus);
  const cancelDraftSubmission = useDraftSpotsStore(
    (s) => s.cancelDraftSubmission
  );
  const deleteDraft = useDraftSpotsStore((s) => s.deleteDraft);
  const upsertSchool = useSchools((s) => s.upsertSchool);

  const locationChanged = coordinatesDiffer(
    selectedLocation,
    initialLocationRef.current
  );
  const hasMeaningfulContent = isMeaningfulDraftContent({
    name,
    description,
    imageCount: media.length,
    locationChanged,
  });
  const canSaveDraft = Boolean(activeDraftId) || hasMeaningfulContent;
  const isFormValid = isAddSpotFormValid(media.length, name, description);
  const isSaveDisabled = saving;
  const formErrors = getSpotFormErrors(media.length, name, description);
  const missingSummary = getSpotFormMissingSummary(media.length, name, description);
  const showFieldErrors = hasSubmitted;
  const locationError =
    locationPickerStatus === 'error'
      ? 'The map didn’t load. Please retry it, or use GPS and save a draft.'
      : locationPickerStatus === 'degraded'
        ? MAP_TILES_UNAVAILABLE_GPS
        : 'The map is still loading.';

  const formRef = useRef({
    media,
    name,
    description,
    selectedLocation,
    resolvedSchoolId,
    resolvedSchoolName,
    userId: session?.user?.id,
  });
  formRef.current = {
    media,
    name,
    description,
    selectedLocation,
    resolvedSchoolId,
    resolvedSchoolName,
    userId: session?.user?.id,
  };

  useEffect(() => {
    draftIdRef.current = activeDraftId;
  }, [activeDraftId]);

  useEffect(() => {
    if (!draftIdParam) {
      setDraftReady(true);
      return;
    }
    if (!hasHydratedDrafts) {
      return;
    }

    let cancelled = false;

    const loadDraft = async () => {
      const draft = getDraft(draftIdParam);
      if (!draft) {
        if (!cancelled) {
          setDraftReady(true);
        }
        return;
      }

      const images = await filterExistingDraftImages(draft.images);
      if (cancelled) {
        return;
      }

      const location = {
        latitude: draft.latitude,
        longitude: draft.longitude,
      };
      initialLocationRef.current = location;
      setSelectedLocation(location);
      setName(draft.name);
      setDescription(draft.description);
      setMedia(draftImagesToMedia(images));
      setResolvedSchoolId(draft.schoolId);
      setResolvedSchoolName(draft.schoolName);
      setActiveDraftId(draft.id);
      if (draft.lastError) {
        setSaveError(draft.lastError);
        setHasSubmitted(true);
      }
      setDraftReady(true);
    };

    void loadDraft();

    return () => {
      cancelled = true;
    };
  }, [draftIdParam, getDraft, hasHydratedDrafts]);

  useEffect(() => {
    if (!draftReady) {
      return;
    }

    const catalogMatch = nearestSchoolWithin(useSchools.getState().schools, {
      latitude: selectedLocation.latitude,
      longitude: selectedLocation.longitude,
    });
    if (catalogMatch) {
      setResolvedSchoolId(catalogMatch.id);
      setResolvedSchoolName(catalogMatch.name);
    } else if (schoolIdParam) {
      // Offline / out-of-catalog: keep the campus from the route or draft.
      setResolvedSchoolId(schoolIdParam);
      if (schoolNameParam) {
        setResolvedSchoolName(schoolNameParam);
      }
    } else {
      setResolvedSchoolId((current) => current);
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const school = await fetchNearestSchoolClient(
            selectedLocation.latitude,
            selectedLocation.longitude
          );
          if (cancelled || !school) {
            return;
          }
          upsertSchool(school);
          setResolvedSchoolId(school.id);
          setResolvedSchoolName(school.name);
        } catch {
          // Keep cached/route campus; drafts still save offline.
        }
      })();
    }, DRAFT_AUTOSAVE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    draftReady,
    schoolIdParam,
    schoolNameParam,
    selectedLocation.latitude,
    selectedLocation.longitude,
    upsertSchool,
  ]);

  const persistDraftNow = useCallback(async () => {
    const previous = persistInFlightRef.current;
    const run = (async () => {
      if (previous) {
        await previous;
      }
      if (postedRef.current || submittedRef.current) {
        return;
      }

      const form = formRef.current;
      const userId = form.userId;
      const schoolId = form.resolvedSchoolId;
      const locationMoved = coordinatesDiffer(
        form.selectedLocation,
        initialLocationRef.current
      );
      const shouldSave =
        Boolean(draftIdRef.current) ||
        isMeaningfulDraftContent({
          name: form.name,
          description: form.description,
          imageCount: form.media.length,
          locationChanged: locationMoved,
        });

      if (!userId || !shouldSave) {
        return;
      }

      const existingDraft = draftIdRef.current
        ? getDraft(draftIdRef.current)
        : undefined;
      if (existingDraft?.status === 'submitting') {
        return;
      }

      const draft = await upsertDraft({
        id: draftIdRef.current,
        userId,
        schoolId: schoolId ?? existingDraft?.schoolId ?? '',
        schoolName:
          form.resolvedSchoolName ||
          existingDraft?.schoolName ||
          PENDING_CAMPUS_NAME,
        name: form.name,
        description: form.description,
        latitude: form.selectedLocation.latitude,
        longitude: form.selectedLocation.longitude,
        images: mediaToDraftImages(form.media),
      });

      if (postedRef.current) {
        await deleteDraft(draft.id);
        return;
      }
      if (submittedRef.current) {
        setDraftStatus(draft.id, 'submitting');
        draftIdRef.current = draft.id;
        return;
      }
      if (draft.status === 'submitting') {
        return;
      }

      draftIdRef.current = draft.id;
      setActiveDraftId(draft.id);
      const nextMedia = draftImagesToMedia(draft.images);
      if (!mediaListsEqual(form.media, nextMedia)) {
        setMedia(nextMedia);
      }
    })();

    persistInFlightRef.current = run;
    try {
      await run;
    } catch {
      // Draft persist is best-effort; the form stays editable.
    } finally {
      if (persistInFlightRef.current === run) {
        persistInFlightRef.current = null;
      }
    }
  }, [deleteDraft, getDraft, setDraftStatus, upsertDraft]);

  useEffect(() => {
    if (!draftReady || saving || postedRef.current || submittedRef.current) {
      return;
    }

    debounceRef.current = setTimeout(() => {
      void persistDraftNow();
    }, DRAFT_AUTOSAVE_MS);

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [
    description,
    draftReady,
    media,
    name,
    persistDraftNow,
    saving,
    selectedLocation.latitude,
    selectedLocation.longitude,
    resolvedSchoolId,
    resolvedSchoolName,
    submitted,
  ]);

  const flushDraftAndLeave = useCallback(
    async (action?: { type: string }) => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }

      await persistDraftNow();
      allowRemovalRef.current = true;
      if (action) {
        navigation.dispatch(action);
        return;
      }
      router.back();
    },
    [navigation, persistDraftNow, router]
  );

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event) => {
      if (allowRemovalRef.current) {
        allowRemovalRef.current = false;
        return;
      }

      if (submittedRef.current || postedRef.current) {
        return;
      }

      if (saving) {
        event.preventDefault();
        return;
      }

      const form = formRef.current;
      const locationMoved = coordinatesDiffer(
        form.selectedLocation,
        initialLocationRef.current
      );
      const shouldPersist =
        Boolean(draftIdRef.current) ||
        isMeaningfulDraftContent({
          name: form.name,
          description: form.description,
          imageCount: form.media.length,
          locationChanged: locationMoved,
        });

      if (!shouldPersist) {
        return;
      }

      event.preventDefault();
      void flushDraftAndLeave(event.data.action);
    });

    return unsubscribe;
  }, [flushDraftAndLeave, navigation, saving]);

  const handleLocationChange = useCallback(
    (latitude: number, longitude: number) => {
      setSelectedLocation({ latitude, longitude });
    },
    []
  );

  const handleSaveDraft = () => {
    if (saving || !canSaveDraft) {
      return;
    }

    triggerHaptic('light');
    void flushDraftAndLeave();
  };

  const revertSubmittedUi = (message: string | null) => {
    submittedRef.current = false;
    savingRef.current = false;
    allowRemovalRef.current = false;
    if (!mountedRef.current) {
      return;
    }
    setSubmitted(false);
    setPosted(false);
    setSaving(false);
    setSaveError(message);
  };

  const handleCancelSubmission = () => {
    if (postedRef.current) {
      return;
    }

    const draftId = draftIdRef.current;
    triggerHaptic('warning');
    Alert.alert(CANCEL_SUBMISSION_TITLE, CANCEL_SUBMISSION_MESSAGE, [
      { text: 'Keep sending', style: 'cancel' },
      {
        text: 'Stop sending',
        style: 'destructive',
        onPress: () => {
          if (postedRef.current) {
            return;
          }
          if (draftId) {
            cancelDraftSubmission(draftId);
          }
          revertSubmittedUi(SUBMISSION_CANCELLED_ERROR);
        },
      },
    ]);
  };

  const handlePost = async () => {
    if (savingRef.current || postedRef.current || submitted) {
      return;
    }

    setHasSubmitted(true);
    setSaveError(null);

    if (!isFormValid || !isLocationReadyForDraft(locationPickerStatus)) {
      triggerHaptic('warning');
      if (isFormValid && !isLocationReadyForDraft(locationPickerStatus)) {
        setSaveError(locationError);
      }
      return;
    }

    if (
      isUnsetMapCenter(
        selectedLocation.latitude,
        selectedLocation.longitude
      )
    ) {
      triggerHaptic('warning');
      setSaveError(UNSET_LOCATION_ERROR);
      return;
    }

    let schoolId = resolvedSchoolId ?? '';
    let schoolName =
      formRef.current.resolvedSchoolName || PENDING_CAMPUS_NAME;
    try {
      const nearest = await fetchNearestSchoolClient(
        selectedLocation.latitude,
        selectedLocation.longitude
      );
      if (nearest) {
        schoolId = nearest.id;
        schoolName = nearest.name;
        upsertSchool(nearest);
        setResolvedSchoolId(nearest.id);
        setResolvedSchoolName(nearest.name);
      }
    } catch {
      // Fall through to the local catalog; the API still assigns nearest.
    }
    if (!schoolId) {
      const catalogMatch = nearestSchoolWithin(useSchools.getState().schools, {
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
      });
      if (catalogMatch) {
        schoolId = catalogMatch.id;
        schoolName = catalogMatch.name;
        setResolvedSchoolId(catalogMatch.id);
        setResolvedSchoolName(catalogMatch.name);
      }
    }

    const { resolveSpotPlaceFromCoordinates } = await import(
      '../lib/spotPlace'
    );
    const place = await resolveSpotPlaceFromCoordinates(
      selectedLocation.latitude,
      selectedLocation.longitude
    );
    if (!schoolId && !place) {
      setSaveError(PLACE_LOOKUP_ERROR);
      return;
    }
    if (!schoolId && place) {
      schoolName = place.label;
      setResolvedSchoolName(place.label);
    }
    formRef.current.resolvedSchoolName = schoolName;

    const accessToken = session?.access_token;
    const userId = session?.user?.id;
    if (!accessToken || !userId) {
      setSaveError(AUTH_REQUIRED_ERROR);
      return;
    }

    savingRef.current = true;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    await persistInFlightRef.current;
    await persistDraftNow();

    let draftId = draftIdRef.current;
    if (!draftId) {
      try {
        const draft = await upsertDraft({
          userId,
          schoolId,
          schoolName: formRef.current.resolvedSchoolName || PENDING_CAMPUS_NAME,
          name: name.trim(),
          description: description.trim(),
          latitude: selectedLocation.latitude,
          longitude: selectedLocation.longitude,
          images: mediaToDraftImages(media),
        });
        draftId = draft.id;
        draftIdRef.current = draft.id;
        setActiveDraftId(draft.id);
      } catch (error) {
        savingRef.current = false;
        const message = toMutationError(
          error,
          'We couldn’t save this draft. Please try again.'
        );
        setSaveError(message);
        return;
      }
    }

    const signal = beginDraftSubmission(draftId);
    activeSubmissionSignalRef.current = signal;

    submittedRef.current = true;
    allowRemovalRef.current = true;
    setDraftStatus(draftId, 'submitting', null);
    setSubmitted(true);
    setPosted(false);
    setSaving(false);
    setSaveError(null);
    triggerHaptic('success');

    void (async () => {
      try {
        const payload = {
          schoolId,
          name: name.trim(),
          description: description.trim(),
          latitude: selectedLocation.latitude,
          longitude: selectedLocation.longitude,
          images: media
            .filter((item) => item.kind === 'new')
            .map((item) => item.asset),
          city: place?.city || place?.label || null,
          state: place?.region || null,
          country: place?.country || null,
          isoCountryCode: place?.isoCountryCode || null,
        };
        await addSpot(payload, accessToken, { signal });
        if (activeSubmissionSignalRef.current !== signal || signal.aborted) {
          return;
        }
        postedRef.current = true;
        finishDraftSubmission(draftId, signal);
        if (userId) {
          void fetchProfile(userId, accessToken);
        }
        if (mountedRef.current) {
          setPosted(true);
        }
        try {
          await deleteDraft(draftId);
        } catch {
          // Posted spot is already live if local draft cleanup fails.
        }
      } catch (error) {
        finishDraftSubmission(draftId, signal);
        if (activeSubmissionSignalRef.current !== signal) {
          return;
        }
        if (isSpotSubmissionCancelledError(error)) {
          revertSubmittedUi(
            getDraft(draftId)?.lastError ?? SUBMISSION_CANCELLED_ERROR
          );
          return;
        }
        const message = toMutationError(
          error,
          'We couldn’t submit this spot. Please try again.'
        );
        const pendingSync =
          message === CONNECTION_REQUIRED_SAVE ||
          message.toLowerCase().includes('connection');
        setDraftStatus(draftId, 'draft', message, { pendingSync });
        revertSubmittedUi(message);
        if (mountedRef.current) {
          triggerHaptic('warning');
        }
      }
    })();
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (interactionTimeoutRef.current) {
        clearTimeout(interactionTimeoutRef.current as unknown as number);
        interactionTimeoutRef.current = null;
      }
    };
  }, []);

  return (
    <SafeAreaView
      edges={['left', 'right']}
      style={{ flex: 1, backgroundColor: colors.surface }}
    >
      <ScreenHeader
        title={submitted ? 'Submitted' : activeDraftId ? 'Draft' : 'Add spot'}
        onBack={() => {
          if (submitted) {
            if (router.canGoBack()) {
              router.back();
              return;
            }
            router.replace('/');
            return;
          }
          router.back();
        }}
        backDisabled={saving && !submitted}
      />

      {!draftReady ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Loading draft"
          className="flex-1 items-center justify-center px-6"
        >
          <ActivityIndicator size="small" color={colors.ink} />
          <Text className="mt-2 font-outfit-medium text-sm text-muted">
            Loading draft…
          </Text>
        </View>
      ) : submitted ? (
        <View className="flex-1 items-center justify-center px-6">
          <View className="w-full max-w-[520px] items-center">
            <Text
              accessibilityRole="header"
              className="text-center font-outfit-black text-2xl text-ink"
            >
              Spot submitted for review.
            </Text>
            <Text className="mt-3 text-center font-outfit-medium text-base leading-6 text-muted">
              You can close this and come back later. If it doesn’t post, it’ll
              show up in Drafts with a note.
            </Text>
            <FeedbackPressable
              haptic="light"
              onPress={() => {
                if (router.canGoBack()) {
                  router.back();
                  return;
                }
                router.replace('/');
              }}
              className="mt-8 min-h-14 w-full items-center justify-center rounded-2xl bg-accent px-5 py-4"
              accessibilityRole="button"
              accessibilityLabel="Come back later"
            >
              <Text className="font-outfit-bold text-lg text-brand">
                Come back later
              </Text>
            </FeedbackPressable>
            {!posted ? (
              <FeedbackPressable
                onPress={handleCancelSubmission}
                className="mt-3 min-h-12 w-full items-center justify-center px-5 py-3"
                accessibilityRole="button"
                accessibilityLabel="Cancel submission"
              >
                <Text className="font-outfit-bold text-base text-muted">
                  Cancel submission
                </Text>
              </FeedbackPressable>
            ) : null}
          </View>
        </View>
      ) : (
      <KeyboardShiftView>
        <ScrollView
          contentContainerClassName="w-full max-w-[720px] self-center px-6 pb-10 pt-5"
          keyboardShouldPersistTaps="never"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets={false}
          onScrollBeginDrag={Keyboard.dismiss}
          scrollEnabled={scrollEnabled}
          showsVerticalScrollIndicator={false}
        >
          <Text className="mb-2 font-outfit-bold text-base text-ink">Name</Text>
          <View
            className={`min-h-14 justify-center rounded-2xl border bg-field px-5 ${
              showFieldErrors && formErrors.name
                ? 'border-errorBorder'
                : 'border-border-soft'
            }`}
          >
            <TextInput
              className="w-full p-0 font-outfit-medium text-base text-ink"
              placeholder="Library five-stair"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Spot name"
              value={name}
              maxLength={SPOT_NAME_MAX}
              returnKeyType="next"
              blurOnSubmit
              editable={!saving}
              onChangeText={setName}
            />
          </View>
          {name.length > SPOT_NAME_MAX * 0.8 ? (
            <Text className="mt-1 self-end font-outfit-medium text-sm tabular-nums text-muted">
              {name.length}/{SPOT_NAME_MAX}
            </Text>
          ) : null}

          <Text className="mb-2 mt-6 font-outfit-bold text-base text-ink">
            Photos
          </Text>
          <SpotImagePicker
            items={media}
            onChange={setMedia}
            highlighted={Boolean(showFieldErrors && formErrors.image)}
          />

          <Text className="mb-2 mt-6 font-outfit-bold text-base text-ink">
            About
          </Text>
          <View
            className={`rounded-2xl border bg-field px-5 py-4 ${
              showFieldErrors && formErrors.description
                ? 'border-errorBorder'
                : 'border-border-soft'
            }`}
          >
            <TextInput
              className="min-h-32 w-full p-0 font-outfit-medium text-base text-ink"
              placeholder="What’s the spot like?"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Spot description"
              multiline
              maxLength={SPOT_DESCRIPTION_MAX}
              textAlignVertical="top"
              value={description}
              editable={!saving}
              onChangeText={setDescription}
            />
          </View>
          {description.length > SPOT_DESCRIPTION_MAX * 0.8 ? (
            <Text className="mt-1 self-end font-outfit-medium text-sm tabular-nums text-muted">
              {description.length}/{SPOT_DESCRIPTION_MAX}
            </Text>
          ) : null}

          <Text className="mb-2 mt-6 font-outfit-bold text-base text-ink">
            Location
          </Text>
          {locationPickerStatus === 'degraded' ? (
            <Text className="mb-2 font-outfit-medium text-sm text-muted-strong">
              {MAP_TILES_UNAVAILABLE_GPS} You can still save a draft and post
              when you’re back online.
            </Text>
          ) : null}
          <LocationPicker
            initialLatitude={selectedLocation.latitude}
            initialLongitude={selectedLocation.longitude}
            initialLayer={layer}
            onLocationChange={handleLocationChange}
            onStatusChange={(status) => setLocationPickerStatus(status)}
            onInteractionChange={(isInteracting: boolean) => {
              if (interactionTimeoutRef.current) {
                clearTimeout(
                  interactionTimeoutRef.current as unknown as number
                );
                interactionTimeoutRef.current = null;
              }

              if (isInteracting) {
                setScrollEnabled(false);

                interactionTimeoutRef.current = setTimeout(() => {
                  setScrollEnabled(true);
                  interactionTimeoutRef.current = null;
                }, 6000) as unknown as number;
              } else {
                setScrollEnabled(true);
              }
            }}
          />

          {hasSubmitted && (missingSummary || saveError) ? (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="mt-4 text-center font-outfit-medium text-base text-errorText"
            >
              {saveError ?? missingSummary}
            </Text>
          ) : null}

          <SpotSocialNotice action="posting" />

          <FeedbackPressable
            haptic="light"
            onPress={handlePost}
            disabled={isSaveDisabled}
            pressLockMs={800}
            className={`mt-6 min-h-14 items-center justify-center rounded-2xl px-5 py-4 ${
              isSaveDisabled ? 'bg-actionDisabled' : 'bg-accent'
            }`}
            accessibilityRole="button"
            accessibilityLabel={saving ? 'Submitting spot' : 'Submit spot'}
            accessibilityState={{ disabled: isSaveDisabled, busy: saving }}
          >
            {saving ? (
              <View className="flex-row items-center">
                <ActivityIndicator color={colors.muted} />
                <Text className="ml-2 font-outfit-bold text-lg text-muted">
                  Submitting spot…
                </Text>
              </View>
            ) : (
              <Text className="font-outfit-bold text-lg text-brand">
                Submit
              </Text>
            )}
          </FeedbackPressable>

          <FeedbackPressable
            haptic="light"
            onPress={handleSaveDraft}
            disabled={saving || !canSaveDraft}
            className="mt-3 min-h-12 items-center justify-center rounded-2xl px-5 py-3"
            accessibilityRole="button"
            accessibilityLabel="Save draft"
            accessibilityHint="Saves this spot on your phone without posting it"
            accessibilityState={{ disabled: saving || !canSaveDraft }}
          >
            <Text
              className={`font-outfit-bold text-base ${
                saving || !canSaveDraft ? 'text-muted' : 'text-ink'
              }`}
            >
              Save draft
            </Text>
          </FeedbackPressable>
        </ScrollView>
      </KeyboardShiftView>
      )}
    </SafeAreaView>
  );
}
