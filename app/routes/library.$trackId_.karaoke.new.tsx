import { data, Link } from "react-router";
import { CreateKaraokeForm } from "#app/components/karaoke/create-karaoke-form.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { type Route } from "./+types/library.$trackId_.karaoke.new.ts";

/** Create-karaoke page for one track (track is fixed by the URL). */
export async function loader({ request, params }: Route.LoaderArgs) {
  await requireUserId(request);
  const track = await prisma.track.findUnique({
    where: { id: params.trackId },
    select: { id: true, title: true, lyrics: true, artist: { select: { name: true } } },
  });
  if (!track) throw data("Track not found", { status: 404 });
  return {
    track: {
      id: track.id,
      title: track.title,
      artist: track.artist.name,
      lyrics: track.lyrics ?? null,
    },
    generationEnabled: process.env.KARAOKE_GENERATION_ENABLED === "true",
  };
}

export default function NewKaraokeRoute({ loaderData }: Route.ComponentProps) {
  const { track, generationEnabled } = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4">
      <Link
        to={`/library/${track.id}`}
        className="text-muted-foreground hover:text-foreground ring-ring ring-offset-background inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium ring-offset-2 outline-hidden focus-visible:ring-2"
      >
        <Icon name="arrow-left" className="h-4 w-4" />
        Back to {track.title}
      </Link>
      <h1 className="heading-page">Create karaoke version</h1>
      <CreateKaraokeForm track={track} generationEnabled={generationEnabled} />
    </div>
  );
}
