import { prisma } from "#app/utils/db.server.ts";
import { parseGenreIdSnapshot, primaryGenreName } from "#app/utils/track-genres.server.ts";

/**
 * Track fields a curator can edit; each one is snapshotted on `TrackEdit`.
 * Backfill from the audio file must not overwrite these once a curator has
 * changed them (ADR-012 amendment).
 */
export const CURATOR_EDITABLE_FIELDS = [
  "title",
  "artistId",
  "albumId",
  "genre",
  "year",
  "trackNumber",
  "albumArtist",
  "bpm",
  "label",
  "isrc",
  "releaseDate",
  "originalDate",
  "originalYear",
  "totalTracks",
  "totalDiscs",
  "lyrics",
] as const;

export type CuratorEditableField = (typeof CURATOR_EDITABLE_FIELDS)[number];

type ScalarField = Exclude<CuratorEditableField, "genre">;

const SCALAR_FIELDS = CURATOR_EDITABLE_FIELDS.filter(
  (field): field is ScalarField => field !== "genre",
);

export type CuratorEditedFields = {
  fields: Set<CuratorEditableField>;
  /** The Track's `updatedAt` at read time; null when the track does not exist. */
  trackUpdatedAt: Date | null;
  /** The Track's current artist; album backfill scopes the album to it. */
  artistId: string | null;
};

function normalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value ?? null;
}

function sameIdSet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

/**
 * Fields on this track a curator has changed.
 *
 * `TrackEdit` stores the pre-edit snapshot, not which fields changed. A field
 * counts as curator-edited when some metadata `TrackEdit` (not a video change)
 * holds a snapshot of it that differs from the Track's current value.
 */
export async function getCuratorEditedFields(
  trackId: string,
  db: typeof prisma = prisma,
): Promise<CuratorEditedFields> {
  const [track, edits] = await Promise.all([
    db.track.findUnique({
      where: { id: trackId },
      select: {
        updatedAt: true,
        title: true,
        artistId: true,
        albumId: true,
        year: true,
        trackNumber: true,
        albumArtist: true,
        bpm: true,
        label: true,
        isrc: true,
        releaseDate: true,
        originalDate: true,
        originalYear: true,
        totalTracks: true,
        totalDiscs: true,
        lyrics: true,
        genres: { select: { id: true, name: true } },
      },
    }),
    db.trackEdit.findMany({ where: { trackId, videoChange: null, coverChange: null } }),
  ]);

  const fields = new Set<CuratorEditableField>();
  if (!track) return { fields, trackUpdatedAt: null, artistId: null };

  const currentGenreIds = track.genres.map((genre) => genre.id);
  const currentPrimaryGenre = primaryGenreName(track.genres);

  for (const edit of edits) {
    for (const field of SCALAR_FIELDS) {
      if (normalize(edit[field]) !== normalize(track[field])) fields.add(field);
    }

    const snapshot = parseGenreIdSnapshot(edit.genreIds);
    const genreChanged =
      snapshot.status === "present"
        ? !sameIdSet(snapshot.ids, currentGenreIds)
        : (edit.genre ?? null) !== currentPrimaryGenre;
    if (genreChanged) fields.add("genre");
  }

  return { fields, trackUpdatedAt: track.updatedAt, artistId: track.artistId };
}
