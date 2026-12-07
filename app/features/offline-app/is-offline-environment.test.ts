import { describe, expect, test, vi, afterEach } from "vitest";
import { isOfflineEnvironment } from "./is-offline-environment.ts";

describe("isOfflineEnvironment (shared)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("is true only when navigator.onLine is the boolean false", () => {
    // SSR: no navigator.
    vi.stubGlobal("navigator", undefined);
    expect(isOfflineEnvironment()).toBe(false);

    // Online, and the non-boolean onLine shapes Node 22 / odd browsers can expose.
    vi.stubGlobal("navigator", { onLine: true });
    expect(isOfflineEnvironment()).toBe(false);
    vi.stubGlobal("navigator", { onLine: undefined });
    expect(isOfflineEnvironment()).toBe(false);
    vi.stubGlobal("navigator", { onLine: "online" });
    expect(isOfflineEnvironment()).toBe(false);

    // Only an actual `false` means offline.
    vi.stubGlobal("navigator", { onLine: false });
    expect(isOfflineEnvironment()).toBe(true);
  });
});
