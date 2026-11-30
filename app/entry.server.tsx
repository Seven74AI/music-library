import crypto from "node:crypto";
import { PassThrough } from "node:stream";
import { createReadableStreamFromReadable } from "@react-router/node";
import * as Sentry from "@sentry/react-router";
import { isbot } from "isbot";
import { renderToPipeableStream } from "react-dom/server";
import { ServerRouter, type HandleDocumentRequestFunction } from "react-router";
import { createCSP } from "./utils/csp.server.ts";
import { getEnv, init } from "./utils/env.server.ts";
import { getInstanceInfo } from "./utils/litefs.server.ts";
import { NonceProvider } from "./utils/nonce-provider.ts";
import { getServerAppContext } from "./utils/router-context.server.ts";
import {
  drainInProcessJobStoppers,
  registerInProcessJobStopper,
} from "./utils/in-process-job-registry.server.ts";
import { makeTimings } from "./utils/timing.server.ts";

export const streamTimeout = 5000;

init();
globalThis.__drainInProcessJobStoppers = drainInProcessJobStoppers;
global.ENV = getEnv();

// Start the audio-archive worker if enabled.
// Runs as an in-process setInterval per ADR-011 — only on the LiteFS primary instance.
if (process.env.AUDIO_ARCHIVE_ENABLED === "true") {
  const intervalMs = Number(process.env.AUDIO_ARCHIVE_INTERVAL_MS) || 120_000;
  void import("./features/audio-archive/worker.server.ts").then(
    ({ startAudioArchiveWorker, stopAudioArchiveWorker }) => {
      registerInProcessJobStopper("audio-archive", stopAudioArchiveWorker);
      startAudioArchiveWorker(intervalMs);
    },
  );
}

// Karaoke generation reconciler (poll fallback; webhook is primary). Primary only.
if (process.env.KARAOKE_GENERATION_ENABLED === "true") {
  const intervalMs = Math.max(
    5_000,
    Number(process.env.KARAOKE_GENERATION_INTERVAL_MS) || 60_000,
  );
  void import("./features/karaoke-generation/reconciler.server.ts").then(
    ({ startKaraokeReconciler, stopKaraokeReconciler }) => {
      registerInProcessJobStopper("karaoke-reconciler", stopKaraokeReconciler);
      startKaraokeReconciler(intervalMs);
    },
  );
}

// Start SQLite backup scheduler when BACKUP_BUCKET_NAME is set (ADR-029).
if (process.env.BACKUP_BUCKET_NAME) {
  void import("./features/db-backup/scheduler.server.ts").then(
    ({ startBackupScheduler, stopBackupScheduler }) => {
      registerInProcessJobStopper("db-backup", stopBackupScheduler);
      startBackupScheduler();
    },
  );
}

// Party Room empty-room TTL sweeper (ADR-030) — primary only, always on.
if (process.env.NODE_ENV !== "test") {
  void import("./features/party-room/empty-room-sweeper.server.ts").then(
    ({ startEmptyRoomSweeper, stopEmptyRoomSweeper }) => {
      registerInProcessJobStopper("party-empty-room", stopEmptyRoomSweeper);
      startEmptyRoomSweeper();
    },
  );
}

// Review-queue quality check (system detection). Daily at 02:00 UTC on the
// LiteFS primary — same in-process interval as the other background jobs.
if (process.env.NODE_ENV !== "test") {
  void import("./utils/quality-check.server.ts").then(
    ({ scheduleQualityCheck, stopQualityCheckScheduler }) => {
      registerInProcessJobStopper("quality-check", stopQualityCheckScheduler);
      scheduleQualityCheck();
    },
  );
}

// Duplicate-detection cache refresh (ADR-034). Daily at 02:00 UTC on the primary.
if (process.env.NODE_ENV !== "test") {
  void import("./utils/duplicate-detection-scheduler.server.ts").then(
    ({ scheduleDuplicateDetection, stopDuplicateDetectionScheduler }) => {
      registerInProcessJobStopper("duplicate-detection", stopDuplicateDetectionScheduler);
      scheduleDuplicateDetection();
    },
  );
}

// On-repeat snapshots for the previous UTC month (ADR-024). 1st at 02:00 UTC on the primary.
if (process.env.NODE_ENV !== "test") {
  void import("./features/on-repeat-snapshots/scheduler.server.ts").then(
    ({ scheduleOnRepeatSnapshots, stopOnRepeatSnapshotScheduler }) => {
      registerInProcessJobStopper("on-repeat-snapshots", stopOnRepeatSnapshotScheduler);
      scheduleOnRepeatSnapshots();
    },
  );
}

// Security-event retention: drop non-perpetual rows older than 90 days.
if (process.env.NODE_ENV !== "test") {
  void import("./features/security/retention-sweeper.server.ts").then(
    ({ startSecurityEventSweeper, stopSecurityEventSweeper }) => {
      registerInProcessJobStopper("security-retention", stopSecurityEventSweeper);
      startSecurityEventSweeper();
    },
  );
}

// Playlist retention: hard-delete soft-deleted playlists after 7 days.
if (process.env.NODE_ENV !== "test") {
  void import("./features/playlists/playlist-retention-sweeper.server.ts").then(
    ({ startPlaylistRetentionSweeper, stopPlaylistRetentionSweeper }) => {
      registerInProcessJobStopper("playlist-retention", stopPlaylistRetentionSweeper);
      startPlaylistRetentionSweeper();
    },
  );
}

// Upload-progress TTL sweeper: reclaim abandoned in-memory upload sessions so
// their audio buffers cannot accumulate without bound. No-op when the Redis
// backend is configured (EXPIRE handles TTL there). See ADR-038.
if (process.env.NODE_ENV !== "test") {
  void import("./features/upload-progress/progress-store.server.ts").then(
    ({ startUploadProgressSweeper, stopUploadProgressSweeper }) => {
      registerInProcessJobStopper("upload-progress", stopUploadProgressSweeper);
      startUploadProgressSweeper();
    },
  );
}

const MODE = process.env.NODE_ENV ?? "development";

type DocRequestArgs = Parameters<HandleDocumentRequestFunction>;

export default async function handleRequest(...args: DocRequestArgs) {
  const [request, responseStatusCode, responseHeaders, reactRouterContext, loadContext] = args;
  const { currentInstance, primaryInstance } = await getInstanceInfo();
  responseHeaders.set("fly-region", process.env.FLY_REGION ?? "unknown");
  responseHeaders.set("fly-app", process.env.FLY_APP_NAME ?? "unknown");
  responseHeaders.set("fly-primary-instance", primaryInstance);
  responseHeaders.set("fly-instance", currentInstance);

  if (process.env.NODE_ENV === "production") {
    responseHeaders.append("Document-Policy", "js-profiling");
  }

  const nonce = getServerAppContext(loadContext)?.nonce ?? crypto.randomBytes(16).toString("hex");

  const csp = createCSP(nonce, { isDev: MODE === "development" });
  if (process.env.MOCKS === "true") {
    responseHeaders.set("Content-Security-Policy-Report-Only", csp);
  } else {
    responseHeaders.set("Content-Security-Policy", csp);
  }

  const callbackName = isbot(request.headers.get("user-agent")) ? "onAllReady" : "onShellReady";

  return new Promise((resolve, reject) => {
    let didError = false;
    // NOTE: this timing will only include things that are rendered in the shell
    // and will not include suspended components and deferred loaders
    const timings = makeTimings("render", "renderToPipeableStream");

    const { pipe, abort } = renderToPipeableStream(
      <NonceProvider value={nonce}>
        <ServerRouter nonce={nonce} context={reactRouterContext} url={request.url} />
      </NonceProvider>,
      {
        [callbackName]: () => {
          const body = new PassThrough();
          responseHeaders.set("Content-Type", "text/html");
          // Never cache SSR HTML: a stale document references old chunk hashes
          // after a deploy and yields a blank page for returning users.
          responseHeaders.set("Cache-Control", "no-store");
          responseHeaders.append("Server-Timing", timings.toString());

          resolve(
            new Response(createReadableStreamFromReadable(body), {
              headers: responseHeaders,
              status: didError ? 500 : responseStatusCode,
            }),
          );
          pipe(body);
        },
        onShellError: (err: unknown) => {
          console.error("SSR shell error:", err);
          Sentry.captureException(err);
          reject(err);
        },
        onError: (error: unknown) => {
          didError = true;
          console.error("SSR streaming error:", error);
          Sentry.captureException(error);
        },
        nonce,
      },
    );

    setTimeout(abort, streamTimeout + 5000);
  });
}

export async function handleDataRequest(response: Response) {
  const { currentInstance, primaryInstance } = await getInstanceInfo();
  response.headers.set("fly-region", process.env.FLY_REGION ?? "unknown");
  response.headers.set("fly-app", process.env.FLY_APP_NAME ?? "unknown");
  response.headers.set("fly-primary-instance", primaryInstance);
  response.headers.set("fly-instance", currentInstance);

  return response;
}

export const handleError = Sentry.createSentryHandleError({
  // React Router may log the error to console as well, we handle it ourselves
  logErrors: false,
});

// Auto-instruments all server loaders, actions, middleware, and lazy route loading.
export const instrumentations = [Sentry.createSentryServerInstrumentation()];
