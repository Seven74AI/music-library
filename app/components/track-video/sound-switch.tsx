import { useId } from "react";
import { type HeardSource } from "#app/components/audio-player-heard-source.ts";
import { cn } from "#app/utils/misc.tsx";
import { useTrackVideo } from "./track-video-provider";

type SoundSwitchProps = {
  /** `video-view`: white on `black/70`, 44 px segments at every width. */
  variant?: "default" | "video-view";
  className?: string;
};

const OPTIONS: Array<{ value: HeardSource; label: string; name: string }> = [
  { value: "track", label: "Track", name: "Track sound" },
  { value: "video", label: "Video", name: "Video sound" },
];

/**
 * The sound switch (MV-15 to MV-17): radiogroup "Sound" with "Track sound" and "Video sound".
 * Native radios, so arrow keys move the selection. The neutral segmented look of Profile's
 * This month / All time switch, never indigo. Rendered by a surface only while it shows the
 * picture; the host decides whether it is offered at all (never in a room, never when failed).
 */
export function SoundSwitch({ variant = "default", className }: SoundSwitchProps) {
  const trackVideo = useTrackVideo();
  const labelId = useId();
  const reasonId = useId();
  const groupName = useId();
  const state = trackVideo?.soundSwitch ?? null;
  if (!trackVideo || !state) return null;

  const onVideoView = variant === "video-view";
  const reason = state.loading
    ? "The video is still loading."
    : state.videoEnded && state.value === "track"
      ? "The video has ended."
      : null;

  return (
    <div
      data-testid="sound-switch"
      className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", className)}
    >
      <span
        id={labelId}
        className={cn("text-sm font-medium", onVideoView ? "text-white" : "text-foreground")}
      >
        Sound
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-describedby={reason ? reasonId : undefined}
        className={cn("inline-flex rounded-full p-1", onVideoView ? "bg-black/70" : "bg-muted")}
      >
        {OPTIONS.map((option) => {
          const checked = state.value === option.value;
          const disabled =
            state.loading ||
            (option.value === "video" && state.videoEnded && !checked) ||
            (option.value === "track" && state.trackDisabled);
          return (
            <label
              key={option.value}
              className={cn(
                "relative inline-flex cursor-pointer items-center",
                disabled && "cursor-not-allowed",
              )}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                aria-label={option.name}
                aria-describedby={
                  reason && (state.loading || option.value === "video") ? reasonId : undefined
                }
                checked={checked}
                disabled={disabled}
                onChange={() => state.select(option.value)}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className={cn(
                  "inline-flex h-11 items-center rounded-full px-4 text-sm font-medium transition-colors",
                  !onVideoView && "md:h-9",
                  "outline-hidden ring-offset-2 peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                  onVideoView ? "ring-offset-black" : "ring-offset-background",
                  "peer-disabled:opacity-50",
                  onVideoView
                    ? checked
                      ? "bg-white text-black shadow-sm"
                      : "text-white/75 hover:text-white"
                    : checked
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </span>
            </label>
          );
        })}
      </div>
      {reason ? (
        <p
          id={reasonId}
          className={cn("w-full text-xs", onVideoView ? "text-white/75" : "text-muted-foreground")}
        >
          {reason}
        </p>
      ) : null}
      {/* Always mounted so a sound change is announced when it happens. */}
      <span role="status" className="sr-only">
        {trackVideo.announcement}
      </span>
    </div>
  );
}
