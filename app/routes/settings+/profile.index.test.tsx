/**
 * @vitest-environment jsdom
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, type ActionFunction } from "react-router";
import { parseString } from "set-cookie-parser";
import { expect, test, vi } from "vitest";
import { Toaster } from "#app/components/ui/toaster.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import ProfileIndexRoute, { action } from "./profile.index.tsx";

vi.mock("openimg/react", () => ({
  Img: ({ alt, src }: { alt?: string; src?: string }) => <img alt={alt} src={src} />,
}));

const loaderData = {
  user: {
    id: "user-1",
    name: "QA-settings Renamed",
    username: "qasetbn693z350",
    email: "qa@example.com",
    bio: "Mostly ambient.",
    image: null,
    _count: { sessions: 1, passkey: 0 },
  },
  hasPassword: true,
  isTwoFactorEnabled: false,
  profilePrivacy: {
    showMostPlayed: true,
    showTopArtists: true,
    showRecentlyPlayed: true,
    showPlaylists: true,
    showTotals: true,
  },
};

type LoaderData = typeof loaderData;

/** The index under its `/settings/profile` parent, so `?index` posts reach its action. */
function renderSettings(data: LoaderData, indexAction?: ActionFunction) {
  const router = createMemoryRouter(
    [
      {
        path: "/settings/profile",
        children: [
          {
            index: true,
            action: indexAction,
            element: (
              <>
                <ProfileIndexRoute loaderData={data as never} params={{}} matches={[] as never} />
                <Toaster />
              </>
            ),
          },
        ],
      },
    ],
    { initialEntries: ["/settings/profile"] },
  );
  return render(<RouterProvider router={router} />);
}

function row(label: string) {
  const item = screen.getByText(label, { selector: "p" }).closest("li");
  if (!item) throw new Error(`No row for ${label}`);
  return within(item);
}

test("settings is four bordered cards with one indigo action and buttons that never wrap", async () => {
  const { container } = renderSettings(loaderData);

  const cards = ["Profile", "Privacy", "Security", "Your data"].map((name) =>
    screen.getByRole("region", { name }),
  );
  for (const card of cards) expect(card).toHaveClass("border", "bg-card");
  expect(container.querySelector(".bg-muted")).toBeNull();

  const profile = within(cards[0]!);
  expect(profile.getByRole("img", { name: "QA-settings Renamed" })).toBeInTheDocument();
  expect(profile.getByRole("link", { name: /change photo/i })).toHaveAttribute(
    "href",
    "/settings/profile/photo",
  );
  expect(profile.getByRole("textbox", { name: /^name$/i })).toHaveValue("QA-settings Renamed");
  expect(profile.getByRole("textbox", { name: /^username$/i })).toHaveValue("qasetbn693z350");
  expect(profile.getByRole("textbox", { name: /^about you$/i })).toHaveValue("Mostly ambient.");
  const save = profile.getByRole("button", { name: "Save profile" });
  expect(save).toHaveAttribute("type", "submit");
  expect(save).toHaveAttribute("value", "update-profile");

  // Privacy saves per switch: no form-wide Save.
  expect(screen.queryByRole("button", { name: /save privacy/i })).toBeNull();
  expect(screen.getByRole("link", { name: "See your profile as a visitor" })).toHaveAttribute(
    "href",
    "/users/qasetbn693z350?as=visitor",
  );

  const buttons = Array.from(container.querySelectorAll('[data-slot="button"]'));
  expect(buttons.length).toBeGreaterThan(5);
  for (const button of buttons) expect(button).toHaveClass("whitespace-nowrap");
  const indigo = buttons.filter((button) => button.classList.contains("bg-primary"));
  expect(indigo).toEqual([save]);
});

test("security rows read the account's state in both directions", async () => {
  const first = renderSettings(loaderData);

  expect(row("Email").getByRole("link", { name: "Change email" })).toHaveAttribute(
    "href",
    "/settings/profile/change-email",
  );
  expect(row("Password").getByRole("link", { name: "Change password" })).toHaveAttribute(
    "href",
    "/settings/profile/password",
  );
  const twoStep = row("Two-step sign-in");
  expect(twoStep.getByText("Off")).toBeInTheDocument();
  const turnOn = twoStep.getByRole("link", { name: "Turn on two-step sign-in" });
  expect(turnOn).toHaveTextContent("Turn on");
  expect(turnOn).toHaveAttribute("href", "/settings/profile/two-factor");
  const passkeys = row("Passkeys");
  expect(passkeys.getByText("None yet")).toBeInTheDocument();
  expect(passkeys.getByRole("link", { name: "Add a passkey" })).toHaveAttribute(
    "href",
    "/settings/profile/passkeys",
  );
  const sessions = row("Other sessions");
  expect(sessions.getByText("This is your only session")).toBeInTheDocument();
  expect(sessions.queryByRole("button")).toBeNull();
  first.unmount();

  const second = renderSettings({
    ...loaderData,
    user: { ...loaderData.user, _count: { sessions: 2, passkey: 1 } },
  });
  expect(row("Passkeys").getByText("1 passkey")).toBeInTheDocument();
  expect(row("Other sessions").getByText("Signed in on 1 other device")).toBeInTheDocument();
  second.unmount();

  renderSettings({
    ...loaderData,
    user: { ...loaderData.user, _count: { sessions: 3, passkey: 2 } },
    hasPassword: false,
    isTwoFactorEnabled: true,
  });
  expect(row("Password").getByRole("link", { name: "Create a password" })).toHaveAttribute(
    "href",
    "/settings/profile/password/create",
  );
  expect(row("Two-step sign-in").getByText("On")).toBeInTheDocument();
  expect(
    row("Two-step sign-in").getByRole("link", { name: "Manage two-step sign-in" }),
  ).toBeInTheDocument();
  expect(row("Passkeys").getByText("2 passkeys")).toBeInTheDocument();
  expect(row("Passkeys").getByRole("link", { name: "Manage passkeys" })).toBeInTheDocument();
  const otherSessions = row("Other sessions");
  expect(otherSessions.getByText("Signed in on 2 other devices")).toBeInTheDocument();
  const signOut = otherSessions.getByRole("button", { name: "Sign out other devices" });
  expect(signOut).not.toHaveClass("bg-primary");
  await userEvent.click(signOut);
  expect(otherSessions.getByRole("button", { name: "Are you sure?" })).toHaveClass(
    "bg-destructive",
  );
});

test("switching a privacy section off saves it at once and confirms with a toast", async () => {
  const user = await prisma.user.create({ data: createUser() });
  const session = await prisma.session.create({
    data: { userId: user.id, expirationDate: getSessionExpirationDate() },
    select: { id: true },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  const cookie = `${parsed.name}=${parsed.value}`;

  renderSettings(
    { ...loaderData, user: { ...loaderData.user, id: user.id } },
    async ({ request }) => {
      request.headers.set("cookie", cookie);
      return action({
        request,
        params: {},
        context: {} as never,
        url: new URL(request.url),
        pattern: "/settings/profile",
      } as never);
    },
  );

  const playlists = screen.getByRole("switch", { name: "Playlists" });
  expect(playlists).toHaveAccessibleDescription("Your public playlists.");
  expect(playlists).toBeChecked();
  await userEvent.click(playlists);

  expect(await screen.findByText("Hidden from visitors.")).toBeInTheDocument();
  const saved = await prisma.profilePrivacy.findUnique({ where: { userId: user.id } });
  expect(saved).toMatchObject({ showPlaylists: false });
});

test("deleting the account goes through a dialog that starts on Cancel", async () => {
  renderSettings(loaderData);
  const trigger = screen.getByRole("button", { name: "Delete account…" });
  expect(trigger).toHaveClass("border-destructive", "text-destructive");
  expect(trigger).not.toHaveAttribute("name");

  await userEvent.click(trigger);
  const dialog = await screen.findByRole("alertdialog", { name: "Delete your account?" });
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  const confirm = within(dialog).getByRole("button", { name: "Delete account" });
  expect(confirm).toHaveAttribute("type", "submit");
  expect(confirm).toHaveAttribute("name", "intent");
  expect(confirm).toHaveAttribute("value", "delete-data");
  expect(confirm.closest("form")).toHaveAttribute("method", "post");

  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(trigger).toHaveFocus();
});
