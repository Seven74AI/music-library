import { describe, expect, test } from "vitest";
import { type YouTubePlaylistItem, type YouTubeThumbnails } from "#app/types/youtube-api";
import { createYouTubeTrackSyncProcessor } from "./youtube-track-sync.server";

describe("YouTubeTrackSyncProcessor", () => {
  const trackProcessor = createYouTubeTrackSyncProcessor();

  const videoItem = (
    title: string,
    videoId = "test123",
    thumbnails?: YouTubeThumbnails,
  ): YouTubePlaylistItem => ({
    snippet: {
      title,
      resourceId: { videoId },
      ...(thumbnails !== undefined ? { thumbnails } : {}),
    },
  });

  describe("isUnavailableVideo", () => {
    test.each([
      ["deleted video", "Deleted video", "test123"],
      ["private video", "Private video", "test123"],
      ["unavailable video", "Unavailable video", "test123"],
      ["missing video ID", "Some Video Title", ""],
    ])("detects %s as unavailable", (_kind, title, videoId) => {
      expect(trackProcessor.isUnavailableVideo(videoItem(title, videoId))).toBe(true);
    });

    test("does not treat missing thumbnail alone as unavailable", () => {
      const item = videoItem("Some Video Title", "test123", {});
      expect(trackProcessor.isUnavailableVideo(item)).toBe(false);
    });

    test("returns false for valid video", () => {
      const item = videoItem("Valid Video Title", "test123", {
        default: { url: "https://example.com/thumb.jpg" },
      });
      expect(trackProcessor.isUnavailableVideo(item)).toBe(false);
    });
  });

  describe("shouldPreserveTrackData", () => {
    test("preserves data when video is deleted and has original title", () => {
      const existingTrack = {
        title: "Original Video Title",
      };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "Deleted video",
          resourceId: {
            videoId: "test123",
          },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(true);
    });

    test('does not preserve data when existing track has "Deleted video" title', () => {
      const existingTrack = {
        title: "Deleted video",
      };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "Deleted video",
          resourceId: {
            videoId: "test123",
          },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(false);
    });

    test("preserves data when existing title is not a placeholder even if new title is DELETED VIDEO", () => {
      const existingTrack = {
        title: "Original Video Title",
      };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "DELETED VIDEO",
          resourceId: {
            videoId: "test123",
          },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(true);
    });

    test("does not preserve when existing title is DELETED VIDEO (case-insensitive placeholder)", () => {
      const existingTrack = {
        title: "DELETED VIDEO",
      };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "Deleted video",
          resourceId: {
            videoId: "test123",
          },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(false);
    });

    test("preserves curator metadata of an existing track when YouTube reports a new title", () => {
      const existingTrack = {
        title: "Original Video Title",
      };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "Updated Video Title",
          resourceId: {
            videoId: "test123",
          },
          thumbnails: {
            default: {
              url: "https://example.com/thumb.jpg",
            },
          },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(true);
    });

    test("preserves metadata when the track has archived audio", () => {
      const existingTrack = {
        title: "Archive Worker Title",
        hasTrackAudioFile: true,
      };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "YouTube Changed Title",
          resourceId: { videoId: "test123" },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(true);
    });

    test("refreshes an existing track whose title is still a placeholder", () => {
      const existingTrack = { title: "Unknown Title" };
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "Real Song Title",
          resourceId: { videoId: "test123" },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(existingTrack, newItem)).toBe(false);
    });

    test("returns false when no existing track", () => {
      const newItem: YouTubePlaylistItem = {
        snippet: {
          title: "Deleted video",
          resourceId: {
            videoId: "test123",
          },
        },
      };

      expect(trackProcessor.shouldPreserveTrackData(null, newItem)).toBe(false);
    });
  });
});
