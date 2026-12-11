import * as ProgressPrimitive from "@radix-ui/react-progress";
import * as React from "react";

import { cn } from "#app/utils/misc.tsx";

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>
>(({ className, value, ...props }, ref) => (
  <ProgressPrimitive.Root
    ref={ref}
    className={cn("relative h-4 w-full overflow-hidden rounded-full bg-secondary", className)}
    value={value}
    {...props}
  >
    {value === null ? (
      // Indeterminate: no known amount, so a segment sweeps across the track.
      <ProgressPrimitive.Indicator className="absolute inset-y-0 left-0 w-1/3 animate-progress-indeterminate bg-primary motion-reduce:animate-pulse" />
    ) : (
      <ProgressPrimitive.Indicator
        className="h-full w-full flex-1 bg-primary transition-all"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    )}
  </ProgressPrimitive.Root>
));
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
