import { memo, useEffect, useRef, useState, type RefObject } from "react";
import { useLocation } from "react-router";
import {
  KaraokeLyricsView,
  karaokeViewKey,
  useReducedMotion,
} from "#app/components/party-room/karaoke-lyrics-view.tsx";
import { isCurrentHost, splitRoomQueue } from "#app/features/party-room/index.ts";
import {
  useOptionalPartyRoom,
  useRoomPlaybackPosition,
} from "#app/features/party-room/party-room-provider.tsx";
import {
  selectKaraokeLeadIn,
  selectKaraokeView,
  type KaraokeLeadIn,
  type KaraokeView,
} from "#app/features/track-video/karaoke-active.ts";
import { type KaraokeLines } from "#app/features/track-video/karaoke-lines.ts";

/** Fragment the player bar's sing-along hint links to. */
export const KARAOKE_LYRICS_ANCHOR = "karaoke-lyrics";
/** A guest's phone shows the current line and the next one. */
const GUEST_VISIBLE_LINES = 2;

type LoadedLyrics = { key: string; lines: KaraokeLines };

/**
 * Karaoke lyrics on a guest's own phone: the room's current song, following
 * the speaker through the room playback anchor (ADR-047). Lyrics only, no
 * video or audio. Renders nothing on the speaker's device (the host overlay
 * shows there), when the current song cannot be sung, or until the lyrics
 * load; a failed load stays absent.
 */
export function GuestKaraokeLyricsPanel() {
  const party = useOptionalPartyRoom();
  const location = useLocation();
  const room = party?.room ?? null;
  const nowPlaying =
    room && room.status === "open" && !isCurrentHost(room) ? splitRoomQueue(room).nowPlaying : null;
  const singable = nowPlaying?.track.karaoke?.hasReady === true;
  const trackId = nowPlaying?.track.id ?? null;
  const fetchKey =
    singable && nowPlaying ? `${nowPlaying.id}:${nowPlaying.track.karaoke?.versionId ?? ""}` : null;

  const [loaded, setLoaded] = useState<LoadedLyrics | null>(null);

  // One lyrics fetch per queue item (and karaoke version); a skip drops the old lines.
  useEffect(() => {
    setLoaded(null);
    if (!fetchKey || !trackId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/resources/rooms/karaoke/${encodeURIComponent(trackId)}`, {
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { lines?: KaraokeLines };
        if (controller.signal.aborted || !Array.isArray(data.lines)) return;
        setLoaded({ key: fetchKey, lines: data.lines });
      } catch {
        // No panel: the rest of the room page is unchanged.
      }
    })();
    return () => controller.abort();
  }, [fetchKey, trackId]);

  const lines = loaded && loaded.key === fetchKey ? loaded.lines : null;
  const shown = Boolean(lines && nowPlaying);

  // The player bar hint opens `/rooms/<code>#karaoke-lyrics`: bring the panel
  // into view once per navigation, as soon as it shows.
  const sectionRef = useRef<HTMLElement>(null);
  const handledLocationKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!shown || location.hash !== `#${KARAOKE_LYRICS_ANCHOR}`) return;
    if (handledLocationKeyRef.current === location.key) return;
    const section = sectionRef.current;
    if (!section) return;
    handledLocationKeyRef.current = location.key;
    section.scrollIntoView?.({ block: "start" });
    section.focus({ preventScroll: true });
  }, [shown, location.hash, location.key]);

  if (!lines || !nowPlaying) return null;
  return (
    <GuestLyricsCard
      sectionRef={sectionRef}
      lines={lines}
      title={nowPlaying.track.title}
      artistName={nowPlaying.track.artistName}
    />
  );
}

function GuestLyricsCard({
  sectionRef,
  lines,
  title,
  artistName,
}: {
  sectionRef: RefObject<HTMLElement | null>;
  lines: KaraokeLines;
  title: string;
  artistName: string;
}) {
  // Re-read every animation frame while the speaker plays; the lyrics below
  // only re-render when the line or word changes.
  const positionMs = useRoomPlaybackPosition({ animationFrame: true });
  const reducedMotion = useReducedMotion();
  // No anchor yet: select before any word (a first word may start at 0), so
  // the opening lines show with nothing highlighted and no countdown.
  const view = selectKaraokeView(lines, positionMs === null ? -Infinity : positionMs / 1000);
  const leadIn = positionMs === null ? null : selectKaraokeLeadIn(lines, positionMs / 1000);

  return (
    <section
      ref={sectionRef}
      id={KARAOKE_LYRICS_ANCHOR}
      role="region"
      aria-label="Karaoke lyrics"
      tabIndex={-1}
      data-testid="guest-karaoke-lyrics"
      className="scroll-mt-44 space-y-4 rounded-lg bg-slate-900 p-4 text-center text-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:p-6"
    >
      <header className="space-y-1">
        <h2 className="font-heading text-lg font-bold">{title}</h2>
        <p className="text-sm text-white/70">{artistName}</p>
      </header>
      <div className="flex min-h-[7.5rem] flex-col justify-center gap-2">
        <MemoLyrics
          viewKey={karaokeViewKey(view, leadIn)}
          lines={lines}
          view={view}
          leadIn={leadIn}
          reducedMotion={reducedMotion}
        />
      </div>
    </section>
  );
}

const MemoLyrics = memo(
  function GuestLyricsLines({
    lines,
    view,
    leadIn,
    reducedMotion,
  }: {
    viewKey: string;
    lines: KaraokeLines;
    view: KaraokeView;
    leadIn: KaraokeLeadIn | null;
    reducedMotion: boolean;
  }) {
    return (
      <KaraokeLyricsView
        lines={lines}
        view={view}
        leadIn={leadIn}
        reducedMotion={reducedMotion}
        maxLines={GUEST_VISIBLE_LINES}
        size="panel"
      />
    );
  },
  (prev, next) =>
    prev.viewKey === next.viewKey &&
    prev.lines === next.lines &&
    prev.reducedMotion === next.reducedMotion,
);
