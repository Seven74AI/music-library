import { Icon } from "#app/components/ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "#app/components/ui/popover";

export type PlaybackSource = "stream" | "cache" | "downloaded";

export type PlaybackSourceInfo = {
  source: PlaybackSource;
  hasDownloadedCopy: boolean;
  recoveredFromMediaError: boolean;
};

export function getPlaybackSource(options: {
  audioSrc: string | undefined;
  isPinnedDownload: boolean;
  recoveredFromMediaError?: boolean;
}): PlaybackSourceInfo | null {
  const { audioSrc, isPinnedDownload, recoveredFromMediaError = false } = options;
  if (!audioSrc) return null;

  const isLocal = audioSrc.startsWith("blob:");
  let source: PlaybackSource;
  if (isLocal) {
    source = isPinnedDownload ? "downloaded" : "cache";
  } else {
    source = "stream";
  }

  return {
    source,
    hasDownloadedCopy: !isLocal && isPinnedDownload,
    recoveredFromMediaError,
  };
}

function getSourceLabels(info: PlaybackSourceInfo): { ariaLabel: string; title: string } {
  const { source, hasDownloadedCopy, recoveredFromMediaError } = info;

  if (source === "cache") {
    return { ariaLabel: "Playing from cache", title: "Playing from cache" };
  }
  if (source === "downloaded") {
    return { ariaLabel: "Playing downloaded copy", title: "Playing downloaded copy" };
  }

  if (recoveredFromMediaError) {
    return {
      ariaLabel: "Streaming",
      title: "Playback recovered to streaming after a media error (downloaded copy failed)",
    };
  }

  if (hasDownloadedCopy) {
    return {
      ariaLabel: "Streaming",
      title: "Streaming (downloaded copy available)",
    };
  }

  return { ariaLabel: "Streaming", title: "Streaming" };
}

const SOURCE_ICON: Record<PlaybackSource, "globe" | "laptop" | "check-circled"> = {
  stream: "globe",
  cache: "laptop",
  downloaded: "check-circled",
};

/**
 * The icon keeps its hover `title` and `aria-label` (desktop, screen readers). A tap or click
 * opens a short popover with the same text, which a phone cannot show from `title`. Keyed on the
 * text so a source change closes it; a tap elsewhere closes it too. The portaled popover counts
 * as inside the Now playing sheet (Radix layer tree), so tapping it does not close the sheet.
 * The hit area grows sideways and down only, so it never covers the sheet's grab handle above.
 */
export function PlaybackSourceIndicator(info: PlaybackSourceInfo) {
  const { source } = info;
  const { ariaLabel, title } = getSourceLabels(info);

  return (
    <Popover key={title}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="player-source-trigger"
          className="relative inline-flex h-5 w-5 items-center justify-center rounded-full before:absolute before:-inset-x-3 before:top-0 before:-bottom-3 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            role="img"
            data-testid="player-source-indicator"
            data-source={source}
            aria-label={ariaLabel}
            title={title}
          >
            <Icon
              name={SOURCE_ICON[source]}
              className="h-4 w-4 shrink-0 text-muted-foreground"
              title={title}
            />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        className="w-auto max-w-64 px-3 py-2 text-sm"
        data-testid="player-source-explanation"
      >
        {title}
      </PopoverContent>
    </Popover>
  );
}
