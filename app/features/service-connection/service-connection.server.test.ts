import { beforeEach, describe, expect, it, vi } from "vitest";
import { YOUTUBE_SERVICE } from "#app/constants/services";
import { prisma } from "#app/utils/db.server";
import {
  decryptConnectionTokens,
  encryptConnectionTokens,
} from "#app/utils/token-cipher.server.ts";
import { shouldMockYouTube } from "#app/utils/youtube-mock-utils";
import { consoleError } from "#tests/setup/setup-test-env.ts";
// Static imports (vi.mock is hoisted, so these receive the mocks). Loading the
// module graph here — including googleapis via the youtube-oauth importOriginal —
// happens once at collection time, outside any single test's 5s timeout (#528).
import {
  disconnectServiceConnection,
  hasServiceConnection,
  resolveServiceAccessToken,
} from "./service-connection.server.ts";

const mockRefreshAccessToken = vi.fn();

vi.mock("#app/utils/db.server", () => ({
  prisma: {
    connection: {
      findFirst: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock("#app/utils/youtube-oauth.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/youtube-oauth.server")>();
  return {
    ...actual,
    createYouTubeOAuthService: vi.fn(() => ({
      refreshAccessToken: mockRefreshAccessToken,
    })),
  };
});

vi.mock("#app/utils/youtube-mock-utils", () => ({
  shouldMockYouTube: vi.fn(() => false),
}));

describe("resolveServiceAccessToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(shouldMockYouTube).mockReturnValue(false);
  });

  it("returns null when no connection exists", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue(null);

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBeNull();
  });

  it("returns null when connection has no tokens", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBeNull();
  });

  it("returns access_token for a valid non-expired token", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "valid-token",
        expiry_date: Date.now() + 3600_000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toEqual({ access_token: "valid-token" });
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
  });

  it("refreshes expired tokens when a refresh token is available", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "expired-token",
        refresh_token: "refresh-token",
        expiry_date: Date.now() - 1000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockRefreshAccessToken.mockResolvedValue({
      access_token: "refreshed-token",
      expiry_date: Date.now() + 3600_000,
    });
    vi.mocked(prisma.connection.update).mockResolvedValue({} as never);

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toEqual({ access_token: "refreshed-token" });
    expect(mockRefreshAccessToken).toHaveBeenCalledWith("refresh-token");
    expect(prisma.connection.update).toHaveBeenCalledTimes(1);

    const stored = vi.mocked(prisma.connection.update).mock.calls[0]?.[0].data.tokens;
    expect(typeof stored).toBe("string");
    const sealed = stored as string;
    expect(sealed.startsWith("enc1:")).toBe(true);
    expect(sealed).not.toContain("refreshed-token");
    expect(sealed).not.toContain("refresh-token");
    expect(sealed).not.toContain("expired-token");

    const decoded = JSON.parse(decryptConnectionTokens(sealed)) as {
      access_token: string;
      refresh_token?: string;
    };
    expect(decoded.access_token).toBe("refreshed-token");
    expect(decoded.refresh_token).toBe("refresh-token");
  });

  it("coalesces concurrent refreshes for the same connection into one refresh + one write", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "expired-token",
        refresh_token: "refresh-token",
        expiry_date: Date.now() - 1000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    let resolveRefresh!: (tokens: { access_token: string; expiry_date: number }) => void;
    const refreshGate = new Promise<{ access_token: string; expiry_date: number }>((resolve) => {
      resolveRefresh = resolve;
    });
    mockRefreshAccessToken.mockReturnValue(refreshGate);
    vi.mocked(prisma.connection.update).mockResolvedValue({} as never);

    const first = resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");
    const second = resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    // Both calls are now blocked on the single shared refresh.
    resolveRefresh({ access_token: "refreshed-token", expiry_date: Date.now() + 3600_000 });

    const [r1, r2] = await Promise.all([first, second]);

    expect(r1).toEqual({ access_token: "refreshed-token" });
    expect(r2).toEqual({ access_token: "refreshed-token" });
    expect(mockRefreshAccessToken).toHaveBeenCalledTimes(1);
    expect(mockRefreshAccessToken).toHaveBeenCalledWith("refresh-token");
    expect(prisma.connection.update).toHaveBeenCalledTimes(1);
  });

  it("reads a legacy plaintext JSON token and does not rewrite it", async () => {
    const legacy = JSON.stringify({
      access_token: "legacy-plaintext-access-token",
      refresh_token: "legacy-plaintext-refresh-token",
      expiry_date: Date.now() + 3600_000,
    });
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: legacy,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toEqual({ access_token: "legacy-plaintext-access-token" });
    expect(prisma.connection.update).not.toHaveBeenCalled();
  });

  it("returns a usable access token from encrypted connection tokens", async () => {
    const stored = encryptConnectionTokens(
      JSON.stringify({
        access_token: "fake-access-token",
        refresh_token: "fake-refresh-token",
        expiry_date: Date.now() + 3600_000,
      }),
    );
    expect(stored).not.toContain("fake-access-token");
    expect(stored).not.toContain("fake-refresh-token");

    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: stored,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toEqual({ access_token: "fake-access-token" });
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
    expect(prisma.connection.update).not.toHaveBeenCalled();
  });

  it("does not log token material when stored ciphertext cannot be decrypted", async () => {
    consoleError.mockImplementation(() => {});

    const stored = encryptConnectionTokens(
      JSON.stringify({
        access_token: "fake-access-token",
        refresh_token: "fake-refresh-token",
        expiry_date: Date.now() + 3600_000,
      }),
    );
    const tamperAt = stored.indexOf(":") + 8;
    const tampered =
      stored.slice(0, tamperAt) +
      (stored[tamperAt] === "A" ? "B" : "A") +
      stored.slice(tamperAt + 1);

    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: tampered,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBeNull();
    const logged = consoleError.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
    expect(logged).not.toContain("fake-access-token");
    expect(logged).not.toContain("fake-refresh-token");
  });

  it("returns null when token is expired and no refresh token exists", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "expired-token",
        expiry_date: Date.now() - 1000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBeNull();
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
  });

  it("returns null when token refresh fails", async () => {
    consoleError.mockImplementation(() => {});

    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "expired-token",
        refresh_token: "refresh-token",
        expiry_date: Date.now() - 1000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockRefreshAccessToken.mockRejectedValue(new Error("OAuth refresh failed"));

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBeNull();
  });

  it("returns mock token without refresh when YouTube mocks are enabled", async () => {
    vi.mocked(shouldMockYouTube).mockReturnValue(true);

    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "mock-access-token",
        expiry_date: Date.now() - 1000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await resolveServiceAccessToken(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toEqual({ access_token: "mock-access-token" });
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
  });

  it("returns null for unsupported services", async () => {
    const result = await resolveServiceAccessToken("spotify", "user-1");

    expect(result).toBeNull();
  });
});

describe("hasServiceConnection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns true when resolveServiceAccessToken succeeds", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue({
      id: "conn-1",
      providerName: YOUTUBE_SERVICE.NAME,
      providerId: "yt-1",
      userId: "user-1",
      tokens: JSON.stringify({
        access_token: "valid-token",
        expiry_date: Date.now() + 3600_000,
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(await hasServiceConnection(YOUTUBE_SERVICE.NAME, "user-1")).toBe(true);
  });

  it("returns false when resolveServiceAccessToken returns null", async () => {
    vi.mocked(prisma.connection.findFirst).mockResolvedValue(null);

    expect(await hasServiceConnection(YOUTUBE_SERVICE.NAME, "user-1")).toBe(false);
  });
});

describe("disconnectServiceConnection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns true when a connection is deleted", async () => {
    vi.mocked(prisma.connection.deleteMany).mockResolvedValue({ count: 1 });

    const result = await disconnectServiceConnection(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBe(true);
    expect(prisma.connection.deleteMany).toHaveBeenCalledWith({
      where: {
        providerName: YOUTUBE_SERVICE.NAME,
        userId: "user-1",
      },
    });
  });

  it("returns false when no connection existed", async () => {
    vi.mocked(prisma.connection.deleteMany).mockResolvedValue({ count: 0 });

    const result = await disconnectServiceConnection(YOUTUBE_SERVICE.NAME, "user-1");

    expect(result).toBe(false);
  });
});
