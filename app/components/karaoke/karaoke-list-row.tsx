import { useEffect, useRef, useState } from "react";
import { Link, useFetcher, useNavigate } from "react-router";
import { TrackThumbnail } from "#app/components/track-thumbnail.tsx";
import { BottomSheet } from "#app/components/ui/bottom-sheet.tsx";
import { Button } from "#app/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#app/components/ui/dropdown-menu.tsx";
import { Icon, type IconName } from "#app/components/ui/icon.tsx";

/** One row of the karaoke list (`/karaoke`), as the route loader shapes it. */
export type KaraokeListItem = {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  coverImage: { objectKey: string } | null;
  languageLabel: string | null;
  /** "Ready", or why the current version cannot be sung ("No karaoke yet", "Draft", "No video"). */
  badge: string;
  canStart: boolean;
  /** Current version, else the latest version, else null (no versions at all). */
  editorVersionId: string | null;
};

type RowAction = { label: string; to: string; icon: IconName };

function rowActions(item: KaraokeListItem): RowAction[] {
  const actions: RowAction[] = [];
  if (item.editorVersionId) {
    actions.push({
      label: "Edit karaoke",
      to: `/library/${item.trackId}/karaoke/${item.editorVersionId}`,
      icon: "pencil-1",
    });
  }
  actions.push(
    { label: "New karaoke version", to: `/library/${item.trackId}/karaoke/new`, icon: "plus" },
    { label: "Open track", to: `/library/${item.trackId}`, icon: "arrow-right" },
  );
  return actions;
}

/** Posts to the start-room resource and opens the new room, like the old Start room. */
function SingButton({
  item,
  describedBy,
  onError,
}: {
  item: KaraokeListItem;
  /** The visible reason a disabled Sing points at. */
  describedBy: string;
  onError: (message: string | null) => void;
}) {
  const fetcher = useFetcher<{ success: boolean; code?: string; error?: string }>();
  const navigate = useNavigate();
  const code = fetcher.data?.success ? fetcher.data.code : undefined;
  const error = fetcher.data && !fetcher.data.success ? (fetcher.data.error ?? null) : null;
  useEffect(() => {
    if (code) void navigate(`/rooms/${code}`);
  }, [code, navigate]);
  useEffect(() => {
    onError(error ? "Couldn't start singing. Try again." : null);
  }, [error, onError]);
  return (
    <fetcher.Form method="POST" action="/resources/karaoke/start-room" className="shrink-0">
      <input type="hidden" name="trackId" value={item.trackId} />
      <Button
        type="submit"
        className="h-11 gap-1.5 px-3"
        disabled={!item.canStart || fetcher.state !== "idle"}
        aria-label={`Sing ${item.title}`}
        aria-describedby={item.canStart ? undefined : describedBy}
      >
        <Icon name="microphone" className="h-4 w-4" />
        Sing
      </Button>
    </fetcher.Form>
  );
}

function MoreActions({ item, isMobile }: { item: KaraokeListItem; isMobile: boolean }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const actions = rowActions(item);
  const label = `More actions for ${item.title}`;
  const trigger = (
    <Button
      ref={triggerRef}
      variant="ghost"
      className="h-11 w-11 shrink-0 p-0"
      aria-label={label}
      onClick={isMobile ? () => setOpen(true) : undefined}
    >
      <Icon name="dots-horizontal" className="h-5 w-5" />
    </Button>
  );

  if (isMobile) {
    return (
      <>
        {trigger}
        <BottomSheet
          open={open}
          onOpenChange={setOpen}
          title={`Karaoke actions: ${item.title}`}
          returnFocusRef={triggerRef}
          data-testid="karaoke-actions-sheet"
          header={<span className="line-clamp-2 break-words">{item.title}</span>}
        >
          <ul className="space-y-1">
            {actions.map((action) => (
              <li key={action.label}>
                <Link
                  to={action.to}
                  className="flex h-[52px] w-full items-center gap-3 rounded-md px-4 text-base hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setOpen(false)}
                >
                  <Icon name={action.icon} className="h-5 w-5" />
                  {action.label}
                </Link>
              </li>
            ))}
          </ul>
        </BottomSheet>
      </>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem key={action.label} asChild className="min-h-11">
            <Link to={action.to}>
              <Icon name={action.icon} className="h-4 w-4" />
              {action.label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A karaoke list row: cover, title (two lines at most), artist · language, a neutral
 * status pill, Sing and ⋯. The pill doubles as the reason a disabled Sing points at.
 */
export function KaraokeListRow({ item, isMobile }: { item: KaraokeListItem; isMobile: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const badgeId = `karaoke-badge-${item.id}`;
  const meta = [item.artist, item.languageLabel].filter(Boolean).join(" · ");
  return (
    <li className="rounded-md hover:bg-muted/50">
      {/* Phone: the title spans the row above the actions so two lines hold ~40 characters. */}
      <div className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-1 py-2 sm:gap-x-3">
        <TrackThumbnail
          title={item.title}
          artist={item.artist}
          coverImage={item.coverImage}
          alt=""
          size="sm"
          className="col-start-1 row-span-2 row-start-1 shrink-0"
        />
        <Link
          to={`/library/${item.trackId}`}
          className="col-span-2 col-start-2 row-start-1 line-clamp-2 break-words font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:col-span-1"
          data-testid="karaoke-row-title"
        >
          {item.title}
        </Link>
        <div className="col-start-2 row-start-2 flex min-w-0 items-center gap-2">
          <span
            id={badgeId}
            className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
          >
            {item.badge}
          </span>
          <span className="truncate text-sm text-muted-foreground">{meta}</span>
        </div>
        <div className="col-start-3 row-start-2 flex items-center gap-1 sm:row-span-2 sm:row-start-1">
          <SingButton item={item} describedBy={badgeId} onError={setError} />
          <MoreActions item={item} isMobile={isMobile} />
        </div>
      </div>
      {error ? (
        <p role="alert" className="px-1 pb-2 text-right text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}
