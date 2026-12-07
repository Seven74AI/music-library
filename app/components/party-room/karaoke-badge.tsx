import { cn } from "#app/utils/misc.tsx";

/** Small pill shown next to a room code when the room is a karaoke room. */
export function KaraokeBadge({ className }: { className?: string }) {
  return (
    <span
      data-testid="karaoke-badge"
      className={cn(
        "inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-foreground",
        className,
      )}
    >
      Karaoke
    </span>
  );
}
