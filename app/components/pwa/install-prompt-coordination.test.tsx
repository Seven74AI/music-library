/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resetPwaInstallStoreForTests } from "#app/hooks/use-pwa-install.ts";
import { PWA_INSTALL_DISMISS_KEY } from "#app/utils/pwa-install.client.ts";
import { InstallAppBanner } from "./install-app-banner.tsx";
import { InstallAppHomePrompt } from "./install-app-home-prompt.tsx";

// Real usePwaInstall (no mock): the banner and the Home card must share one state.
function mockDisplayMode(standalone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: standalone && query.includes("standalone"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

const bannerQuery = () => screen.queryByTestId("install-app-banner");
const prompts = () => screen.queryAllByRole("region", { name: "Install app" });

describe("install prompt coordination", () => {
  beforeEach(() => {
    localStorage.clear();
    mockDisplayMode(false);
    resetPwaInstallStoreForTests();
  });

  afterEach(() => {
    document.body.style.removeProperty("--install-banner-height");
  });

  test("on Home only the in-page card shows, with no banner clearance reserved", () => {
    render(
      <>
        <InstallAppBanner playerVisible={false} />
        <InstallAppHomePrompt />
      </>,
    );

    expect(prompts()).toHaveLength(1);
    expect(bannerQuery()).toBeNull();
    expect(document.body.style.getPropertyValue("--install-banner-height")).toBe("");
  });

  test("off Home the global banner still shows", () => {
    render(<InstallAppBanner playerVisible={false} />);

    expect(bannerQuery()).not.toBeNull();
    expect(prompts()).toHaveLength(1);
  });

  test("the banner returns when the Home card unmounts while still undismissed", () => {
    const { rerender } = render(
      <>
        <InstallAppBanner playerVisible={false} />
        <InstallAppHomePrompt />
      </>,
    );
    expect(bannerQuery()).toBeNull();

    rerender(<InstallAppBanner playerVisible={false} />);
    expect(bannerQuery()).not.toBeNull();
  });

  test("Not now on the Home card hides both surfaces at once and persists", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <>
        <InstallAppBanner playerVisible={false} />
        <InstallAppHomePrompt />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(prompts()).toHaveLength(0);
    expect(localStorage.getItem(PWA_INSTALL_DISMISS_KEY)).toBe("true");

    // Leaving Home with no reload: the banner must not reappear.
    rerender(<InstallAppBanner playerVisible={false} />);
    expect(bannerQuery()).toBeNull();
  });

  test("dismissing the banner off Home hides the Home card with no reload", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<InstallAppBanner playerVisible={false} />);

    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(bannerQuery()).toBeNull();

    rerender(
      <>
        <InstallAppBanner playerVisible={false} />
        <InstallAppHomePrompt />
      </>,
    );
    expect(prompts()).toHaveLength(0);
  });

  test("a prompt captured while the banner is mounted is installable from the Home card", async () => {
    const user = userEvent.setup();
    const prompt = vi.fn(async () => {});
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    });
    const { rerender } = render(<InstallAppBanner playerVisible={false} />);

    act(() => {
      window.dispatchEvent(event);
    });
    rerender(
      <>
        <InstallAppBanner playerVisible={false} />
        <InstallAppHomePrompt />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Install app" }));
    expect(prompt).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(prompts()).toHaveLength(0));
  });

  test("standalone mode shows neither surface", () => {
    mockDisplayMode(true);
    resetPwaInstallStoreForTests();
    render(
      <>
        <InstallAppBanner playerVisible={false} />
        <InstallAppHomePrompt />
      </>,
    );
    expect(prompts()).toHaveLength(0);
  });
});
