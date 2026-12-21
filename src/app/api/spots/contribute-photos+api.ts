import { deferTask } from 'expo-server';
import { canContributeSkateparkPhotos } from '../../../lib/spotKind';
import {
  authUserMessage,
  deleteStorageObjects,
  fetchSpotOwnership,
  finalizePendingSpotEdit,
  getSupabaseConfig,
  isHiddenSpotStatus,
  mapSpot,
  MAX_IMAGES,
  readAndSanitizeImageParts,
  readBearerToken,
  resolveUserId,
  SPOT_SELECT_COLUMNS,
  type DatabaseSpot,
  type PendingSpotEdit,
  unusedPendingImageUrls,
  uploadImages,
  validateSpotId,
} from '../spots+api';

/**
 * POST /api/spots/contribute-photos?id=<spotId>
 * Auth required. Appends photos to a system/OSM skatepark (not owner edits).
 */
export async function POST(request: Request): Promise<Response> {
  const accessToken = readBearerToken(request);
  if (!accessToken) {
    return Response.json(
      { error: authUserMessage('missing') },
      { status: 401 }
    );
  }

  const config = getSupabaseConfig();
  if (!config) {
    return Response.json(
      { error: 'Spots database is not configured.' },
      { status: 500 }
    );
  }

  const idValidation = validateSpotId(
    new URL(request.url).searchParams.get('id')
  );
  if (!idValidation.ok) {
    return Response.json({ error: idValidation.message }, { status: 400 });
  }

  const auth = await resolveUserId(config, accessToken);
  if (!auth.ok) {
    return Response.json(
      { error: authUserMessage(auth.reason) },
      { status: auth.reason === 'timeout' ? 503 : 401 }
    );
  }

  let form: FormData;
  try {
    form = (await request.formData()) as unknown as FormData;
  } catch {
    return Response.json(
      { error: 'The request body is malformed.' },
      { status: 400 }
    );
  }

  let ownership;
  try {
    ownership = await fetchSpotOwnership(config, idValidation.value);
  } catch (error) {
    console.error('Loading skatepark for photo contribution failed:', error);
    return Response.json(
      { error: 'Unable to update this skatepark right now.' },
      { status: 500 }
    );
  }

  if (!ownership.found || isHiddenSpotStatus(ownership.status)) {
    return Response.json({ error: 'That spot no longer exists.' }, { status: 404 });
  }

  if (
    !canContributeSkateparkPhotos({
      kind: ownership.kind,
      source: ownership.source,
      creatorUserId: ownership.ownerId,
      imageCount: ownership.imageUrls.length,
    })
  ) {
    return Response.json(
      { error: 'Photos can only be added to imported skateparks with open slots.' },
      { status: 403 }
    );
  }

  const sanitizedImages = await readAndSanitizeImageParts(form, 'image');
  if (!sanitizedImages.ok) {
    return Response.json({ error: sanitizedImages.message }, { status: 400 });
  }
  if (sanitizedImages.value.length === 0) {
    return Response.json(
      { error: 'Add at least one photo.' },
      { status: 400 }
    );
  }

  const sanitizedThumbs = await readAndSanitizeImageParts(form, 'imageThumb');
  if (!sanitizedThumbs.ok) {
    return Response.json({ error: sanitizedThumbs.message }, { status: 400 });
  }
  if (
    sanitizedThumbs.value.length > 0 &&
    sanitizedThumbs.value.length !== sanitizedImages.value.length
  ) {
    return Response.json(
      { error: 'Thumb count must match image count.' },
      { status: 400 }
    );
  }

  const remainingSlots = MAX_IMAGES - ownership.imageUrls.length;
  if (sanitizedImages.value.length > remainingSlots) {
    return Response.json(
      {
        error:
          remainingSlots <= 0
            ? 'This skatepark already has the maximum number of photos.'
            : `You can add at most ${remainingSlots} more photo${remainingSlots === 1 ? '' : 's'}.`,
      },
      { status: 400 }
    );
  }

  let uploadedUrls: string[];
  try {
    uploadedUrls = await uploadImages(
      config,
      ownership.schoolId,
      sanitizedImages.value,
      sanitizedThumbs.value
    );
  } catch (error) {
    console.error('Uploading skatepark contribution images failed:', error);
    return Response.json(
      { error: 'Unable to upload the spot images right now.' },
      { status: 500 }
    );
  }

  const nextImageUrls = [...ownership.imageUrls, ...uploadedUrls];
  const pendingEdit: PendingSpotEdit = {
    name: ownership.name,
    description: ownership.description,
    latitude: ownership.latitude,
    longitude: ownership.longitude,
    image_urls: nextImageUrls,
    contributed_by_user_id: auth.userId,
    previous_image_count: ownership.imageUrls.length,
  };

  if (ownership.pendingEdit) {
    const orphans = unusedPendingImageUrls(
      ownership.pendingEdit.image_urls,
      ownership.imageUrls,
      nextImageUrls
    );
    if (orphans.length > 0) {
      try {
        await deleteStorageObjects(config, orphans);
      } catch (error) {
        console.error('Deleting superseded skatepark contribution images failed:', error);
      }
    }
  }

  try {
    const updateUrl = new URL(`${config.url}/rest/v1/spots`);
    updateUrl.searchParams.set('id', `eq.${idValidation.value}`);
    updateUrl.searchParams.set('select', SPOT_SELECT_COLUMNS);

    const response = await fetch(updateUrl.toString(), {
      method: 'PATCH',
      headers: {
        apikey: config.apiKey,
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ pending_edit: pendingEdit }),
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    const rows = (await response.json()) as DatabaseSpot[];
    const updated = rows[0];
    if (!updated) {
      throw new Error('Update returned no representation.');
    }

    deferTask(() =>
      finalizePendingSpotEdit(config, idValidation.value, pendingEdit)
    );

    return Response.json({
      spot: mapSpot(updated),
      pendingReview: true,
    });
  } catch (error) {
    console.error('Saving skatepark photo contribution failed:', error);
    try {
      await deleteStorageObjects(config, uploadedUrls);
    } catch (cleanupError) {
      console.error(
        'Cleaning up failed skatepark contribution uploads failed:',
        cleanupError
      );
    }
    return Response.json(
      { error: 'Couldn’t save these photos right now.' },
      { status: 500 }
    );
  }
}
