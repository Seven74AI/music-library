import { USAGE_EVENT_TYPES } from "#app/features/usage-analytics/record-usage.server.ts";
import { prisma } from "#app/utils/db.server.ts";

export const PROFILE_TOP_GENRES_CAP = 5;

export type TopGenre = { id: string; name: string };

/**
 * A listener's top genres across every track they completed (all-time).
 *
 * One query: completed plays are counted per track, then each genre the track carries
 * (ADR-037 multi-genre) gets that track's count. Genres rank by the summed weight, ties
 * by name (case-insensitive) then id. Dangling or null trackIds and genre-less tracks
 * drop out of the inner joins.
 */
export async function getTopGenres({
  userId,
  limit = PROFILE_TOP_GENRES_CAP,
}: {
  userId: string;
  limit?: number;
}): Promise<TopGenre[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT g."id" AS id, g."name" AS name
    FROM (
      SELECT e."trackId" AS trackId, COUNT(*) AS plays
      FROM "UsageEvent" e
      WHERE e."userId" = ${userId} AND e."type" = ${USAGE_EVENT_TYPES.play_completed}
        AND e."trackId" IS NOT NULL
      GROUP BY e."trackId"
    ) p
    JOIN "Track" t ON t."id" = p.trackId
    JOIN "_TrackGenres" tg ON tg."B" = t."id"
    JOIN "Genre" g ON g."id" = tg."A"
    GROUP BY g."id", g."name"
    ORDER BY SUM(p.plays) DESC, g."name" COLLATE NOCASE ASC, g."name" ASC, g."id" ASC
    LIMIT ${limit}
  `;
  return rows.map((row) => ({ id: row.id, name: row.name }));
}
