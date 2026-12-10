import { parseString } from "set-cookie-parser";
import { describe, expect, test } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { action, clientAction, loader } from "./profile.index.tsx";

const PATH = "/settings/profile";

async function createAccount() {
  const user = await prisma.user.create({ data: createUser() });
  const session = await prisma.session.create({
    data: { userId: user.id, expirationDate: getSessionExpirationDate() },
    select: { id: true },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return { userId: user.id, cookie: `${parsed.name}=${parsed.value}` };
}

function args(request: Request) {
  return {
    request,
    params: {},
    context: {} as never,
    url: new URL(request.url),
    pattern: PATH,
  };
}

function submitPrivacy(cookie: string, checked: string[]) {
  const body = new FormData();
  body.set("intent", "privacy-update");
  for (const name of checked) body.set(name, "on");
  return action(
    args(new Request(`http://localhost${PATH}`, { method: "POST", body, headers: { cookie } })),
  );
}

const ALL_OFF = {
  showMostPlayed: false,
  showTopArtists: false,
  showRecentlyPlayed: false,
  showPlaylists: false,
  showTotals: false,
};
const ALL_ON = {
  showMostPlayed: true,
  showTopArtists: true,
  showRecentlyPlayed: true,
  showPlaylists: true,
  showTotals: true,
};

describe("privacy-update action", () => {
  test("Most played off and the rest on persists exactly that; an empty submit turns all off", async () => {
    const { userId, cookie } = await createAccount();
    await submitPrivacy(cookie, [
      "showTopArtists",
      "showRecentlyPlayed",
      "showPlaylists",
      "showTotals",
    ]);

    const row = await prisma.profilePrivacy.findUnique({ where: { userId } });
    expect(row).toMatchObject({ ...ALL_ON, showMostPlayed: false });

    await submitPrivacy(cookie, []);
    const updated = await prisma.profilePrivacy.findUnique({ where: { userId } });
    expect(updated).toMatchObject(ALL_OFF);
  });

  test("user A cannot write user B's row", async () => {
    const a = await createAccount();
    const b = await createAccount();
    await prisma.profilePrivacy.create({ data: { userId: b.userId } });

    const body = new FormData();
    body.set("intent", "privacy-update");
    body.set("userId", b.userId); // attacker-supplied field must be ignored
    await action(
      args(
        new Request(`http://localhost${PATH}`, {
          method: "POST",
          body,
          headers: { cookie: a.cookie },
        }),
      ),
    );

    const bRow = await prisma.profilePrivacy.findUnique({ where: { userId: b.userId } });
    expect(bRow).toMatchObject(ALL_ON);
    const aRow = await prisma.profilePrivacy.findUnique({ where: { userId: a.userId } });
    expect(aRow).toMatchObject(ALL_OFF);
  });

  test("a single switch from the profile changes only that field, for the session user only", async () => {
    const a = await createAccount();
    const b = await createAccount();
    await prisma.profilePrivacy.create({ data: { userId: b.userId } });

    const body = new FormData();
    body.set("intent", "privacy-update");
    body.set("section", "showTopArtists");
    body.set("userId", b.userId); // attacker-supplied field must be ignored
    await action(
      args(
        new Request(`http://localhost${PATH}`, {
          method: "POST",
          body,
          headers: { cookie: a.cookie },
        }),
      ),
    );
    expect(await prisma.profilePrivacy.findUnique({ where: { userId: a.userId } })).toMatchObject({
      ...ALL_ON,
      showTopArtists: false,
    });
    expect(await prisma.profilePrivacy.findUnique({ where: { userId: b.userId } })).toMatchObject(
      ALL_ON,
    );

    // Switching it back on leaves the others as they were.
    await prisma.profilePrivacy.update({
      where: { userId: a.userId },
      data: { showTotals: false },
    });
    const on = new FormData();
    on.set("intent", "privacy-update");
    on.set("section", "showTopArtists");
    on.set("visible", "on");
    await action(
      args(
        new Request(`http://localhost${PATH}`, {
          method: "POST",
          body: on,
          headers: { cookie: a.cookie },
        }),
      ),
    );
    expect(await prisma.profilePrivacy.findUnique({ where: { userId: a.userId } })).toMatchObject({
      ...ALL_ON,
      showTotals: false,
    });
  });

  test("an unknown section is rejected with a 400 and saves nothing", async () => {
    const { userId, cookie } = await createAccount();
    const body = new FormData();
    body.set("intent", "privacy-update");
    body.set("section", "showEverything");
    const response = (await action(
      args(new Request(`http://localhost${PATH}`, { method: "POST", body, headers: { cookie } })),
    )) as { init: ResponseInit | null };
    expect(response.init?.status).toBe(400);
    expect(await prisma.profilePrivacy.findUnique({ where: { userId } })).toBeNull();
  });

  test("loader returns current settings, defaulting to all five true when no row exists", async () => {
    const { userId, cookie } = await createAccount();
    const request = new Request(`http://localhost${PATH}`, { headers: { cookie } });
    const result = (await loader(args(request) as never)) as {
      profilePrivacy: Record<string, boolean>;
    };
    expect(result.profilePrivacy).toEqual(ALL_ON);

    await prisma.profilePrivacy.create({ data: { userId, showTopArtists: false } });
    const after = (await loader(args(request) as never)) as {
      profilePrivacy: Record<string, boolean>;
    };
    expect(after.profilePrivacy.showTopArtists).toBe(false);
  });
});

function submitProfile(cookie: string, fields: Record<string, string>) {
  const body = new FormData();
  body.set("intent", "update-profile");
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return action(
    args(new Request(`http://localhost${PATH}`, { method: "POST", body, headers: { cookie } })),
  );
}

describe("update-profile action: About you (bio)", () => {
  async function accountWithUsername() {
    const account = await createAccount();
    const { username } = await prisma.user.findUniqueOrThrow({
      where: { id: account.userId },
      select: { username: true },
    });
    return { ...account, username };
  }

  test("stores a 160-character bio", async () => {
    const { userId, cookie, username } = await accountWithUsername();
    const bio = "a".repeat(160);
    await submitProfile(cookie, { username, bio });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.bio).toBe(bio);
  });

  test("rejects a 161-character bio with a field error and saves nothing", async () => {
    const { userId, cookie, username } = await accountWithUsername();
    await prisma.user.update({ where: { id: userId }, data: { bio: "before" } });

    const response = (await submitProfile(cookie, { username, bio: "a".repeat(161) })) as {
      init: ResponseInit | null;
      data: { result: { error?: Record<string, string[] | null> } };
    };

    expect(response.init?.status).toBe(400);
    expect(response.data.result.error?.bio?.length).toBeGreaterThan(0);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.bio).toBe("before");
  });

  test("an empty bio clears it to null", async () => {
    const { userId, cookie, username } = await accountWithUsername();
    await prisma.user.update({ where: { id: userId }, data: { bio: "before" } });

    await submitProfile(cookie, { username, bio: "" });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.bio).toBeNull();
  });
});

describe("privacy-update clientAction when the save fails", () => {
  function failedSave(body: FormData) {
    const request = new Request(`http://localhost${PATH}`, { method: "POST", body });
    return clientAction({
      ...args(request),
      serverAction: () => Promise.reject(new TypeError("Failed to fetch")),
    } as never);
  }

  test("a profile switch save (with section) gets an error result for its toast", async () => {
    const body = new FormData();
    body.set("intent", "privacy-update");
    body.set("section", "showMostPlayed");
    const result = (await failedSave(body)) as unknown as {
      data: { result: { status: string } };
      init: { status: number };
    };
    expect(result.data.result.status).toBe("error");
    expect(result.init.status).toBe(503);
  });

  test("a settings form save (no section) still throws, so it fails visibly", async () => {
    const body = new FormData();
    body.set("intent", "privacy-update");
    body.set("showMostPlayed", "on");
    await expect(failedSave(body)).rejects.toThrow("Failed to fetch");
  });
});
