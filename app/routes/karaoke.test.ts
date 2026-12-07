import { describe, expect, test } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { createTrack } from "#tests/db-utils.ts";
import { createKaraokeTrack, createUserWithCookie } from "#tests/karaoke-fixtures.ts";
import { loader } from "./karaoke.tsx";

async function load(cookie: string, qs = "") {
  const result = await loader({
    request: new Request(`http://localhost/karaoke${qs}`, { headers: { cookie } }),
    params: {},
    context: {},
  } as never);
  return result as Awaited<ReturnType<typeof loader>>;
}

describe("/karaoke loader", () => {
  test("lists only tracks with a TrackKaraoke and handles null current version", async () => {
    const { cookie } = await createUserWithCookie();
    const ready = await createKaraokeTrack("K Ready", { version: { status: "ready" } });
    const orphan = await createKaraokeTrack("K NoVersion", { version: null });
    const plain = await createTrack("K Plain");
    const draft = await createKaraokeTrack("K Draft", { version: { status: "draft" } });
    const noVideo = await createKaraokeTrack("K NoVideo", {
      version: { status: "ready", video: false },
    });

    const { items } = await load(cookie);
    const ids = items.map((i) => i.trackId);
    expect(ids).toContain(ready.id);
    expect(ids).toContain(orphan.id);
    expect(ids).not.toContain(plain.id);
    expect(items.find((i) => i.trackId === orphan.id)).toMatchObject({
      status: null,
      language: null,
      canStart: false,
      reason: "No karaoke yet",
    });
    expect(items.find((i) => i.trackId === ready.id)).toMatchObject({
      status: "ready",
      canStart: true,
      reason: null,
    });
    // Every row that cannot start says why.
    expect(items.find((i) => i.trackId === draft.id)).toMatchObject({
      canStart: false,
      reason: "Draft",
    });
    expect(items.find((i) => i.trackId === noVideo.id)).toMatchObject({
      canStart: false,
      reason: "No video",
    });
  });

  test("applies language and status filters against the current version", async () => {
    const { cookie } = await createUserWithCookie();
    const enReady = await createKaraokeTrack("F enReady", {
      version: { status: "ready", language: "en" },
    });
    const frDraft = await createKaraokeTrack("F frDraft", {
      version: { status: "draft", language: "fr" },
    });
    const none = await createKaraokeTrack("F none", { version: null });

    const en = (await load(cookie, "?language=en")).items.map((i) => i.trackId);
    expect(en).toContain(enReady.id);
    expect(en).not.toContain(frDraft.id);
    expect(en).not.toContain(none.id);

    const draft = (await load(cookie, "?status=draft")).items.map((i) => i.trackId);
    expect(draft).toContain(frDraft.id);
    expect(draft).not.toContain(enReady.id);

    const both = (await load(cookie, "?language=fr&status=ready")).items.map((i) => i.trackId);
    expect(both).not.toContain(frDraft.id);
    expect(both).not.toContain(enReady.id);

    const bogus = await load(cookie, "?language=xx&status=yy");
    expect(bogus.language).toBe("all");
    expect(bogus.status).toBe("all");
  });

  test("searches by title or artist and pages with a cursor", async () => {
    const { cookie } = await createUserWithCookie();
    const tag = `pg${Date.now().toString(36)}`;
    const created = [];
    for (let i = 0; i < 31; i++) {
      created.push(await createKaraokeTrack(`${tag.toUpperCase()} song ${i}`, { version: null }));
    }
    const other = await createKaraokeTrack(`Other ${tag}x`, { version: null });

    // Title search is case-insensitive; blank q is ignored.
    const first = await load(cookie, `?q=${tag}%20`);
    expect(first.q).toBe(tag);
    expect(first.items).toHaveLength(30);
    expect(first.nextCursor).not.toBeNull();
    const second = await load(cookie, `?q=${tag}&cursor=${first.nextCursor}`);
    expect(second.nextCursor).toBeNull();
    const firstIds = first.items.map((i) => i.trackId);
    const secondIds = second.items.map((i) => i.trackId);
    expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);
    const allIds = [...firstIds, ...secondIds];
    expect(new Set(allIds)).toEqual(new Set([...created.map((t) => t.id), other.id]));

    // An unknown cursor is the first page, not an error.
    const unknown = await load(cookie, `?q=${tag}&cursor=does-not-exist`);
    expect(unknown.items.map((i) => i.trackId)).toEqual(firstIds);

    const blank = await load(cookie, "?q=%20%20");
    expect(blank.q).toBe("");

    const artist = await prisma.artist.findFirstOrThrow({
      where: { tracks: { some: { id: other.id } } },
      select: { name: true },
    });
    const byArtist = await load(cookie, `?q=${encodeURIComponent(artist.name)}`);
    expect(byArtist.items.map((i) => i.trackId)).toEqual([other.id]);
  });

  test("rows carry the words, editor version and singable filter the list shows", async () => {
    const { cookie } = await createUserWithCookie();
    const tag = `rw${Date.now().toString(36)}`;
    const ready = await createKaraokeTrack(`${tag} ready`, {
      version: { status: "ready", language: "fr" },
    });
    const noVideo = await createKaraokeTrack(`${tag} novideo`, {
      version: { status: "ready", video: false },
    });
    const draft = await createKaraokeTrack(`${tag} draft`, { version: { status: "draft" } });
    const pointerless = await createKaraokeTrack(`${tag} pointerless`, { version: null });
    const versionData = {
      trackId: pointerless.id,
      language: "en",
      source: "paste",
      lyricsText: "la",
      lines: "[]",
      status: "draft",
    };
    // The newer version is created first, so only createdAt ordering picks it.
    const latest = await prisma.trackKaraokeVersion.create({
      data: { ...versionData, createdAt: new Date("2026-02-01T00:00:00Z") },
    });
    await prisma.trackKaraokeVersion.create({
      data: { ...versionData, createdAt: new Date("2026-01-01T00:00:00Z") },
    });
    const empty = await createKaraokeTrack(`${tag} empty`, { version: null });

    const { items } = await load(cookie, `?q=${tag}`);
    const row = (id: string) => items.find((i) => i.trackId === id)!;
    const current = await prisma.trackKaraoke.findUniqueOrThrow({
      where: { trackId: ready.id },
      select: { currentVersionId: true },
    });
    expect(row(ready.id)).toMatchObject({
      badge: "Ready",
      languageLabel: "French",
      editorVersionId: current.currentVersionId,
    });
    expect(row(noVideo.id)).toMatchObject({ badge: "No video", languageLabel: "English" });
    expect(row(draft.id)).toMatchObject({ badge: "Draft" });
    expect(row(pointerless.id)).toMatchObject({
      badge: "No karaoke yet",
      languageLabel: null,
      editorVersionId: latest.id,
    });
    expect(row(empty.id)).toMatchObject({ editorVersionId: null });

    // "Ready to sing" means singable: ready without a video is left out.
    const singable = (await load(cookie, `?q=${tag}&status=ready`)).items.map((i) => i.trackId);
    expect(singable).toEqual([ready.id]);
  });

  test("hasAnyKaraoke tells an empty library apart from a filter that matches nothing", async () => {
    const { cookie } = await createUserWithCookie();
    await prisma.trackKaraoke.deleteMany();
    const none = await load(cookie);
    expect(none.items).toEqual([]);
    expect(none.hasAnyKaraoke).toBe(false);

    await createKaraokeTrack("Lonely draft", { version: { status: "draft" } });
    const noMatch = await load(cookie, "?status=ready&q=zzz-nothing");
    expect(noMatch.items).toEqual([]);
    expect(noMatch.hasAnyKaraoke).toBe(true);
  });
});
