import "dotenv/config";
import "../../server/local-storage-polyfill.ts";
import "./db-setup.ts";
import "#app/utils/env.server.ts";
// we need these to be imported first 👆

import { afterEach, beforeEach, vi, type MockInstance } from "vitest";
import { server } from "#tests/mocks/index.ts";
import "./custom-matchers.ts";

beforeEach(() => {
  // Re-stub browser globals each test (some test suites call vi.unstubAllGlobals())
  if (typeof globalThis.EventSource !== "function") {
    class MockEventSource {
      onmessage: ((event: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public url: string) {}
      close() {}
    }
    vi.stubGlobal("EventSource", MockEventSource);
  }

  function MockResizeObserver(_callback: () => void) {
    // no-op
  }
  MockResizeObserver.prototype.observe = vi.fn();
  MockResizeObserver.prototype.unobserve = vi.fn();
  MockResizeObserver.prototype.disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
});

afterEach(() => server.resetHandlers());
afterEach(async () => {
  // Node-environment tests render nothing, so they skip loading React Testing
  // Library; DOM tests have already imported it, making this import free.
  if (typeof document === "undefined") return;
  const { cleanup } = await import("@testing-library/react");
  cleanup();
});

export let consoleError: MockInstance<(typeof console)["error"]>;
export let consoleWarn: MockInstance<(typeof console)["warn"]>;

beforeEach(() => {
  const originalConsoleError = console.error;
  consoleError = vi.spyOn(console, "error");
  consoleError.mockImplementation((...args: Parameters<typeof console.error>) => {
    originalConsoleError(...args);
    throw new Error(
      "Console error was called. Call consoleError.mockImplementation(() => {}) if this is expected.",
    );
  });

  const originalConsoleWarn = console.warn;
  consoleWarn = vi.spyOn(console, "warn");
  consoleWarn.mockImplementation((...args: Parameters<typeof console.warn>) => {
    originalConsoleWarn(...args);
    throw new Error(
      "Console warn was called. Call consoleWarn.mockImplementation(() => {}) if this is expected.",
    );
  });
});
