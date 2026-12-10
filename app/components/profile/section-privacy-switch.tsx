import { useCallback, useEffect, useId, useRef } from "react";
import { useFetcher } from "react-router";
import { Switch } from "#app/components/ui/switch.tsx";
import { ToastAction } from "#app/components/ui/toast.tsx";
import { toast } from "#app/components/ui/use-toast.ts";
import { cn } from "#app/utils/misc.tsx";
import { PROFILE_SECTIONS, type ProfilePrivacyField } from "#app/utils/profile-privacy.ts";

/** The settings route's index action owns the `privacy-update` intent. */
const PRIVACY_ACTION = "/settings/profile?index";
/** Toast with an action stays until dismissed or this long (EXPERIENCE.md > Toast). */
const ACTION_TOAST_MS = 8000;
const PLAIN_TOAST_MS = 5000;

type PrivacyResult = { result?: { status?: string } };

/**
 * One section's privacy switch on the owner's profile. It saves at once through the settings
 * `privacy-update` intent. The fetcher is keyed by field, so both copies of a section (the
 * Listening row and rail) show the same optimistic value; only the copy that submitted
 * shows the toast. A failed save falls back to `saved` and offers Retry.
 */
export function useSectionPrivacy(field: ProfilePrivacyField, saved: boolean) {
  const fetcher = useFetcher<PrivacyResult>({ key: `profile-privacy-${field}` });
  const submitted = useRef<boolean | null>(null);

  const pending =
    fetcher.formData?.get("section") === field ? fetcher.formData.get("visible") === "on" : null;
  const checked = pending ?? saved;

  const { submit } = fetcher;
  const setVisible = useCallback(
    (visible: boolean) => {
      submitted.current = visible;
      const body = new FormData();
      body.set("intent", "privacy-update");
      body.set("section", field);
      if (visible) body.set("visible", "on");
      void submit(body, { method: "POST", action: PRIVACY_ACTION });
    },
    [field, submit],
  );

  // Retry is clicked from a toast, after this render: always call the latest submit.
  const retry = useRef(setVisible);
  retry.current = setVisible;

  useEffect(() => {
    if (fetcher.state !== "idle" || submitted.current === null) return;
    const visible = submitted.current;
    submitted.current = null;
    if (fetcher.data?.result?.status === "success") {
      toast({
        description: visible ? "Visible to visitors." : "Hidden from visitors.",
        variant: "success",
        duration: PLAIN_TOAST_MS,
      });
      return;
    }
    toast({
      description: "Couldn't save. Try again.",
      variant: "error",
      duration: ACTION_TOAST_MS,
      action: (
        <ToastAction altText="Retry saving the switch" onClick={() => retry.current(visible)}>
          Retry
        </ToastAction>
      ),
    });
  }, [fetcher.state, fetcher.data]);

  return { checked, setVisible };
}

/**
 * Radix `role="switch"` named "Show {section} to visitors", with its state as text beside
 * it. The row and an invisible layer around the switch give a 44 px touch area.
 */
export function SectionPrivacySwitch({
  field,
  saved,
  className,
}: {
  field: ProfilePrivacyField;
  saved: boolean;
  className?: string;
}) {
  const id = useId();
  const { checked, setVisible } = useSectionPrivacy(field, saved);
  return (
    <div className={cn("flex min-h-11 shrink-0 items-center gap-2", className)}>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={setVisible}
        aria-label={`Show ${PROFILE_SECTIONS[field].label.toLowerCase()} to visitors`}
        className="relative after:absolute after:-inset-3 after:content-['']"
      />
      <label htmlFor={id} className="cursor-pointer text-sm text-muted-foreground">
        {checked ? "Visible to visitors" : "Hidden from visitors"}
      </label>
    </div>
  );
}
