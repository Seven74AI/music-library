// Fixed locale and time zone so server and client render the same date.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/**
 * When a track was last played, in profile copy: "Just now", "12 min ago", "3 h ago",
 * "Yesterday" (24–47 h), "3 days ago" (under a week), else "Mar 4" (en-US, UTC).
 * Future timestamps count as "Just now".
 */
export function formatPlayedAgo(date: Date | string, now: Date): string {
  const then = new Date(date);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "Yesterday";
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} days ago`;
  return dateFormat.format(then);
}
