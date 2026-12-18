import { HomeRecentTrackCard } from "#app/components/home/home-recent-track-card.tsx";
import { useRevalidateWhenArchived } from "#app/hooks/use-revalidate-when-archived.ts";
import { type HomeRecentTrack } from "#app/utils/home.server.ts";
import { isPlayableTrack } from "#app/utils/playable-track.ts";

type HomeRecentTrackRowProps = {
  recentTracks: HomeRecentTrack[];
};

export function HomeRecentTrackRow({ recentTracks }: HomeRecentTrackRowProps) {
  // gh-879: refresh the "Archiving" badges when their archive jobs complete.
  const archivingTrackIds = recentTracks
    .filter((userTrack) => (userTrack.track.audioFiles?.length ?? 0) === 0)
    .map((userTrack) => userTrack.track.id);
  useRevalidateWhenArchived(archivingTrackIds);

  if (recentTracks.length === 0) {
    return <p className="text-muted-foreground py-4 text-center text-sm">No tracks yet</p>;
  }

  const playableTracks = recentTracks.map((userTrack) => userTrack.track).filter(isPlayableTrack);

  return (
    <div className="-mx-1 flex gap-4 overflow-x-auto px-1 pb-2 snap-x snap-mandatory">
      {recentTracks.map((userTrack, index) => (
        <div key={userTrack.id} className="snap-start">
          <HomeRecentTrackCard
            track={userTrack.track}
            index={index}
            playableTracks={playableTracks}
          />
        </div>
      ))}
    </div>
  );
}
