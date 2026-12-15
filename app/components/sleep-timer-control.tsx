import { useId, useState, type FormEvent } from "react";
import { Button } from "#app/components/ui/button";
import { Icon } from "#app/components/ui/icon";
import { Input } from "#app/components/ui/input";
import { Label } from "#app/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "#app/components/ui/popover";
import { cn } from "#app/utils/misc";
import {
  formatSleepTimerStopTime,
  parseSleepTimerMinutes,
  SLEEP_TIMER_MAX_MINUTES,
  SLEEP_TIMER_PRESETS_MINUTES,
} from "#app/utils/sleep-timer.ts";

export const SLEEP_TIMER_MENU_ATTR = "data-sleep-timer-menu";

export function isSleepTimerMenuTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(`[${SLEEP_TIMER_MENU_ATTR}]`));
}

/** Custom whole-minute entry. Lives inside the popover so it resets when the menu closes. */
function SleepTimerCustomForm({ onStart }: { onStart: (minutes: number) => void }) {
  const id = useId();
  const inputId = `${id}-minutes`;
  const errorId = `${id}-error`;
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = parseSleepTimerMinutes(value);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setValue("");
    setError(null);
    onStart(result.minutes);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-1.5">
      <Label htmlFor={inputId} className="text-xs">
        Custom minutes
      </Label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={`1-${SLEEP_TIMER_MAX_MINUTES}`}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="h-8 min-w-0 flex-1"
        />
        <Button type="submit" variant="outline" size="sm">
          Start
        </Button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function SleepTimerControl({
  sleepTimerEndAt,
  sleepTimerLabel,
  onStart,
  onClear,
  triggerClassName = "h-8 px-2",
}: {
  sleepTimerEndAt: number | null;
  sleepTimerLabel: string | null;
  onStart: (minutes: number) => void;
  onClear: () => void;
  triggerClassName?: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(triggerClassName, sleepTimerLabel ? "text-primary bg-primary/10" : "")}
          aria-label="Sleep timer"
          title="Sleep timer"
        >
          <Icon name="moon" className="h-4 w-4" />
          {sleepTimerLabel ? (
            <span className="ml-1 text-xs tabular-nums">{sleepTimerLabel}</span>
          ) : null}
        </Button>
      </PopoverTrigger>
      {/* Toast viewport is z-100 so Undo stays above dialogs. This menu has to
          paint above that toast; otherwise "Sleep timer set" covers Cancel.
          pointer-events is set inline because the now-playing sheet writes
          pointer-events: none on document.body, and a portaled menu inherits it. */}
      <PopoverContent
        align="end"
        className="z-[110] w-60 space-y-3"
        style={{ pointerEvents: "auto" }}
        data-sleep-timer-menu=""
      >
        <div>
          <p className="text-sm font-medium">Sleep timer</p>
          <p className="text-xs text-muted-foreground">Stop playback after the selected time.</p>
        </div>
        {sleepTimerLabel && sleepTimerEndAt !== null ? (
          <div className="space-y-1 rounded-md bg-primary/10 px-2 py-1.5">
            <p className="text-xs">
              <span className="tabular-nums">{sleepTimerLabel}</span> left · Stops at{" "}
              {formatSleepTimerStopTime(sleepTimerEndAt)}
            </p>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={onClear}>
              Cancel timer
            </Button>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          {SLEEP_TIMER_PRESETS_MINUTES.map((minutes) => (
            <Button
              key={minutes}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onStart(minutes)}
            >
              {minutes} min
            </Button>
          ))}
        </div>
        <SleepTimerCustomForm onStart={onStart} />
      </PopoverContent>
    </Popover>
  );
}
