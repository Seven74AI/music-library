<!-- This repository is built with the agent harness. -->
<div align="center">
  <h1 align="center"><a href="https://www.epicweb.dev/epic-stack">The Music Library 🎶</a></h1>
  <strong align="center">
    Store, share and play your music from everywhere.
  </strong>
</div>

## Prerequisites

- Node.js 22+
- npm
- Fly.io CLI
- Git
- ffmpeg (for audio archiving — already in Dockerfile)
- yt-dlp (for YouTube audio downloads — already in Dockerfile)
- Chromaprint `fpcalc` (audio fingerprints for Similar audio — `libchromaprint-tools`, already in Dockerfile)

## Local Development Setup

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd music-library
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Set up environment variables**
   Create a `.env` file in the root directory with the following variables:

   ```bash
   # Required for local development
   SESSION_SECRET=your-session-secret-here
   HONEYPOT_SECRET=your-honeypot-secret-here
   IP_HASH_SALT=dev-ip-hash-salt-change-me
   SITE_URL=http://localhost:3000

   # YouTube Integration (optional for local dev)
   YOUTUBE_API_KEY=your-youtube-api-key
   GOOGLE_CLIENT_ID=your-google-client-id
   GOOGLE_CLIENT_SECRET=your-google-client-secret

   # Email (optional for local dev)
   RESEND_API_KEY=your-resend-api-key
   ```

4. **Set up the database**

   ```bash
   npm run setup
   ```

   To reset and reseed from scratch:

   ```bash
   npm run db:reset   # migrations + generate (runs seed if configured)
   npm run db:seed    # seed only
   ```

   **Local audio for playback testing**: place FLAC albums under `prisma/seed-data/audio/` (one folder per album). The seed script auto-imports them for the `kody` user when FLAC files are present. Set `SEED_AUDIO_TRACKS=false` to skip audio seeding.

   **Dev login** (after seed): `kody` / `kodylovesyou`

5. **Start the development server**

   ```bash
   # With mocks enabled (recommended for development)
   npm run dev

   # With YouTube mocks enabled
   npm run dev:youtube-mocks

   # Without mocks (requires real API keys)
   npm run dev:no-mocks
   ```

6. **Access the application**
   Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

- `npm run dev` - Start development server with mocks
- `npm run dev:youtube-mocks` - Start dev server with YouTube mocks
- `npm run dev:no-mocks` - Start dev server without mocks
- `npm run build` - Build for production
- `npm run start` - Start production server
- `npm run test` - Run unit tests
- `npm run test:e2e` - Run end-to-end tests
- `npm run test:e2e:dev` - Run E2E tests in UI mode
- `npm run lint` - Run ESLint
- `npm run typecheck` - Run TypeScript type checking
- `npm run validate` - Run all checks (tests, lint, typecheck)
- `npm run db:reset` - Reset database (migrations + generate)
- `npm run db:seed` - Run seed script

## Running tests

Unit tests run with Vitest; end-to-end tests run with Playwright. See [tests/README.md](./tests/README.md) for E2E patterns and fixtures.

```bash
# Unit tests (Vitest; add -- --run for a single non-watch run)
npm run test

# E2E tests (Playwright UI; `npm run test:e2e` is an alias for this)
npm run test:e2e:dev

# E2E tests headless (same as CI; runs `npm run build` first)
npm run test:e2e:run
```

## Production Deployment

### 1. Fly.io Setup

1. **Sign up for Fly.io**

   ```bash
   fly auth signup
   ```

2. **Create apps** (get app name from `fly.toml`)
   ```bash
   fly apps create [APP_NAME]
   fly apps create [APP_NAME]-staging
   ```

### 2. Environment Variables

Set the following secrets for both production and staging apps:

**Required secrets:**

- `SESSION_SECRET` - Session encryption key
- `IP_HASH_SALT` - Salt for hashing client IPs on security events
- `HONEYPOT_SECRET` - Form spam protection
- `RESEND_API_KEY` - Email service API key
- `SITE_URL` - Your production/staging URL
- `GOOGLE_CLIENT_ID` - Google OAuth client ID
- `GOOGLE_CLIENT_SECRET` - Google OAuth client secret
- `YOUTUBE_API_KEY` - YouTube Data API key

**Set secrets:**

```bash
# Generate random secrets
fly secrets set SESSION_SECRET=$(openssl rand -hex 32) HONEYPOT_SECRET=$(openssl rand -hex 32) IP_HASH_SALT=$(openssl rand -hex 32) --app [APP_NAME]
fly secrets set SESSION_SECRET=$(openssl rand -hex 32) HONEYPOT_SECRET=$(openssl rand -hex 32) IP_HASH_SALT=$(openssl rand -hex 32) --app [APP_NAME]-staging

# Set URLs
fly secrets set SITE_URL=https://your-domain.com --app [APP_NAME]
fly secrets set SITE_URL=https://your-staging-domain.com --app [APP_NAME]-staging

# Set API keys
fly secrets set GOOGLE_CLIENT_ID=your-client-id --app [APP_NAME]
fly secrets set GOOGLE_CLIENT_ID=your-client-id --app [APP_NAME]-staging

fly secrets set GOOGLE_CLIENT_SECRET=your-client-secret --app [APP_NAME]
fly secrets set GOOGLE_CLIENT_SECRET=your-client-secret --app [APP_NAME]-staging

fly secrets set YOUTUBE_API_KEY=your-youtube-key --app [APP_NAME]
fly secrets set YOUTUBE_API_KEY=your-youtube-key --app [APP_NAME]-staging

fly secrets set RESEND_API_KEY=your-resend-key --app [APP_NAME]
fly secrets set RESEND_API_KEY=your-resend-key --app [APP_NAME]-staging
```

### 3. Additional Configuration

**Prevent search engine indexing on staging:**

```bash
fly secrets set ALLOW_INDEXING=false --app [APP_NAME]-staging
```

### 4. Database Setup

**Create persistent volumes:**

```bash
# Production (2 volumes for redundancy)
fly volumes create data --region cdg --size 1 --count=2 --app [APP_NAME]

# Staging
fly volumes create data --region cdg --size 1 --app [APP_NAME]-staging
```

### 5. External Services

**Setup Consul for service discovery:**

```bash
fly consul attach --app [APP_NAME]
fly consul attach --app [APP_NAME]-staging
```

**Setup Tigris for file storage:**

```bash
fly storage create --app [APP_NAME]
fly storage create --app [APP_NAME]-staging
```

### 6. Deploy

```bash
# Deploy to production
fly deploy --app [APP_NAME]

# Deploy to staging
fly deploy --app [APP_NAME]-staging
```

## YouTube Playlist Integration

This music library application includes YouTube playlist integration features:

### Features

- **List YouTube Playlists**: View all your YouTube playlists in one place
- **Sync Playlists**: Connect your YouTube account and sync your playlists
- **Store Playlist Data**: Save synced playlist metadata in the server database (not device-local PWA storage)
- **Track Deleted Videos**: Preserve original titles and metadata when videos are deleted from YouTube
- **Track Removed Videos**: Automatically remove tracks that are no longer in YouTube playlists
- **Orphaned Track Confirmation**: When deleted videos can't be automatically matched, show candidate tracks for user confirmation
- **Sync Reporting**: View summary of deleted and removed tracks after each sync
- **Visual Indicators**: See which tracks have been deleted with clear visual indicators
- **Remove Playlists**: Remove playlists from your synced collection
- **OAuth Integration**: Secure authentication with YouTube using OAuth 2.0

### YouTube API Setup

To enable YouTube playlist features, you'll need to:

1. **Create a YouTube Data API project** in the [Google Cloud Console](https://console.cloud.google.com/)
2. **Enable the YouTube Data API v3**
3. **Create OAuth 2.0 credentials**
4. **Set up authorized redirect URIs:**
   - For local development: `http://localhost:3000/auth/callback/google`
   - For production: `https://your-domain.com/auth/callback/google`
   - For staging: `https://your-staging-domain.com/auth/callback/google`

### Environment Variables

Set the following environment variables (see Local Development Setup section above):

```bash
YOUTUBE_API_KEY=your_youtube_api_key
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
SITE_URL=http://localhost:3000  # or your production URL
```

### Usage

1. Navigate to `/music/services/youtube/playlists` in the application
2. Click "Connect YouTube Account" to authenticate
3. Your playlists will be automatically synced
4. Refresh any playlist to see a sync summary showing:
   - Tracks added to the playlist
   - Tracks deleted from YouTube (with original titles preserved)
   - Tracks removed from the playlist
5. If deleted videos can't be automatically matched, a confirmation dialog will appear:
   - Review candidate tracks that might match the deleted video
   - Choose to match to an existing track, create a new track, or skip
   - All matches must be confirmed before proceeding (all-or-nothing)
6. Deleted tracks are displayed with visual indicators and cannot be played
7. Manage your synced playlists from the interface

## PWA and device offline listening

Music Library is a **Progressive Web App** — installable on iOS Safari and Android Chrome for standalone, mobile-first listening. This is separate from **server-side audio archiving** (below): archiving stores audio in Tigris for network playback; the PWA caches audio **on the device** for offline playback.

### Terminology

| Term                | Meaning                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------- |
| **Archived Audio**  | Server-side copy in Tigris after the archive worker runs. Playable online via presigned URLs. |
| **Cached Playback** | Device-local copy in OPFS + IndexedDB. Playable with no network.                              |

### Features

- **Install prompts** — Platform-aware UX (Android install button; iOS Share → Add to Home Screen coach mark)
- **Downloads** — Per-track and per-playlist download actions; `/downloads` shows storage stats
- **Offline playback** — Player reads device storage when offline; queue auto-caches the current track + next three while online
- **Offline routes** — `/library` (pinned downloads only), playlists (read-only), dedicated offline home at `/`
- **Service worker** — Production precache via `scripts/build-sw.ts`; see [ADR-013](./docs/decisions/013-pwa.md)

### Local development notes

- `npm run dev` builds a minimal dev service worker (`npm run build:sw:dev` runs automatically)
- Full cold-start offline shell behavior matches production only after `npm run build` + `npm run start:mocks` (or deploy)
- E2E offline tests live in `tests/e2e/offline.test.ts`

See `docs/CONTEXT.md` (PWA glossary, decisions #42–#57) and [ADR-013](./docs/decisions/013-pwa.md) for architecture detail.

## Audio Archiving

The application includes a background worker that automatically downloads YouTube audio and stores it server-side in Tigris (**archived audio** — not the same as device PWA downloads).

### Features

- **Automatic Archiving**: Tracks imported from YouTube are automatically enqueued for audio download
- **Background Worker**: Queue-based system processes downloads with configurable concurrency
- **Metadata Backfill**: Duration, title, artist, album, genre and more are extracted from the downloaded audio file and written to the track
- **Cookie-Based YouTube Auth**: Supports authenticated downloads via YouTube cookies to bypass bot detection
- **Tigris Storage**: Audio files stored in S3-compatible Tigris Object Storage
- **Telegram Notifications**: Admin alerts for cookie expiry and permanent job failures
- **Admin Dashboard**: Queue monitoring and worker control (pause/resume/long break) at `/admin/audio-queue`
- **Error Categorization**: Automatic classification of failures (AUTH, RATE_LIMITED, GEO_BLOCKED, VIDEO_UNAVAILABLE, NETWORK, COOKIE_EXPIRED)
- **Retry Logic**: Retriable errors re-queued up to 3 attempts; non-retriable errors fail permanently

### How It Works

1. When a YouTube track is imported, an `ArchiveJob` record is created automatically
2. The background worker polls the queue at `AUDIO_ARCHIVE_INTERVAL_MS`
3. Pending jobs are picked up (priority first, then oldest)
4. `yt-dlp` downloads the audio as MP3 using optional cookie authentication
5. The audio file is uploaded to Tigris Object Storage
6. A `TrackAudioFile` record is created, linking the track to its stored audio (with real format, bitrate, sample rate, and file size)
7. Metadata is extracted from the audio file and backfilled onto the track (duration, title, artist, album, genre, BPM, ISRC, ...) — best-effort, a failure here never fails the job
8. On failure, errors are categorized and either retried or permanently failed

### Configuration

Enable audio archiving by setting the environment variables in the [Environment Variables Reference](#environment-variables-reference) section.

### Cookie Management

For authenticated downloads (age-restricted or bot-protected content), upload a YouTube cookies file at `/admin/youtube-cookies`. Set `COOKIE_FILE_PATH` to the file location. When cookies expire, all YouTube cookie records are automatically invalidated and the admin is notified via Telegram.

## Environment Variables Reference

### Required Variables

- `SESSION_SECRET` - Random string for session encryption (generate with `openssl rand -hex 32`)
- `HONEYPOT_SECRET` - Random string for form spam protection (generate with `openssl rand -hex 32`)
- `IP_HASH_SALT` - Salt for hashing client IPs on security events (generate with `openssl rand -hex 32`)
- `SITE_URL` - Your application URL (e.g., `http://localhost:3000` for local dev)

### Optional Variables

- `YOUTUBE_API_KEY` - YouTube Data API key for playlist integration
- `GOOGLE_CLIENT_ID` - Google OAuth client ID
- `GOOGLE_CLIENT_SECRET` - Google OAuth client secret
- `RESEND_API_KEY` - Resend API key for email functionality
- `ALLOW_INDEXING` - Allow search engine indexing (`true`/`false`, defaults to `true`)
- `AUDIO_ARCHIVE_ENABLED` - Enable audio archiving worker (`true`/`false`, defaults to `false`)
- `AUDIO_ARCHIVE_MAX_CONCURRENT` - Max concurrent downloads (defaults to `2`)
- `AUDIO_ARCHIVE_INTERVAL_MS` - Worker polling interval in ms (defaults to `120000`)
- `TELEGRAM_BOT_TOKEN` - Telegram bot token for admin notifications
- `TELEGRAM_ADMIN_CHAT_ID` - Telegram chat ID for admin notifications
- `COOKIE_FILE_PATH` - Path to YouTube cookies file for authenticated downloads (defaults to `/data/youtube-cookies.txt`)

## Database

This project uses SQLite with Prisma ORM. The database is automatically set up when you run `npm run setup`.

For intentionally wiping the production database and storage during development, see [docs/PRODUCTION_RESET_FOR_DEV.md](./docs/PRODUCTION_RESET_FOR_DEV.md).

### Database Commands

```bash
# Run database migrations (backfills legacy Track.genre before column-drop when pending)
npm run migrate:deploy

# Generate Prisma client
npx prisma generate

# View database in Prisma Studio
npx prisma studio

# Reset database (development only)
npx prisma migrate reset
```

## Architecture

This project is built with the [Epic Stack](https://www.epicweb.dev/epic-stack) and includes:

- **React Router v7** - Full-stack React framework
- **Prisma** - Database ORM
- **SQLite** - Database (with LiteFS for production)
- **Tailwind CSS** - Styling
- **Vitest** - Unit testing
- **Playwright** - E2E testing
- **Fly.io** - Deployment platform

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run tests: `npm run validate`
5. Submit a pull request

## License

[Add your license information here]
