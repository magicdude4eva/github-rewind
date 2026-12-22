import type { Summary } from "./summary";

const DAY = 86_400_000;
const LOCK_MS = 60_000;
const MISS_MS = 3_600_000;
export const MAX_CONCURRENT = 4;

/** Current year: refresh at most daily. Past years: frozen once fetched after 7 January. */
export function isStale(year: number, fetchedAt: number, now: number): boolean {
  return fetchedAt < Date.UTC(year + 1, 0, 8) && now - fetchedAt >= DAY;
}

export async function lookup(db: D1Database, login: string, year: number, now: number) {
  const [saved, optout, miss, pause] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT summary, fetched_at FROM rewinds WHERE login = ? AND year = ?").bind(login, year),
    db.prepare("SELECT 1 FROM optouts WHERE login = ?").bind(login),
    db.prepare("SELECT 1 FROM misses WHERE login = ? AND expires_at > ?").bind(login, now),
    db.prepare("SELECT until FROM pause WHERE id = 1"),
  ]);
  const row = saved!.results[0] as { summary: string; fetched_at: number } | undefined;
  return {
    saved: row ? { summary: JSON.parse(row.summary) as Summary, fetchedAt: row.fetched_at } : null,
    optedOut: optout!.results.length > 0,
    missing: miss!.results.length > 0,
    pausedUntil: ((pause!.results[0]?.until as number | undefined) ?? 0),
  };
}

/** Atomic: fails if this rewind is already being built or too many queries are running. */
export async function acquire(db: D1Database, id: string, owner: string, now: number): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO locks (id, owner, expires_at)
       SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM locks WHERE expires_at > ?4) < ?5
       ON CONFLICT (id) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
       WHERE locks.expires_at <= ?4`,
    )
    .bind(id, owner, now + LOCK_MS, now, MAX_CONCURRENT)
    .run();
  return result.meta.changes > 0;
}

export const release = (db: D1Database, id: string, owner: string) =>
  db.prepare("DELETE FROM locks WHERE id = ? AND owner = ?").bind(id, owner).run();

/** The opt-out check runs again here, in case someone opted out during the query. */
export const save = (db: D1Database, login: string, year: number, summary: Summary, now: number) =>
  db
    .prepare(
      `INSERT INTO rewinds (login, year, fetched_at, summary)
       SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM optouts WHERE login = ?1)
       ON CONFLICT (login, year) DO UPDATE SET fetched_at = excluded.fetched_at, summary = excluded.summary`,
    )
    .bind(login, year, now, JSON.stringify(summary))
    .run();

export const saveMiss = (db: D1Database, login: string, now: number) =>
  db
    .prepare("INSERT INTO misses (login, expires_at) VALUES (?, ?) ON CONFLICT (login) DO UPDATE SET expires_at = excluded.expires_at")
    .bind(login, now + MISS_MS)
    .run();

export const pauseUntil = (db: D1Database, until: number) =>
  db.prepare("UPDATE pause SET until = max(until, ?) WHERE id = 1").bind(until).run();

/** Removes everything saved about these people and keeps new rewinds from being built. */
export async function optOut(db: D1Database, logins: string[]) {
  if (!logins.length) return;
  const list = JSON.stringify(logins.map((login) => login.toLowerCase()));
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO optouts (login) SELECT value FROM json_each(?)").bind(list),
    db.prepare("DELETE FROM rewinds WHERE login IN (SELECT value FROM json_each(?))").bind(list),
  ]);
}

/** Counting reads every row, so it runs on a schedule and not for each visitor. */
export const countRewinds = (db: D1Database) =>
  db.prepare("UPDATE stats SET (rewinds, people) = (SELECT count(*), count(DISTINCT login) FROM rewinds) WHERE id = 1").run();

export const readStats = (db: D1Database) =>
  db.prepare("SELECT rewinds, people FROM stats WHERE id = 1").first<{ rewinds: number; people: number }>();

export const cleanup = (db: D1Database, now: number) =>
  db.batch([
    db.prepare("DELETE FROM locks WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM misses WHERE expires_at <= ?").bind(now),
  ]);
