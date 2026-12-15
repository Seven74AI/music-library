import { type SEOHandle } from "#app/utils/seo.ts";
import { data, Form, useActionData, useNavigation } from "react-router";
import { Button } from "#app/components/ui/button.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { prisma } from "#app/utils/db.server.ts";
import { ROLES } from "#app/utils/permissions.ts";
import { requireUserWithRole } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { Prisma } from "#prisma/client.js";
import { type Route } from "./+types/fts-index.ts";

export const handle: SEOHandle = {
  getSitemapEntries: () => null,
};

interface FtsCounts {
  tracks: number;
  albums: number;
  artists: number;
}

interface EntityCounts {
  tracks: number;
  albums: number;
  artists: number;
}

interface LoaderData {
  fts: FtsCounts;
  entities: EntityCounts;
}

export async function loader({ request }: Route.LoaderArgs): Promise<LoaderData> {
  await requireUserWithRole(request, ROLES.admin);

  const [tracksFts, albumsFts, artistsFts] = await Promise.all([
    prisma.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) as count FROM tracks_fts`,
    prisma.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) as count FROM albums_fts`,
    prisma.$queryRaw<[{ count: bigint }]>`SELECT COUNT(*) as count FROM artists_fts`,
  ]);

  const [trackCount, albumCount, artistCount] = await Promise.all([
    prisma.track.count(),
    prisma.album.count(),
    prisma.artist.count(),
  ]);

  return {
    fts: {
      tracks: Number(tracksFts[0].count),
      albums: Number(albumsFts[0].count),
      artists: Number(artistsFts[0].count),
    },
    entities: {
      tracks: trackCount,
      albums: albumCount,
      artists: artistCount,
    },
  };
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

export async function action({ request }: Route.ActionArgs) {
  await requireUserWithRole(request, ROLES.admin);

  const formData = await request.formData();
  const entity = formData.get("entity") as string | null;

  // Each rebuild is a single BEGIN/DELETE/INSERT/COMMIT unit. On any failure we
  // must ROLLBACK so a failed INSERT never leaves an open write transaction
  // (which would hold the SQLite write lock and corrupt the next write).
  async function rebuildFtsIndex(deleteSql: Prisma.Sql, insertSql: Prisma.Sql): Promise<void> {
    await prisma.$executeRaw(Prisma.sql`BEGIN`);
    try {
      await prisma.$executeRaw(deleteSql);
      await prisma.$executeRaw(insertSql);
      await prisma.$executeRaw(Prisma.sql`COMMIT`);
    } catch (err) {
      await prisma.$executeRaw(Prisma.sql`ROLLBACK`);
      throw err;
    }
  }

  const rebuildFts = {
    tracks: () =>
      rebuildFtsIndex(
        Prisma.sql`DELETE FROM tracks_fts`,
        Prisma.sql`
        INSERT INTO tracks_fts(track_id, title, artist_name, album_name, genres)
        SELECT
          t.id,
          t.title,
          a.name,
          COALESCE(alb.name, ''),
          COALESCE(
            (SELECT GROUP_CONCAT(g.name, ' ')
             FROM _TrackGenres tg
             JOIN Genre g ON tg.A = g.id
             WHERE tg.B = t.id),
            ''
          )
        FROM Track t
        JOIN Artist a ON t.artistId = a.id
        LEFT JOIN Album alb ON t.albumId = alb.id
      `,
      ),
    albums: () =>
      rebuildFtsIndex(
        Prisma.sql`DELETE FROM albums_fts`,
        Prisma.sql`
        INSERT INTO albums_fts(album_id, name, artist_name)
        SELECT alb.id, alb.name, a.name
        FROM Album alb
        JOIN Artist a ON alb.artistId = a.id
      `,
      ),
    artists: () =>
      rebuildFtsIndex(
        Prisma.sql`DELETE FROM artists_fts`,
        Prisma.sql`
        INSERT INTO artists_fts(artist_id, name, genre)
        SELECT id, name, COALESCE(genre, '')
        FROM Artist
      `,
      ),
  };

  if (entity === "all") {
    try {
      await rebuildFts.tracks();
      await rebuildFts.albums();
      await rebuildFts.artists();
      return data({ message: `FTS indexes rebuilt for all entities` });
    } catch (err) {
      console.error("FTS rebuild failed (all):", err);
      return data({ error: "Rebuild failed. Check server logs for details." });
    }
  }

  const rebuild = rebuildFts[entity as keyof typeof rebuildFts];
  if (!rebuild) {
    return data({ error: `Unknown entity: ${entity}` });
  }

  try {
    await rebuild();
    return data({ message: `FTS index rebuilt for: ${entity}` });
  } catch (err) {
    console.error("FTS rebuild failed:", err);
    return data({ error: "Rebuild failed. Check server logs for details." });
  }
}

export default function FtsIndexPage({ loaderData }: Route.ComponentProps) {
  const { fts, entities } = loaderData;
  const actionData = useActionData<{ message?: string; error?: string }>();
  const navigation = useNavigation();

  const isRebuilding = (entity: string) =>
    navigation.state === "submitting" && navigation.formData?.get("entity") === entity;

  const ftsHealthy = (entity: keyof FtsCounts) =>
    fts[entity] === entities[entity] && entities[entity] > 0;

  return (
    <div className="py-8">
      <h1 className="heading-page mb-2">FTS5 Index Management</h1>
      <p className="mb-8 text-sm text-muted-foreground">
        Rebuild FTS5 full-text search indexes when search results are stale or missing.
      </p>

      {actionData?.message && (
        <div className="mb-6 rounded-lg border border-green-500/50 bg-green-50/95 p-4 text-green-900 dark:bg-green-900/20 dark:text-green-100">
          <div className="flex items-center gap-2">
            <Icon name="check" className="h-5 w-5" />
            <span className="font-medium">{actionData.message}</span>
          </div>
        </div>
      )}

      {actionData?.error && (
        <div className="mb-6 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-destructive">
          <div className="flex items-center gap-2">
            <Icon name="cross-1" className="h-5 w-5" />
            <span className="font-medium">{actionData.error}</span>
          </div>
        </div>
      )}

      {/* Summary table */}
      <div className="mb-8 overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[32rem] text-sm whitespace-nowrap">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left font-medium">Entity</th>
              <th className="px-4 py-3 text-right font-medium">FTS Rows</th>
              <th className="px-4 py-3 text-right font-medium">DB Rows</th>
              <th className="px-4 py-3 text-center font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {(["tracks", "albums", "artists"] as const).map((entity) => (
              <tr key={entity} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium capitalize">{entity}</td>
                <td className="px-4 py-3 text-right font-mono">{fts[entity].toLocaleString()}</td>
                <td className="px-4 py-3 text-right font-mono">
                  {entities[entity].toLocaleString()}
                </td>
                <td className="px-4 py-3 text-center">
                  {ftsHealthy(entity) ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-900/30 dark:text-green-300">
                      <Icon name="check" className="h-3 w-3" />
                      Healthy
                    </span>
                  ) : entities[entity] === 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                      Empty
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300">
                      <Icon name="arrow-path" className="h-3 w-3" />
                      Stale
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <Form method="post">
                    <input type="hidden" name="entity" value={entity} />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      disabled={isRebuilding(entity)}
                    >
                      {isRebuilding(entity) ? (
                        <>
                          <Icon name="arrow-path" className="mr-1 h-3 w-3 animate-spin" />
                          Rebuilding…
                        </>
                      ) : (
                        "Rebuild"
                      )}
                    </Button>
                  </Form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Rebuild All */}
      <div className="rounded-lg border p-6">
        <h2 className="heading-section mb-2">Rebuild All Indexes</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Rebuilds tracks, albums, and artists FTS5 indexes in sequence.
        </p>
        <Form method="post">
          <input type="hidden" name="entity" value="all" />
          <Button type="submit" variant="default" disabled={isRebuilding("all")}>
            {isRebuilding("all") ? (
              <>
                <Icon name="arrow-path" className="mr-2 h-4 w-4 animate-spin" />
                Rebuilding All…
              </>
            ) : (
              <>
                <Icon name="arrow-path" className="mr-2 h-4 w-4" />
                Rebuild All Indexes
              </>
            )}
          </Button>
        </Form>
      </div>
    </div>
  );
}
