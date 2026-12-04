import { cn } from "#app/utils/misc.tsx";

/**
 * Loading placeholder: a track-coloured block with a highlight sweeping left to right
 * (1.3s linear loop, `.skeleton-shimmer` in `app/styles/tailwind.css`). Static under
 * `prefers-reduced-motion: reduce`.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("skeleton-shimmer rounded-md", className)} {...props} />;
}

export { Skeleton };
