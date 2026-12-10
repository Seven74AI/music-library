import { describe, expect, test } from "vitest";
import { mutationRateLimitTier } from "./mutation-rate-limit.ts";

describe("mutationRateLimitTier", () => {
  test("admin mutations are capped at 60 per minute", () => {
    expect(mutationRateLimitTier("POST", "/admin/audio-queue")).toBe("admin");
    expect(mutationRateLimitTier("POST", "/api/admin/tracks/track-1")).toBe("admin");
    expect(mutationRateLimitTier("DELETE", "/music/admin/duplicates")).toBe("admin");
  });

  test("login and other sensitive mutations stay on the strict tier", () => {
    expect(mutationRateLimitTier("POST", "/login")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/signup")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/reset-password")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/forgot-password")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/webauthn/authentication")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/webauthn/registration")).toBe("sensitive");
    expect(mutationRateLimitTier("GET", "/verify")).toBe("sensitive");
  });

  test("single-fetch mutations (`.data` suffix) use their route's tier", () => {
    expect(mutationRateLimitTier("POST", "/settings/profile.data")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/login.data")).toBe("sensitive");
    expect(mutationRateLimitTier("POST", "/admin/users.data")).toBe("admin");
    expect(mutationRateLimitTier("POST", "/playlists/playlist-1.data")).toBe("general");
  });

  test("reading an admin page uses the normal read tier", () => {
    expect(mutationRateLimitTier("GET", "/admin/audio-queue")).toBe("read");
    expect(mutationRateLimitTier("HEAD", "/admin/users")).toBe("read");
  });

  test("ordinary mutations use the general tier", () => {
    expect(mutationRateLimitTier("POST", "/playlists/playlist-1")).toBe("general");
  });
});
