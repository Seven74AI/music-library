/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consoleWarn } from "#tests/setup/setup-test-env.ts";
import { writeActiveRoomCode } from "./api.client.ts";
import {
  PartyRoomProvider,
  usePartyRoom,
  useRoomPlaybackPosition,
} from "./party-room-provider.tsx";

vi.mock("#app/utils/user.ts", () => ({
  useOptionalUser: () => null,
}));

// Every open-room test heartbeats (fire-and-forget POST). Tests mock `fetch`
// directly; a heartbeat leaking to MSW under load is noise — MSW has no
// room-API handler and setup-test-env throws on `console.warn`.
beforeEach(() => {
  consoleWarn.mockImplementation(() => {});
});

function LeaveOnMount() {
  const { leave } = usePartyRoom();
  useEffect(() => {
    void leave();
  }, [leave]);
  return null;
}

describe("PartyRoomProvider leave before snapshot", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("POSTs leave using the sessionStorage code while GET snapshot is still in flight", async () => {
    writeActiveRoomCode("AB3K9Q");
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url.includes("/leave")) {
        return new Response(JSON.stringify({ left: true, remaining: 0 }), { status: 200 });
      }
      // Keep the snapshot GET pending so roomCodeRef stays null (guest join race).
      await new Promise(() => {});
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <LeaveOnMount />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(calls).toContain("POST /api/rooms/AB3K9Q/leave");
    });
  });

  it("heartbeats for a non-host while the room page is open", async () => {
    writeActiveRoomCode("AB3K9Q");
    const calls: string[] = [];
    vi.stubGlobal(
      "EventSource",
      class {
        onmessage: ((ev: MessageEvent) => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {}
        close() {}
      },
    );
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url.includes("/heartbeat")) {
        return new Response(
          JSON.stringify({
            ok: true,
            lastSeenAt: new Date().toISOString(),
            hostTakeoverAvailable: false,
            emptySince: null,
            participants: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          roomId: "room-1",
          code: "AB3K9Q",
          status: "open",
          defaultJoinRole: "listener",
          roomVersion: 1,
          currentIndex: 0,
          isPlaying: false,
          currentHostParticipantId: "host-1",
          me: {
            id: "listener-1",
            displayName: "Alex",
            role: "listener",
            userId: null,
            lastSeenAt: new Date().toISOString(),
            isOriginalHost: false,
          },
          participants: [
            {
              id: "host-1",
              userId: "user-1",
              displayName: "Kody",
              role: "host",
              lastSeenAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
            },
            {
              id: "listener-1",
              userId: null,
              displayName: "Alex",
              role: "listener",
              lastSeenAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
            },
          ],
          queue: [],
          createdAt: new Date().toISOString(),
          endedAt: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <div />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(calls).toContain("POST /api/rooms/AB3K9Q/heartbeat");
    });
  });

  it("does not heartbeat when GET /api/rooms/current has no seat", async () => {
    writeActiveRoomCode("AB3K9Q");
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <div />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(calls).toContain("GET /api/rooms/current");
    });
    expect(calls.some((call) => call.includes("/heartbeat"))).toBe(false);
    expect(sessionStorage.getItem("party-room.active-code")).toBeNull();
  });
});

const QR = "data:image/png;base64,join-qr";

function roomPayload(overrides: Record<string, unknown> = {}) {
  return {
    roomId: "room-1",
    code: "AB3K9Q",
    status: "open",
    defaultJoinRole: "listener",
    roomVersion: 1,
    currentIndex: 0,
    isPlaying: false,
    currentHostParticipantId: "host-1",
    me: {
      id: "host-1",
      displayName: "Kody",
      role: "host",
      userId: null,
      lastSeenAt: new Date().toISOString(),
      isOriginalHost: true,
    },
    participants: [
      {
        id: "host-1",
        userId: "user-1",
        displayName: "Kody",
        role: "host",
        lastSeenAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    ],
    queue: [],
    createdAt: new Date().toISOString(),
    endedAt: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function heartbeatResponse() {
  return jsonResponse({
    ok: true,
    lastSeenAt: new Date().toISOString(),
    hostTakeoverAvailable: false,
    emptySince: null,
    participants: [],
  });
}

class MockEventSource {
  static latest: MockEventSource | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    MockEventSource.latest = this;
  }
  close() {}
}

function qrLoadErrorOf(party: object): string {
  if (!("qrLoadError" in party)) return "";
  const value = (party as { qrLoadError?: string | null }).qrLoadError;
  return value ?? "";
}

function RoomCodeProbe() {
  const { room, leave } = usePartyRoom();
  return (
    <div>
      <span data-testid="code">{room?.code ?? ""}</span>
      <button type="button" onClick={() => void leave()}>
        Leave
      </button>
    </div>
  );
}

function LeaveJoinRefreshProbe() {
  const { room, leave, join, refresh } = usePartyRoom();
  return (
    <div>
      <span data-testid="code">{room?.code ?? ""}</span>
      <span data-testid="api">{room ? "seated" : "empty"}</span>
      <button type="button" onClick={() => void refresh()}>
        Refresh
      </button>
      <button type="button" onClick={() => void leave()}>
        Leave
      </button>
      <button type="button" onClick={() => void join("CD4M2P", "Guest").catch(() => {})}>
        Join other
      </button>
    </div>
  );
}

function RoomProbe() {
  const party = usePartyRoom();
  return (
    <div>
      <button type="button" onClick={() => void party.join("ZZZZZZ").catch(() => {})}>
        Join missing
      </button>
      <button type="button" onClick={() => void party.join("CD4M2P").catch(() => {})}>
        Join other
      </button>
      <button type="button" onClick={() => void party.create().catch(() => {})}>
        Create
      </button>
      <button type="button" onClick={() => void party.refresh()}>
        Refresh
      </button>
      <span data-testid="qr">{party.room?.qrDataUrl ?? ""}</span>
      <span data-testid="version">{String(party.room?.roomVersion ?? "")}</span>
      <span data-testid="playing">{party.room?.playback.isPlaying ? "yes" : "no"}</span>
      <span data-testid="error">{party.error ?? ""}</span>
      <span data-testid="api">{party.apiUnavailable ? "yes" : "no"}</span>
      <span data-testid="code">{party.room?.code ?? ""}</span>
      <span data-testid="qr-error">{qrLoadErrorOf(party)}</span>
    </div>
  );
}

describe("PartyRoomProvider join errors and QR", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    sessionStorage.clear();
    MockEventSource.latest = null;
    vi.stubGlobal("EventSource", MockEventSource);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("does not re-enter the room when an SSE snapshot resolves after leave", async () => {
    writeActiveRoomCode("AB3K9Q");

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/leave")) {
        return jsonResponse({ left: true, remaining: 0 });
      }
      if (url.includes("/current")) {
        return jsonResponse(roomPayload({ roomVersion: 2 }));
      }
      return jsonResponse({}, method === "POST" ? 200 : 204);
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomCodeProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
      expect(MockEventSource.latest?.onmessage).toBeTypeOf("function");
    });

    await act(async () => {
      MockEventSource.latest!.onmessage!({
        data: JSON.stringify({
          type: "room_snapshot",
          room: roomPayload({ roomVersion: 2 }),
        }),
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));

    await waitFor(() => {
      expect(sessionStorage.getItem("party-room.active-code")).toBeNull();
      expect(screen.getByTestId("code").textContent).toBe("");
    });

    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByTestId("code").textContent).toBe("");
    expect(sessionStorage.getItem("party-room.active-code")).toBeNull();
  });

  it("keeps a new seat when a stale refresh fails after leave then join", async () => {
    writeActiveRoomCode("AB3K9Q");
    let releaseStaleRefresh: () => void = () => {};
    const staleRefreshGate = new Promise<void>((resolve) => {
      releaseStaleRefresh = resolve;
    });
    let refreshCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/leave")) {
        return jsonResponse({ left: true, remaining: 0 });
      }
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse(roomPayload({ code: "CD4M2P", roomVersion: 1 }));
      }
      if (url.includes("/api/rooms/CD4M2P") && method === "GET") {
        return jsonResponse(roomPayload({ code: "CD4M2P", roomVersion: 1 }));
      }
      if (url.includes("/current")) {
        refreshCalls += 1;
        if (refreshCalls === 1) {
          return jsonResponse(roomPayload({ roomVersion: 1 }));
        }
        await staleRefreshGate;
        return jsonResponse({ error: "Not Found" }, 404);
      }
      return jsonResponse({}, method === "POST" ? 200 : 204);
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <LeaveJoinRefreshProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("");
    });
    fireEvent.click(screen.getByRole("button", { name: "Join other" }));

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("CD4M2P");
      expect(sessionStorage.getItem("party-room.active-code")).toBe("CD4M2P");
    });

    releaseStaleRefresh();
    await waitFor(() => {
      expect(refreshCalls).toBeGreaterThanOrEqual(2);
    });

    expect(screen.getByTestId("code").textContent).toBe("CD4M2P");
    expect(sessionStorage.getItem("party-room.active-code")).toBe("CD4M2P");
  });

  it("does not clear sessionStorage when a stale refresh returns an old seat after join", async () => {
    writeActiveRoomCode("AB3K9Q");
    let releaseStaleRefresh: () => void = () => {};
    const staleRefreshGate = new Promise<void>((resolve) => {
      releaseStaleRefresh = resolve;
    });
    let refreshCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/leave")) {
        return jsonResponse({ left: true, remaining: 0 });
      }
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse(roomPayload({ code: "CD4M2P", roomVersion: 1 }));
      }
      if (url.includes("/api/rooms/CD4M2P") && method === "GET") {
        return jsonResponse(roomPayload({ code: "CD4M2P", roomVersion: 1 }));
      }
      if (url.includes("/current")) {
        refreshCalls += 1;
        if (refreshCalls === 1) {
          return jsonResponse(roomPayload({ roomVersion: 1 }));
        }
        await staleRefreshGate;
        return jsonResponse(roomPayload({ roomVersion: 2 }));
      }
      return jsonResponse({}, method === "POST" ? 200 : 204);
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <LeaveJoinRefreshProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("");
    });
    fireEvent.click(screen.getByRole("button", { name: "Join other" }));

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("CD4M2P");
      expect(sessionStorage.getItem("party-room.active-code")).toBe("CD4M2P");
    });

    releaseStaleRefresh();
    await waitFor(() => {
      expect(refreshCalls).toBeGreaterThanOrEqual(2);
    });

    expect(screen.getByTestId("code").textContent).toBe("CD4M2P");
    expect(sessionStorage.getItem("party-room.active-code")).toBe("CD4M2P");
  });

  it("does not re-enter when a version refresh completes after leave", async () => {
    writeActiveRoomCode("AB3K9Q");

    let releaseRefresh: () => void = () => {};
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let refreshCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/leave")) {
        return jsonResponse({ left: true, remaining: 0 });
      }
      if (url.includes("/current")) {
        refreshCalls += 1;
        if (refreshCalls === 1) {
          return jsonResponse(roomPayload({ roomVersion: 1 }));
        }
        await refreshGate;
        return jsonResponse(roomPayload({ roomVersion: 3 }));
      }
      return jsonResponse({}, method === "POST" ? 200 : 204);
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomCodeProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
      expect(MockEventSource.latest?.onmessage).toBeTypeOf("function");
    });

    await act(async () => {
      MockEventSource.latest!.onmessage!({
        data: JSON.stringify({ type: "version" }),
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));

    await waitFor(() => {
      expect(sessionStorage.getItem("party-room.active-code")).toBeNull();
      expect(screen.getByTestId("code").textContent).toBe("");
    });

    releaseRefresh();
    await waitFor(() => {
      expect(refreshCalls).toBeGreaterThanOrEqual(2);
    });

    expect(screen.getByTestId("code").textContent).toBe("");
    expect(sessionStorage.getItem("party-room.active-code")).toBeNull();
  });

  it("ignores a stale current-room refresh after a newer SSE snapshot", async () => {
    let releaseStaleRefresh: () => void = () => {};
    const staleRefreshGate = new Promise<void>((resolve) => {
      releaseStaleRefresh = resolve;
    });
    let currentCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/current")) {
        currentCalls += 1;
        if (currentCalls === 1) {
          return jsonResponse(roomPayload({ roomVersion: 1, isPlaying: true }));
        }
        await staleRefreshGate;
        return jsonResponse(roomPayload({ roomVersion: 2, isPlaying: true }));
      }
      return jsonResponse({}, init?.method === "POST" ? 200 : 204);
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("version").textContent).toBe("1");
      expect(MockEventSource.latest?.onmessage).toBeTypeOf("function");
    });

    await import("./api.client.ts");

    await act(async () => {
      MockEventSource.latest!.onmessage!({
        data: JSON.stringify({
          type: "room_snapshot",
          room: roomPayload({ roomVersion: 3, isPlaying: false }),
        }),
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("version").textContent).toBe("3");
      expect(screen.getByTestId("playing").textContent).toBe("no");
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    releaseStaleRefresh();

    await waitFor(() => {
      expect(currentCalls).toBeGreaterThanOrEqual(2);
    });

    expect(screen.getByTestId("version").textContent).toBe("3");
    expect(screen.getByTestId("playing").textContent).toBe("no");
  });

  it("keeps qrDataUrl when a later snapshot omits it", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/current")) {
        return jsonResponse(roomPayload({ qrDataUrl: QR, roomVersion: 1 }));
      }
      return jsonResponse({}, init?.method === "POST" ? 200 : 204);
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("qr").textContent).toBe(QR);
      expect(MockEventSource.latest?.onmessage).toBeTypeOf("function");
    });

    // Preload so the SSE handler's dynamic import does not race waitFor under CI load.
    await import("./api.client.ts");

    await act(async () => {
      MockEventSource.latest!.onmessage!({
        data: JSON.stringify({
          type: "room_snapshot",
          room: roomPayload({ roomVersion: 2 }),
        }),
      });
    });

    await waitFor(
      () => {
        expect(screen.getByTestId("version").textContent).toBe("2");
      },
      { timeout: 5_000 },
    );
    expect(screen.getByTestId("qr").textContent).toBe(QR);
  });

  it("loads a QR after create when the snapshot omits qrDataUrl", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/qr")) return jsonResponse({ qrDataUrl: QR });
      if (url.includes("/current")) return new Response(null, { status: 204 });
      if (method === "POST" && url.endsWith("/api/rooms")) {
        return jsonResponse({ roomId: "room-1", code: "AB3K9Q", status: "open" });
      }
      if (url.includes("/api/rooms/AB3K9Q")) return jsonResponse(roomPayload());
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/rooms/current",
        expect.objectContaining({ method: "GET" }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByTestId("qr").textContent).toBe(QR);
    });
    expect(screen.getByTestId("qr-error").textContent).toBe("");
  });

  it("loads a QR after create when EventSource is unavailable", async () => {
    Reflect.deleteProperty(globalThis, "EventSource");
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/qr")) return jsonResponse({ qrDataUrl: QR });
      if (url.includes("/current")) return new Response(null, { status: 204 });
      if (method === "POST" && url.endsWith("/api/rooms")) {
        return jsonResponse({ roomId: "room-1", code: "AB3K9Q", status: "open" });
      }
      if (url.includes("/api/rooms/AB3K9Q")) return jsonResponse(roomPayload());
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/rooms/current",
        expect.objectContaining({ method: "GET" }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByTestId("qr").textContent).toBe(QR);
    });
    expect(screen.getByTestId("qr-error").textContent).toBe("");
  });

  it("says when the join QR cannot be loaded", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/qr")) {
        return jsonResponse({ error: "Not Found" }, 404);
      }
      if (url.includes("/current")) return jsonResponse(roomPayload());
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("qr-error").textContent).toBe(
        "The join QR code could not be loaded.",
      );
    });
    expect(screen.getByTestId("api").textContent).toBe("no");
  });

  it("does not mark the API unavailable for a 404 not_found", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/current")) return new Response(null, { status: 204 });
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse({ error: "Room not found", code: "not_found" }, 404);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/rooms/current",
        expect.objectContaining({ method: "GET" }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Join missing" }));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("No room with that code.");
    });
    expect(screen.getByTestId("api").textContent).toBe("no");
  });

  it("shows room_ended copy for a 404 without marking the API unavailable", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/current")) return new Response(null, { status: 204 });
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse({ error: "Room has ended", code: "room_ended" }, 404);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/rooms/current",
        expect.objectContaining({ method: "GET" }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Join missing" }));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("This room has ended.");
    });
    expect(screen.getByTestId("api").textContent).toBe("no");
  });

  it("keeps the open room and surfaces already_in_room", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/qr")) return jsonResponse({ qrDataUrl: QR });
      if (url.includes("/current")) return jsonResponse(roomPayload({ qrDataUrl: QR }));
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse(
          {
            error: "Leave your current room before joining another",
            code: "already_in_room",
          },
          409,
        );
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });
    fireEvent.click(screen.getByRole("button", { name: "Join other" }));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe(
        "Leave your current room before joining another",
      );
    });
    expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    expect(screen.getByTestId("api").textContent).toBe("no");
    expect(screen.getByTestId("qr").textContent).toBe(QR);
  });

  it("keeps a not_found error when the current-room refresh finishes later", async () => {
    let releaseCurrent: () => void = () => {};
    const currentGate = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/qr")) return jsonResponse({ qrDataUrl: QR });
      if (url.includes("/current")) {
        await currentGate;
        return jsonResponse(roomPayload({ qrDataUrl: QR }));
      }
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse({ error: "Room not found", code: "not_found" }, 404);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Join missing" }));
    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("No room with that code.");
    });
    releaseCurrent();
    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });
    expect(screen.getByTestId("error").textContent).toBe("No room with that code.");
    expect(screen.getByTestId("api").textContent).toBe("no");
    expect(screen.getByTestId("qr").textContent).toBe(QR);
  });

  it("still marks the API unavailable for a 404 without a party room code", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/current")) return jsonResponse({ error: "Not Found" }, 404);
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("api").textContent).toBe("yes");
    });
    expect(screen.getByTestId("code").textContent).toBe("");
  });

  it("failed leave sets provider error and does not reject fire-and-forget callers", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (event: PromiseRejectionEvent) => {
      rejections.push(event.reason);
    };
    window.addEventListener("unhandledrejection", onUnhandled);

    writeActiveRoomCode("AB3K9Q");
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/current")) return jsonResponse(roomPayload());
      if (method === "POST" && url.includes("/leave")) {
        return jsonResponse({ error: "Server error" }, 500);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    function LeaveFireAndForget() {
      const { leave } = usePartyRoom();
      return (
        <button type="button" onClick={() => void leave().then(() => {})}>
          Leave noop
        </button>
      );
    }

    render(
      <PartyRoomProvider>
        <RoomProbe />
        <LeaveFireAndForget />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });

    fireEvent.click(screen.getByRole("button", { name: "Leave noop" }));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).not.toBe("");
    });
    expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    expect(rejections).toHaveLength(0);

    window.removeEventListener("unhandledrejection", onUnhandled);
  });

  it("failed end sets provider error and does not reject fire-and-forget callers", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (event: PromiseRejectionEvent) => {
      rejections.push(event.reason);
    };
    window.addEventListener("unhandledrejection", onUnhandled);

    writeActiveRoomCode("AB3K9Q");
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/current")) return jsonResponse(roomPayload());
      if (method === "POST" && url.includes("/end")) {
        return jsonResponse({ error: "Server error" }, 500);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    function EndFireAndForget() {
      const { end } = usePartyRoom();
      return (
        <button type="button" onClick={() => void end().then(() => {})}>
          End noop
        </button>
      );
    }

    render(
      <PartyRoomProvider>
        <RoomProbe />
        <EndFireAndForget />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });

    fireEvent.click(screen.getByRole("button", { name: "End noop" }));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).not.toBe("");
    });
    expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    expect(rejections).toHaveLength(0);

    window.removeEventListener("unhandledrejection", onUnhandled);
  });

  it("failed setDefaultJoinRole sets provider error without rejecting", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (event: PromiseRejectionEvent) => {
      rejections.push(event.reason);
    };
    window.addEventListener("unhandledrejection", onUnhandled);

    writeActiveRoomCode("AB3K9Q");
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/heartbeat")) return heartbeatResponse();
      if (url.includes("/current")) return jsonResponse(roomPayload());
      if (method === "POST" && url.includes("/settings")) {
        return jsonResponse({ error: "Server error" }, 500);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    function RoleFireAndForget() {
      const { setDefaultJoinRole } = usePartyRoom();
      return (
        <button type="button" onClick={() => void setDefaultJoinRole("dj").then(() => {})}>
          Set DJ default
        </button>
      );
    }

    render(
      <PartyRoomProvider>
        <RoomProbe />
        <RoleFireAndForget />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code").textContent).toBe("AB3K9Q");
    });

    fireEvent.click(screen.getByRole("button", { name: "Set DJ default" }));

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).not.toBe("");
    });
    expect(rejections).toHaveLength(0);

    window.removeEventListener("unhandledrejection", onUnhandled);
  });

  it("still marks the API unavailable for a 501", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.includes("/current")) return new Response(null, { status: 204 });
      if (method === "POST" && url.includes("/join")) {
        return jsonResponse({ error: "Not Implemented" }, 501);
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    render(
      <PartyRoomProvider>
        <RoomProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/rooms/current",
        expect.objectContaining({ method: "GET" }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Join missing" }));

    await waitFor(() => {
      expect(screen.getByTestId("api").textContent).toBe("yes");
    });
  });
});

describe("PartyRoomProvider playback anchor", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  function queueRow(id: string, position: number) {
    return {
      id,
      position,
      trackId: `track-${id}`,
      addedByParticipantId: "host-1",
      addedByDisplayName: "Kody",
      createdAt: new Date().toISOString(),
      track: {
        id: `track-${id}`,
        title: `Song ${id}`,
        duration: 200,
        artist: { id: "artist-1", name: "Artist" },
        coverImage: null,
        karaoke: { hasReady: false, versionId: null },
      },
    };
  }

  function PositionProbe() {
    const position = useRoomPlaybackPosition({ tickMs: 50 });
    return <output data-testid="position">{position === null ? "none" : String(position)}</output>;
  }

  function FramePositionProbe() {
    const position = useRoomPlaybackPosition({ animationFrame: true });
    return (
      <output data-testid="frame-position">{position === null ? "none" : String(position)}</output>
    );
  }

  it("follows the speaker on the server clock and ignores anchors for another item", async () => {
    writeActiveRoomCode("AB3K9Q");
    // The guest device clock runs 10s behind the server.
    const SERVER_AHEAD_MS = 10_000;
    const roomRaw = {
      roomId: "room-1",
      code: "AB3K9Q",
      status: "open",
      defaultJoinRole: "listener",
      roomVersion: 1,
      currentIndex: 0,
      isPlaying: true,
      currentHostParticipantId: "host-1",
      participants: [],
      queue: [queueRow("q0", 0), queueRow("q1", 1)],
      createdAt: new Date().toISOString(),
      endedAt: null,
    };
    const sources: Array<{ onmessage: ((ev: { data: string }) => void) | null }> = [];
    vi.stubGlobal(
      "EventSource",
      class {
        onmessage: ((ev: { data: string }) => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public url: string) {
          sources.push(this);
        }
        close() {}
      },
    );
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/heartbeat")) {
        return new Response(
          JSON.stringify({
            ok: true,
            lastSeenAt: new Date().toISOString(),
            hostTakeoverAvailable: false,
            emptySince: null,
            participants: [],
            serverTimeMs: Date.now() + SERVER_AHEAD_MS,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ...roomRaw,
          me: {
            id: "listener-1",
            displayName: "Alex",
            role: "listener",
            userId: null,
            lastSeenAt: new Date().toISOString(),
            isOriginalHost: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const raf = vi.spyOn(window, "requestAnimationFrame");
    render(
      <PartyRoomProvider>
        <PositionProbe />
        <FramePositionProbe />
      </PartyRoomProvider>,
    );

    await waitFor(() => expect(sources).toHaveLength(1));
    await waitFor(() =>
      expect(
        vi.mocked(globalThis.fetch).mock.calls.some(([u]) => String(u).includes("/heartbeat")),
      ).toBe(true),
    );
    const emit = (payload: unknown) =>
      act(() => {
        sources[0]!.onmessage?.({ data: JSON.stringify(payload) });
      });
    const position = () => screen.getByTestId("position").textContent;

    expect(position()).toBe("none");

    // Paused anchor: the reported position, whatever the clock.
    const serverNow = () => Date.now() + SERVER_AHEAD_MS;
    const anchor = {
      queueItemId: "q0",
      trackId: "track-q0",
      positionMs: 42_000,
      playbackRate: 1,
      isPlaying: false,
      serverTimeMs: serverNow(),
    };
    emit({ type: "position", anchor, serverNowMs: serverNow() });
    await waitFor(() => expect(position()).toBe("42000"));

    // Playing anchor stamped "now" on the server clock: about 5s, not 0 (an
    // uncorrected client clock would read it as 10s in the future).
    emit({
      type: "position",
      anchor: { ...anchor, positionMs: 5_000, isPlaying: true, serverTimeMs: serverNow() },
      serverNowMs: serverNow(),
    });
    await waitFor(() => {
      const value = Number(position());
      expect(value).toBeGreaterThanOrEqual(5_000);
      expect(value).toBeLessThan(5_500);
    });
    // It advances while playing, also on animation frames (guest lyrics).
    const first = Number(position());
    await waitFor(() => expect(Number(position())).toBeGreaterThan(first));
    const framePosition = () => Number(screen.getByTestId("frame-position").textContent);
    const firstFrame = framePosition();
    await waitFor(() => expect(framePosition()).toBeGreaterThan(firstFrame));
    expect(raf).toHaveBeenCalled();

    // An anchor for another queue item is not the current song.
    emit({
      type: "position",
      anchor: { ...anchor, queueItemId: "q1", trackId: "track-q1" },
      serverNowMs: serverNow(),
    });
    await waitFor(() => expect(position()).toBe("none"));

    // Malformed position events are ignored without error.
    emit({ type: "position", anchor: { queueItemId: "q0" } });
    emit({ type: "position" });
    expect(position()).toBe("none");

    // A takeover keeps the current item but changes the speaker: the old
    // speaker's playing anchor is stale and must not extrapolate on.
    emit({
      type: "position",
      anchor: { ...anchor, isPlaying: true, serverTimeMs: serverNow() },
      serverNowMs: serverNow(),
    });
    await waitFor(() => expect(position()).not.toBe("none"));
    emit({
      type: "room_snapshot",
      ...roomRaw,
      roomVersion: 2,
      isPlaying: false,
      currentHostParticipantId: "listener-1",
    });
    await waitFor(() => expect(position()).toBe("none"));
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 150)));

    // Reclaim: the original speaker is back but has not reported. The
    // pre-takeover playhead is gone, not parked.
    emit({ type: "room_snapshot", ...roomRaw, roomVersion: 3, isPlaying: false });
    await settle();
    expect(position()).toBe("none");

    // A new report from the speaker is live again.
    const live = () =>
      emit({
        type: "position",
        anchor: { ...anchor, isPlaying: true, serverTimeMs: serverNow() },
        serverNowMs: serverNow(),
      });
    live();
    await waitFor(() => expect(position()).not.toBe("none"));

    // Jump away and back to the same row: the old anchor does not come back.
    emit({ type: "room_snapshot", ...roomRaw, roomVersion: 4, currentIndex: 1 });
    await waitFor(() => expect(position()).toBe("none"));
    emit({ type: "room_snapshot", ...roomRaw, roomVersion: 5, currentIndex: 0 });
    await settle();
    expect(position()).toBe("none");
    live();
    await waitFor(() => expect(position()).not.toBe("none"));

    // An explicit server clear drops it.
    emit({ type: "position", anchor: null, serverNowMs: serverNow() });
    await waitFor(() => expect(position()).toBe("none"));
  });
});
