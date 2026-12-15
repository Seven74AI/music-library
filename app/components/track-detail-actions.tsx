import { Fragment, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";
import { AddToPlaylistMenu } from "#app/components/add-to-playlist-menu.tsx";
import { AddToRoomQueueAction } from "#app/components/party-room/add-to-room-queue-action.tsx";
import { BottomSheet } from "#app/components/ui/bottom-sheet.tsx";
import { Button } from "#app/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#app/components/ui/dropdown-menu.tsx";
import { Icon, type IconName } from "#app/components/ui/icon.tsx";
import { useIsMobile } from "#app/utils/use-mobile.ts";

type Playlist = ComponentProps<typeof AddToPlaylistMenu>["playlists"];

/**
 * Why Play is disabled: the track has no audio file yet, its audio is still being downloaded
 * by the archive worker, its download failed (`"unavailable"`, gh-805), or the listener cannot
 * reach its audio (not in their library or a playlist). `null` when Play works.
 */
export type PlayBlocked = null | "no-audio" | "processing" | "unavailable" | "no-access";

/** Blocks explained by a line the caller renders, not by this component. */
function isCallerExplained(playBlocked: PlayBlocked) {
  return playBlocked === "processing" || playBlocked === "unavailable";
}

type TrackDetailActionsProps = {
  track: { id: string; title: string };
  playlists: NonNullable<Playlist>;
  hasAudio: boolean;
  /** Set when Play is disabled for a reason the listener should see. */
  playBlocked?: PlayBlocked;
  /**
   * Id of the caller's line that explains a `"processing"` or `"unavailable"` block; Play is
   * described by it. This component renders no reason of its own for those two.
   */
  playBlockedDescriptionId?: string;
  canDownload: boolean;
  inLibrary: boolean;
  libraryPending: boolean;
  isLoadingNext: boolean;
  isDownloading: boolean;
  downloadLabel: string;
  /** Signed-in listener: karaoke and report actions. */
  signedIn: boolean;
  karaokeVersionId: string | null;
  /** The current karaoke version can be sung: ⋯ › Karaoke starts with Sing. */
  canSing?: boolean;
  /** Why it cannot be sung yet, when versions exist ("Draft", "No video"). */
  singBlockedReason?: string | null;
  /** A Sing request is in flight. */
  singPending?: boolean;
  onSing?: () => void;
  onPlay: () => void;
  onPlayNext: () => void;
  onAddToUpNext: () => void;
  onAddToQueue: () => void;
  onAddToLibrary: () => void;
  onDownload: () => Promise<unknown> | void;
  /**
   * Opens the report dialog. Called after the menu or sheet has started closing;
   * `fromSheet` tells the caller to wait for the sheet close animation.
   */
  onReportIssue: (fromSheet: boolean) => void;
};

type ActionItem =
  | {
      key: string;
      kind: "button";
      label: string;
      icon: IconName;
      spin?: boolean;
      disabled?: boolean;
      onSelect: () => void;
      /** Runs from the sheet; the sheet closes once it settles. */
      onSheetSelect?: () => Promise<unknown> | void;
    }
  | { key: string; kind: "link"; label: string; icon: IconName; to: string }
  /** Muted, non-interactive line (e.g. why Sing is missing). */
  | { key: string; kind: "note"; label: string }
  | { key: string; kind: "room-queue" };

type ActionGroup = { key: string; heading: string; items: ActionItem[] };

const SHEET_ROW = "h-[52px] w-full justify-start text-base";

/**
 * The action area in the track page header (#619, #732), in two tiers: a prominent Play, then a
 * lighter outline row beneath it. Mobile: full-width Play; Add to playlist and "More actions"
 * below, each opening a bottom sheet. Desktop: a wide Play; Add to playlist and ⋯ dropdowns and
 * Download below. ⋯ groups its actions as Queue / Save / Karaoke / Help on both sizes.
 */
export function TrackDetailActions(props: TrackDetailActionsProps) {
  const {
    track,
    playlists,
    hasAudio,
    playBlocked = null,
    playBlockedDescriptionId,
    canDownload,
    inLibrary,
    libraryPending,
    isLoadingNext,
    isDownloading,
    downloadLabel,
    onPlay,
    onDownload,
  } = props;
  const reasonId = useId();
  const isMobile = useIsMobile();
  const [actionsOpen, setActionsOpen] = useState(false);
  const [playlistsOpen, setPlaylistsOpen] = useState(false);
  const actionsOpenerRef = useRef<HTMLButtonElement | null>(null);
  const playlistsOpenerRef = useRef<HTMLButtonElement | null>(null);

  const groups = buildActionGroups(props, { includeDownload: isMobile });
  const showDownload = hasAudio && canDownload;

  const openActions = () => {
    setPlaylistsOpen(false);
    setActionsOpen(true);
  };
  const openPlaylists = () => {
    setActionsOpen(false);
    setPlaylistsOpen(true);
  };

  const playlistButton = (
    <Button
      ref={playlistsOpenerRef}
      type="button"
      variant="outline"
      className="h-11 min-w-0 flex-1 px-4 md:h-9 md:flex-none"
      onClick={isMobile ? openPlaylists : undefined}
    >
      <Icon name="plus" className="mr-2 h-4 w-4" />
      Add to playlist
    </Button>
  );

  const moreButton = (
    <Button
      ref={actionsOpenerRef}
      type="button"
      variant="outline"
      aria-label="More actions"
      className="h-11 w-11 shrink-0 p-0 md:h-9 md:w-9"
      onClick={isMobile ? openActions : undefined}
    >
      <Icon name="dots-horizontal" className="h-4 w-4" />
    </Button>
  );

  return (
    <>
      <div className="flex w-full flex-col gap-3" data-testid="track-detail-actions">
        {/* Tier 1: Play is the primary action. */}
        <Button
          type="button"
          onClick={onPlay}
          disabled={!hasAudio || isLoadingNext}
          aria-describedby={
            isCallerExplained(playBlocked ?? null)
              ? playBlockedDescriptionId
              : playBlocked
                ? reasonId
                : undefined
          }
          className="h-12 w-full text-base md:w-auto md:min-w-44 md:self-start md:px-8"
        >
          <Icon
            name={isLoadingNext ? "update" : "play"}
            className={`mr-2 h-5 w-5 ${isLoadingNext ? "animate-spin" : ""}`}
          />
          {isLoadingNext ? "Preparing…" : "Play"}
        </Button>
        {/* Tier 2: the lighter secondary row. */}
        <div
          className="flex flex-nowrap items-center gap-2"
          data-testid="track-detail-secondary-actions"
        >
          {isMobile ? (
            playlistButton
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>{playlistButton}</DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                <AddToPlaylistMenu
                  trackId={track.id}
                  trackTitle={track.title}
                  playlists={playlists}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {showDownload ? (
            <Button
              type="button"
              variant="outline"
              className="hidden md:inline-flex md:h-9"
              onClick={() => void onDownload()}
              disabled={isDownloading}
            >
              <Icon
                name={isDownloading ? "update" : "download"}
                className={`mr-2 h-4 w-4 ${isDownloading ? "animate-spin" : ""}`}
              />
              {downloadLabel}
            </Button>
          ) : null}
          {groups.length === 0 ? null : isMobile ? (
            moreButton
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>{moreButton}</DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {groups.map((group, index) => (
                  <Fragment key={group.key}>
                    {index > 0 ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        {group.heading}
                      </DropdownMenuLabel>
                      {group.items.map((item) => (
                        <DropdownItem key={item.key} item={item} trackId={track.id} />
                      ))}
                    </DropdownMenuGroup>
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {playBlocked && !isCallerExplained(playBlocked) ? (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 md:justify-start">
          <p id={reasonId} className="text-sm text-muted-foreground">
            {playBlocked === "no-access"
              ? "Add it to your library to play it."
              : "No audio for this track yet."}
          </p>
          {playBlocked === "no-access" ? (
            // The add is optimistic: keep "Adding…" until it settles, then drop the offer.
            inLibrary && !libraryPending ? null : (
              <Button
                type="button"
                variant="link"
                className="h-11 px-2 md:h-9"
                disabled={libraryPending}
                onClick={props.onAddToLibrary}
              >
                {libraryPending ? "Adding…" : "Add to library"}
              </Button>
            )
          ) : (
            <Button
              type="button"
              variant="link"
              className="h-11 px-2 md:h-9"
              onClick={() => props.onReportIssue(false)}
            >
              Report issue
            </Button>
          )}
        </div>
      ) : null}

      {isMobile ? (
        <>
          <BottomSheet
            open={actionsOpen}
            onOpenChange={setActionsOpen}
            title="Track actions"
            header={<span>{track.title}</span>}
            returnFocusRef={actionsOpenerRef}
            data-testid="track-detail-actions-sheet"
          >
            <div className="space-y-3">
              {groups.map((group) => (
                <SheetGroup key={group.key} heading={group.heading}>
                  {group.items.map((item) => (
                    <SheetItem
                      key={item.key}
                      item={item}
                      trackId={track.id}
                      close={() => setActionsOpen(false)}
                    />
                  ))}
                </SheetGroup>
              ))}
            </div>
          </BottomSheet>
          <BottomSheet
            open={playlistsOpen}
            onOpenChange={setPlaylistsOpen}
            title="Add to playlist"
            header={<span>Add to playlist</span>}
            returnFocusRef={playlistsOpenerRef}
            className="h-[60vh]"
            data-testid="track-detail-playlist-sheet"
          >
            <AddToPlaylistMenu
              variant="sheet"
              constrainHeight
              trackId={track.id}
              trackTitle={track.title}
              playlists={playlists}
              onSuccess={() => setPlaylistsOpen(false)}
            />
          </BottomSheet>
        </>
      ) : null}
    </>
  );
}

/** The ⋯ groups, empty ones dropped. Download is listed only where the row hides it (mobile). */
export function buildActionGroups(
  props: TrackDetailActionsProps,
  { includeDownload }: { includeDownload: boolean },
): ActionGroup[] {
  const {
    track,
    hasAudio,
    canDownload,
    inLibrary,
    libraryPending,
    isDownloading,
    downloadLabel,
    signedIn,
    karaokeVersionId,
    canSing = false,
    singBlockedReason = null,
    singPending = false,
    onSing,
  } = props;

  const queue: ActionItem[] = hasAudio
    ? [
        {
          key: "play-next",
          kind: "button",
          label: "Play next",
          icon: "arrow-right",
          onSelect: props.onPlayNext,
        },
        {
          key: "up-next",
          kind: "button",
          label: "Add to up next",
          icon: "list-bullet",
          onSelect: props.onAddToUpNext,
        },
        {
          key: "queue",
          kind: "button",
          label: "Add to queue",
          icon: "plus",
          onSelect: props.onAddToQueue,
        },
        { key: "room-queue", kind: "room-queue" },
      ]
    : [];

  const save: ActionItem[] = [];
  if (!inLibrary) {
    save.push({
      key: "library",
      kind: "button",
      label: libraryPending ? "Adding…" : "Add to library",
      icon: "plus",
      disabled: libraryPending,
      onSelect: props.onAddToLibrary,
    });
  }
  if (includeDownload && hasAudio && canDownload) {
    save.push({
      key: "download",
      kind: "button",
      label: downloadLabel,
      icon: isDownloading ? "update" : "download",
      spin: isDownloading,
      disabled: isDownloading,
      onSelect: () => void props.onDownload(),
      onSheetSelect: props.onDownload,
    });
  }

  const karaoke: ActionItem[] = [];
  if (signedIn && canSing && onSing) {
    karaoke.push({
      key: "sing",
      kind: "button",
      label: singPending ? "Starting…" : "Sing",
      icon: "microphone",
      disabled: singPending,
      onSelect: onSing,
    });
  } else if (signedIn && karaokeVersionId && singBlockedReason) {
    karaoke.push({
      key: "sing-blocked",
      kind: "note",
      label: `Can't sing yet: ${singBlockedReason}`,
    });
  }
  if (signedIn && karaokeVersionId) {
    karaoke.push({
      key: "edit-karaoke",
      kind: "link",
      label: "Edit karaoke",
      icon: "pencil-1",
      to: `/library/${track.id}/karaoke/${karaokeVersionId}`,
    });
  }
  if (signedIn) {
    karaoke.push({
      key: "new-karaoke",
      kind: "link",
      label: "New karaoke version",
      icon: "plus",
      to: `/library/${track.id}/karaoke/new`,
    });
  }

  // The source link lives in the page's "Available as" badges, not here (#623).
  const help: ActionItem[] = [];
  if (signedIn) {
    help.push({
      key: "report",
      kind: "button",
      label: "Report issue",
      icon: "question-mark-circled",
      onSelect: () => props.onReportIssue(false),
      onSheetSelect: () => props.onReportIssue(true),
    });
  }

  return [
    { key: "queue", heading: "Queue", items: queue },
    { key: "save", heading: "Save", items: save },
    { key: "karaoke", heading: "Karaoke", items: karaoke },
    { key: "help", heading: "Help", items: help },
  ].filter((group) => group.items.length > 0);
}

function DropdownItem({ item, trackId }: { item: ActionItem; trackId: string }) {
  switch (item.kind) {
    case "room-queue":
      return <AddToRoomQueueAction trackId={trackId} variant="dropdown" />;
    case "note":
      return <p className="px-2 py-1.5 text-sm text-muted-foreground">{item.label}</p>;
    case "link":
      return (
        <DropdownMenuItem asChild>
          <Link to={item.to}>
            <Icon name={item.icon} className="mr-2 h-4 w-4" />
            {item.label}
          </Link>
        </DropdownMenuItem>
      );
    case "button":
      return (
        <DropdownMenuItem disabled={item.disabled} onClick={item.onSelect}>
          <Icon name={item.icon} className={`mr-2 h-4 w-4 ${item.spin ? "animate-spin" : ""}`} />
          {item.label}
        </DropdownMenuItem>
      );
  }
}

function SheetGroup({ heading, children }: { heading: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId}>
      <h3 id={headingId} className="px-4 pb-1 pt-2 text-xs font-medium text-muted-foreground">
        {heading}
      </h3>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function SheetItem({
  item,
  trackId,
  close,
}: {
  item: ActionItem;
  trackId: string;
  close: () => void;
}) {
  switch (item.kind) {
    case "room-queue":
      return <AddToRoomQueueAction trackId={trackId} variant="sheet" onDone={close} />;
    case "note":
      return <p className="px-4 py-2 text-sm text-muted-foreground">{item.label}</p>;
    case "link":
      // Navigation unmounts the page and the sheet with it.
      return (
        <Button variant="ghost" className={SHEET_ROW} asChild>
          <Link to={item.to}>
            <Icon name={item.icon} className="mr-3 h-5 w-5" />
            {item.label}
          </Link>
        </Button>
      );
    case "button":
      return (
        <Button
          type="button"
          variant="ghost"
          className={SHEET_ROW}
          disabled={item.disabled}
          onClick={() => {
            if (item.onSheetSelect) {
              // Download: wait for it to settle. Report issue: close first, then the
              // caller opens the dialog once the sheet has animated out.
              const result = item.onSheetSelect();
              if (result instanceof Promise) {
                void result.finally(close);
              } else {
                close();
              }
              return;
            }
            item.onSelect();
            close();
          }}
        >
          <Icon name={item.icon} className={`mr-3 h-5 w-5 ${item.spin ? "animate-spin" : ""}`} />
          {item.label}
        </Button>
      );
  }
}
