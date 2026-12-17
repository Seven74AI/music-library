import { useFetcher } from "react-router";
import { useEffect, useRef, useState } from "react";
import { CommentDialog } from "#app/components/track-details-dialog/comment-dialog";
import { Button } from "#app/components/ui/button";
import { Icon } from "#app/components/ui/icon";
import { displayedChange, type HistoryLabel } from "#app/utils/history-display.ts";

export interface HistoryEntry {
  id: string;
  editedAt: string;
  editedBy: {
    id: string;
    username: string;
    name: string | null;
  };
  comment: string | null;
  /** Track editor › Video: this row records a video change, not a metadata edit. */
  videoChange?: "attached" | "replaced" | "removed" | null;
  /** Track editor › Cover: this row records a cover change; Restore puts the earlier cover back. */
  coverChange?: "attached" | "replaced" | "removed" | null;
  changes: Record<
    string,
    {
      from: string | number | null;
      to: string | number | null;
    }
  >;
  labels?: Record<string, HistoryLabel>;
}

const VIDEO_CHANGE_LABELS = {
  attached: "Video attached",
  replaced: "Video replaced",
  removed: "Video removed",
} as const;

const COVER_CHANGE_LABELS = {
  attached: "Cover attached",
  replaced: "Cover replaced",
  removed: "Cover removed",
} as const;

/** Label of a video or cover row; null for a metadata edit. */
function changeLabel(entry: HistoryEntry): string | null {
  if (entry.videoChange) return VIDEO_CHANGE_LABELS[entry.videoChange];
  if (entry.coverChange) return COVER_CHANGE_LABELS[entry.coverChange];
  return null;
}

/**
 * Video rows have no Restore. A cover row restores only the cover, so even the
 * newest one has Restore (it undoes that change); a metadata edit's Restore is
 * hidden on the newest row, where it would be a no-op.
 */
function canRestore(entry: HistoryEntry, index: number): boolean {
  if (entry.videoChange) return false;
  if (entry.coverChange) return true;
  return index > 0;
}

export type HistoryEntityType = "tracks" | "albums" | "artists";

export interface HistoryListProps {
  entityType: HistoryEntityType;
  entityId: string;
  /** Human-readable labels for each change field. */
  fieldNames: Record<string, string>;
  onRestore: (editId: string, comment: string | null) => void;
}

/**
 * Shared edit-history list for track / album / artist metadata.
 *
 * Fetches history on mount (guarding against stale/failed loads via seen-data
 * refs), renders each entry with its field changes, and drives the restore
 * CommentDialog. Restoring the latest metadata entry (index 0) is hidden as a
 * no-op; cover rows can always be restored.
 */
export function HistoryList({ entityType, entityId, fieldNames, onRestore }: HistoryListProps) {
  const fetcher = useFetcher<{ history: HistoryEntry[] }>();
  const [showRestoreDialog, setShowRestoreDialog] = useState(false);
  const [selectedEditId, setSelectedEditId] = useState<string | null>(null);
  const [seenEntityId, setSeenEntityId] = useState(entityId);
  const requestedEntityId = useRef<string | null>(null);
  const loadedEntityId = useRef<string | null>(null);
  const seenData = useRef<unknown>(undefined);

  if (seenEntityId !== entityId) {
    setSeenEntityId(entityId);
    setShowRestoreDialog(false);
    setSelectedEditId(null);
  }

  if (fetcher.data !== seenData.current) {
    seenData.current = fetcher.data;
    if (fetcher.data && requestedEntityId.current) {
      loadedEntityId.current = requestedEntityId.current;
    }
  }

  const matchesEntity = loadedEntityId.current === entityId && fetcher.data != null;
  const history = matchesEntity ? (fetcher.data?.history ?? []) : [];
  const isLoading = !matchesEntity;

  useEffect(() => {
    if (fetcher.state !== "idle") return;
    if (loadedEntityId.current === entityId && fetcher.data) {
      requestedEntityId.current = null;
      return;
    }
    // A failed load leaves the previous payload in place. Don't retry it forever.
    if (requestedEntityId.current === entityId) return;
    requestedEntityId.current = entityId;
    fetcher.load(`/api/metadata/${entityType}/${encodeURIComponent(entityId)}/history`);
  }, [fetcher, entityType, entityId]);

  const handleRestoreClick = (editId: string) => {
    setSelectedEditId(editId);
    setShowRestoreDialog(true);
  };

  const handleRestoreConfirm = (comment: string | null) => {
    if (selectedEditId && comment) {
      onRestore(selectedEditId, comment);
      setShowRestoreDialog(false);
      setSelectedEditId(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Icon name="update" className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (history.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">No edit history yet</div>
    );
  }

  return (
    <>
      <div className="space-y-4">
        {history.map((entry, index) => (
          <div
            key={entry.id}
            className="rounded-lg border p-4 transition-colors hover:bg-accent/50"
          >
            <div className="flex items-start justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm">
                    {entry.editedBy.name || entry.editedBy.username}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(entry.editedAt).toLocaleString()}
                  </span>
                </div>
                {changeLabel(entry) ? (
                  <div className="text-sm">
                    <span className="font-medium">{changeLabel(entry)}</span>
                    {entry.comment && (
                      <span className="ml-2 text-muted-foreground">{entry.comment}</span>
                    )}
                  </div>
                ) : (
                  entry.comment && (
                    <div className="text-sm text-muted-foreground italic">
                      &quot;{entry.comment}&quot;
                    </div>
                  )
                )}
              </div>
              {canRestore(entry, index) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleRestoreClick(entry.id)}
                >
                  <Icon name="reset" className="mr-2 h-4 w-4" />
                  Restore
                </Button>
              )}
            </div>

            <div className="mt-3 space-y-1">
              {Object.entries(entry.changes).map(([field, change]) => {
                const shown = displayedChange(field, change, entry.labels?.[field]);
                return (
                  <div key={field} className="text-xs">
                    <span className="font-medium">{fieldNames[field] || field}:</span>
                    <span className="text-muted-foreground ml-2">
                      {shown.from} → {shown.to}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {showRestoreDialog && (
        <CommentDialog
          open={showRestoreDialog}
          onOpenChange={setShowRestoreDialog}
          onSubmit={handleRestoreConfirm}
          title="Restore Version"
          description="Please explain why you're restoring this version. This comment is required."
          required={true}
        />
      )}
    </>
  );
}
