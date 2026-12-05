import { coverImageUrl, trackThumbnailPixelSizes } from "#app/utils/cover-image-url.ts";
import { DEFAULT_QUOTA_HEADROOM_BYTES, OFFLINE_COVERS_STORE } from "./types.ts";
import { openOfflineDatabase } from "./offline-database.client.ts";

const coverUrlCache = new Map<string, string>();

/** Object keys whose cover is cached, or being cached, this session. */
const backgroundCoverKeys = new Set<string>();

/** After a network failure, skip probes until this time so a long list does not fire a fetch per row. */
const NETWORK_PROBE_BACKOFF_MS = 15_000;
let networkProbeBlockedUntil = 0;
/** Resolves whether the network answered (any response); shared by concurrent probes. */
let pendingNetworkProbe: Promise<boolean> | null = null;

export async function cacheCoverImage(objectKey: string, bytes: ArrayBuffer) {
  const db = await openOfflineDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_COVERS_STORE, "readwrite");
      const store = tx.objectStore(OFFLINE_COVERS_STORE);
      store.put({ objectKey, bytes, mimeType: "image/webp" });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("cover cache write failed"));
    });
  } finally {
    db.close();
  }
}

export async function readCachedCoverBlob(objectKey: string): Promise<Blob | null> {
  const db = await openOfflineDatabase();
  try {
    const record = await new Promise<{ bytes: ArrayBuffer; mimeType: string } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(OFFLINE_COVERS_STORE, "readonly");
        const request = tx.objectStore(OFFLINE_COVERS_STORE).get(objectKey);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("cover cache read failed"));
      },
    );

    if (!record?.bytes) return null;
    return new Blob([record.bytes], { type: record.mimeType || "image/webp" });
  } finally {
    db.close();
  }
}

export async function resolveCachedCoverUrl(objectKey: string): Promise<string | null> {
  const cached = coverUrlCache.get(objectKey);
  if (cached) return cached;

  const blob = await readCachedCoverBlob(objectKey);
  if (!blob) return null;

  const url = URL.createObjectURL(blob);
  coverUrlCache.set(objectKey, url);
  return url;
}

export function revokeCachedCoverUrl(objectKey: string) {
  const existing = coverUrlCache.get(objectKey);
  if (!existing) return;
  URL.revokeObjectURL(existing);
  coverUrlCache.delete(objectKey);
}

export async function deleteCachedCover(objectKey: string) {
  revokeCachedCoverUrl(objectKey);
  backgroundCoverKeys.delete(objectKey);
  const db = await openOfflineDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_COVERS_STORE, "readwrite");
      tx.objectStore(OFFLINE_COVERS_STORE).delete(objectKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("cover cache delete failed"));
    });
  } finally {
    db.close();
  }
}

async function hasCachedCover(objectKey: string): Promise<boolean> {
  const db = await openOfflineDatabase();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_COVERS_STORE, "readonly");
      const request = tx.objectStore(OFFLINE_COVERS_STORE).count(objectKey);
      request.onsuccess = () => resolve(request.result > 0);
      request.onerror = () => reject(request.error ?? new Error("cover cache read failed"));
    });
  } finally {
    db.close();
  }
}

async function hasCoverHeadroom(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return true;
  const { usage = 0, quota } = await navigator.storage.estimate();
  if (!quota) return true;
  return quota - usage >= DEFAULT_QUOTA_HEADROOM_BYTES;
}

async function cacheCover(objectKey: string): Promise<boolean> {
  if (await hasCachedCover(objectKey)) return true;
  if (!(await hasCoverHeadroom())) return false;

  const response = await fetch(coverImageUrl(objectKey, trackThumbnailPixelSizes.sm), {
    credentials: "same-origin",
  });
  if (!response.ok) return false;
  await cacheCoverImage(objectKey, await response.arrayBuffer());
  return true;
}

/**
 * Best-effort, fire-and-forget: store a track cover in IndexedDB so it shows offline
 * without the audio being downloaded. Caches one canonical size per object key, once
 * per session, and only while the storage headroom rule allows. Never rejects.
 */
export async function cacheCoverInBackground(objectKey: string): Promise<void> {
  if (!objectKey || backgroundCoverKeys.has(objectKey)) return;
  backgroundCoverKeys.add(objectKey);

  let cached = false;
  try {
    cached = await cacheCover(objectKey);
  } catch {
    cached = false;
  }
  // Leave failed or skipped keys retryable on a later render.
  if (!cached) backgroundCoverKeys.delete(objectKey);
}

/**
 * Check whether the network can serve a cover even though the browser reports offline
 * (`navigator.onLine` can be falsely `false`). Resolves `true` on an `ok` response and
 * `false` otherwise. Concurrent callers share one pending probe: they wait for it and
 * resolve `false` without fetching if it hit a network error. After a network failure,
 * further probes resolve `false` without fetching for a short backoff. Never rejects.
 */
export async function probeNetworkCover(url: string): Promise<boolean> {
  if (!url) return false;
  if (pendingNetworkProbe && !(await pendingNetworkProbe)) return false;
  if (Date.now() < networkProbeBlockedUntil) return false;

  const attempt = Promise.resolve()
    .then(() => fetch(url, { credentials: "same-origin" }))
    .then(
      (response) => ({ reachable: true, ok: response.ok }),
      () => {
        networkProbeBlockedUntil = Date.now() + NETWORK_PROBE_BACKOFF_MS;
        return { reachable: false, ok: false };
      },
    );

  if (!pendingNetworkProbe) {
    const reachable = attempt.then((result) => result.reachable);
    pendingNetworkProbe = reachable;
    void reachable.then(() => {
      if (pendingNetworkProbe === reachable) pendingNetworkProbe = null;
    });
  }

  return (await attempt).ok;
}
