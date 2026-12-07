import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { DEFAULT_PROFILE_PRIVACY, getProfilePrivacy } from "./profile-privacy.server.ts";

const MIGRATIONS_DIR = join(process.cwd(), "prisma", "migrations");
const TARGET_MIGRATION = "20261207000000_profile_most_played_and_bio";

type PrivacyRow = {
  userId: string;
  showMostPlayed: number;
  showTopArtists: number;
  showTotals: number;
  showRecentlyPlayed: number;
  showPlaylists: number;
};

let tempDir: string;
let rows: PrivacyRow[];
let columns: string[];
let userColumns: string[];

beforeAll(() => {
  const migrations = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const targetIndex = migrations.indexOf(TARGET_MIGRATION);
  if (targetIndex === -1) throw new Error(`${TARGET_MIGRATION} not found in ${MIGRATIONS_DIR}`);

  tempDir = mkdtempSync(join(tmpdir(), "profile-most-played-migration-"));
  const db = new DatabaseSync(join(tempDir, "migration.db"));
  db.exec("PRAGMA foreign_keys=ON;");
  for (const name of migrations.slice(0, targetIndex)) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, name, "migration.sql"), "utf8"));
  }

  // [userId, showTopTracks, showHeavyRotation]; the other four columns are set to
  // a per-row mix so the test can see they survive the table rebuild.
  const combos: Array<[string, number, number]> = [
    ["u_both", 1, 1],
    ["u_tt_off", 0, 1],
    ["u_hr_off", 1, 0],
    ["u_none", 0, 0],
  ];
  for (const id of [...combos.map(([userId]) => userId), "u_norow"]) {
    db.prepare(
      `INSERT INTO "User" ("id","email","username","createdAt","updatedAt")
       VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).run(id, `${id}@example.com`, id);
  }
  combos.forEach(([userId, topTracks, heavyRotation], index) => {
    db.prepare(
      `INSERT INTO "ProfilePrivacy"
         ("id","userId","showTopTracks","showHeavyRotation","showTopArtists","showTotals","showRecentlyPlayed","showPlaylists")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `pp_${userId}`,
      userId,
      topTracks,
      heavyRotation,
      index % 2,
      (index + 1) % 2,
      index < 2 ? 1 : 0,
      index < 2 ? 0 : 1,
    );
  });

  db.exec(readFileSync(join(MIGRATIONS_DIR, TARGET_MIGRATION, "migration.sql"), "utf8"));

  rows = db
    .prepare(
      `SELECT "userId","showMostPlayed","showTopArtists","showTotals","showRecentlyPlayed","showPlaylists"
       FROM "ProfilePrivacy" ORDER BY "userId"`,
    )
    .all() as PrivacyRow[];
  columns = (
    db.prepare(`PRAGMA table_info('ProfilePrivacy')`).all() as Array<{ name: string }>
  ).map((column) => column.name);
  userColumns = (db.prepare(`PRAGMA table_info('User')`).all() as Array<{ name: string }>).map(
    (column) => column.name,
  );
  db.close();
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe(`${TARGET_MIGRATION} migration`, () => {
  test("showMostPlayed is the AND of showTopTracks and showHeavyRotation; other columns kept", () => {
    expect(rows).toEqual([
      {
        userId: "u_both",
        showMostPlayed: 1,
        showTopArtists: 0,
        showTotals: 1,
        showRecentlyPlayed: 1,
        showPlaylists: 0,
      },
      {
        userId: "u_hr_off",
        showMostPlayed: 0,
        showTopArtists: 0,
        showTotals: 1,
        showRecentlyPlayed: 0,
        showPlaylists: 1,
      },
      {
        userId: "u_none",
        showMostPlayed: 0,
        showTopArtists: 1,
        showTotals: 0,
        showRecentlyPlayed: 0,
        showPlaylists: 1,
      },
      {
        userId: "u_tt_off",
        showMostPlayed: 0,
        showTopArtists: 1,
        showTotals: 0,
        showRecentlyPlayed: 1,
        showPlaylists: 0,
      },
    ]);
  });

  test("drops the two old columns, adds User.bio, and creates no row for a user without one", () => {
    expect(columns).not.toContain("showTopTracks");
    expect(columns).not.toContain("showHeavyRotation");
    expect(userColumns).toContain("bio");
    expect(rows.map((row) => row.userId)).not.toContain("u_norow");
  });

  test("a user without a row reads as all five switches on", async () => {
    const user = await prisma.user.create({ data: createUser(), select: { id: true } });
    expect(await getProfilePrivacy(user.id)).toEqual(DEFAULT_PROFILE_PRIVACY);
    expect(DEFAULT_PROFILE_PRIVACY).toEqual({
      showMostPlayed: true,
      showTopArtists: true,
      showRecentlyPlayed: true,
      showPlaylists: true,
      showTotals: true,
    });
  });
});
