import { getOrCreateArtist } from "#app/utils/artist-management.server";
import { type ExtractedAudioMetadata } from "#app/utils/audio-metadata.server";
import { getOrCreateAlbum } from "#app/utils/album-management.server";
import { prisma } from "#app/utils/db.server.ts";
import { replaceTrackGenresFromStrings } from "#app/utils/track-genres.server.ts";
import { coerceOptionalInt, pickIntField } from "#app/utils/track-metadata-int.server.ts";
import {
  type CuratorEditableField,
  getCuratorEditedFields,
} from "./curator-edited-fields.server.ts";

/** One write, plus one retry when the Track changed between read and write. */
const MAX_WRITE_ATTEMPTS = 2;

function assignOptionalInt(data: Record<string, unknown>, key: string, value: unknown) {
  const coerced = coerceOptionalInt(value);
  if (coerced !== undefined) data[key] = coerced;
}

function parseOptionalDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export type BackfillTrackMetadataOptions = {
  /** Keep the track title already stored (e.g. curator form input). */
  preserveTitle?: boolean;
  /** Keep the linked artist from the upload transaction. */
  preserveArtist?: boolean;
  /** Keep the linked album from the upload transaction. */
  preserveAlbum?: boolean;
};

/**
 * Best-effort metadata backfill from an archived or uploaded audio file.
 * Failures are logged by the caller — persist must not fail when backfill throws.
 *
 * Fields a curator has edited keep their stored value; every other field,
 * and `duration` always, comes from the file (ADR-012 amendment). The scalar
 * write only lands if the Track has not changed since the edited set was read;
 * otherwise it retries once with a fresh set, then logs and skips.
 */
export async function backfillTrackMetadata(
  trackId: string,
  metadata: ExtractedAudioMetadata,
  options: BackfillTrackMetadataOptions = {},
): Promise<void> {
  const hasGenreBackfill = (metadata.genre?.length ?? 0) > 0;
  let edited: Set<CuratorEditableField> = new Set();

  let written = false;
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS && !written; attempt++) {
    // Compute the edited set before getOrCreateArtist/getOrCreateAlbum so a
    // kept field never creates an Artist or Album row.
    const current = await getCuratorEditedFields(trackId);
    if (!current.trackUpdatedAt) return;
    edited = current.fields;

    const data = await buildTrackUpdateData(metadata, options, edited, current.artistId);
    if (Object.keys(data).length === 0) {
      written = true;
      break;
    }

    const { count } = await prisma.track.updateMany({
      where: { id: trackId, updatedAt: current.trackUpdatedAt },
      data,
    });
    written = count > 0;
  }

  if (!written) {
    console.warn(
      `Skipped metadata backfill for track ${trackId}: the track changed during backfill twice`,
    );
    return;
  }

  // Genres are written after the scalar update and sit outside the updatedAt
  // guard: the window is milliseconds and a genre edit inside it is rare.
  if (hasGenreBackfill && !edited.has("genre")) {
    await replaceTrackGenresFromStrings(prisma, trackId, metadata.genre);
  }
}

async function buildTrackUpdateData(
  metadata: ExtractedAudioMetadata,
  options: BackfillTrackMetadataOptions,
  edited: Set<CuratorEditableField>,
  currentArtistId: string | null,
): Promise<Record<string, unknown>> {
  const keep = (field: CuratorEditableField, flag?: boolean) => edited.has(field) || Boolean(flag);
  const data: Record<string, unknown> = {};

  if (metadata.title && !keep("title", options.preserveTitle)) data.title = metadata.title;
  // duration is not curator-editable, so it is always backfilled.
  if (metadata.duration !== undefined) data.duration = metadata.duration;
  if (metadata.albumArtist && !keep("albumArtist")) data.albumArtist = metadata.albumArtist;
  if (!keep("bpm")) assignOptionalInt(data, "bpm", metadata.bpm);
  if (metadata.label && !keep("label")) data.label = metadata.label;
  if (metadata.isrc && !keep("isrc")) data.isrc = metadata.isrc;
  if (!keep("originalYear")) assignOptionalInt(data, "originalYear", metadata.originalYear);
  if (!keep("totalTracks")) assignOptionalInt(data, "totalTracks", metadata.totalTracks);
  if (!keep("totalDiscs")) assignOptionalInt(data, "totalDiscs", metadata.totalDiscs);
  if (metadata.lyrics && !keep("lyrics")) data.lyrics = metadata.lyrics;
  if (!keep("trackNumber")) assignOptionalInt(data, "trackNumber", metadata.track?.no);

  const releaseDate = parseOptionalDate(metadata.releaseDate);
  if (releaseDate && !keep("releaseDate")) data.releaseDate = releaseDate;
  const originalDate = parseOptionalDate(metadata.originalDate);
  if (originalDate && !keep("originalDate")) data.originalDate = originalDate;

  const artistKept = keep("artistId", options.preserveArtist);
  let artistId = currentArtistId;
  if (metadata.artist && !artistKept) {
    const artist = await getOrCreateArtist(metadata.artist);
    artistId = artist.id;
    data.artistId = artist.id;
  }

  // Album follows artist: the file's album belongs to the file's artist.
  if (metadata.album && artistId && !keep("albumId", options.preserveAlbum) && !artistKept) {
    const album = await getOrCreateAlbum(artistId, metadata.album, pickIntField(metadata.year));
    if (album) data.albumId = album.id;
  }

  if (!keep("year")) assignOptionalInt(data, "year", metadata.year);

  return data;
}
