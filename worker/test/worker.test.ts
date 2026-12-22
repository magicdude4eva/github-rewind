import { applyD1Migrations } from "cloudflare:test";
import { env as rawEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { acquire, isStale, MAX_CONCURRENT } from "../src/store";
import { summarize, withCommas, type GitHubUser } from "../src/summary";

const base = rawEnv as unknown as Env & { TEST_MIGRATIONS: any };
let env: Env;
let github: ReturnType<typeof vi.fn>;

const day = (date: string, contributionCount: number) => ({ date, contributionCount });
const repo = (nameWithOwner: string, totalCount: number, lang: string | null, isPrivate = false) => ({
  contributions: { totalCount },
  repository: { nameWithOwner, isPrivate, stargazerCount: 1, primaryLanguage: lang ? { name: lang, color: null } : null },
});
function user(over: Partial<GitHubUser["current"]> = {}): GitHubUser {
  return {
    login: "Octo", name: "Octo", avatarUrl: "https://x/a.png", createdAt: "2015-02-03T00:00:00Z",
    current: {
      totalCommitContributions: 9, totalIssueContributions: 0, totalPullRequestContributions: 1,
      totalPullRequestReviewContributions: 0, totalRepositoryContributions: 0, restrictedContributionsCount: 0,
      contributionCalendar: { totalContributions: 10, weeks: [
        { contributionDays: [day("2025-03-01", 1), day("2025-03-02", 2), day("2025-03-03", 0)] },
        { contributionDays: [day("2025-03-04", 5), day("2025-03-05", 1), day("2025-03-06", 1)] },
      ] },
      commitContributionsByRepository: [repo("a/small", 2, "Go"), repo("a/big", 6, "Rust"), repo("a/secret", 99, "C", true)],
      ...over,
    },
    previous: { contributionCalendar: { totalContributions: 4 } },
  };
}
const reply = (u: GitHubUser | null, remaining = 4000, errors?: unknown) =>
  Response.json({
    data: { rateLimit: { remaining, resetAt: new Date(Date.now() + 1_800_000).toISOString() }, user: u, mergedPrs: { issueCount: 1 } },
    ...(errors ? { errors } : {}),
  });
const ctx = { waitUntil: () => {} } as any;
const call = (method: string, path: string, headers = {}) =>
  worker.fetch!(new Request(`https://w/api/rewind/${path}`, { method, headers }) as any, env, ctx) as Promise<Response>;

beforeEach(async () => {
  await applyD1Migrations(base.DB, base.TEST_MIGRATIONS);
  await base.DB.batch(["rewinds", "locks", "misses", "optouts"].map((t) => base.DB.prepare(`DELETE FROM ${t}`)));
  await base.DB.prepare("UPDATE pause SET until = 0").run();
  env = { ...base, DB: base.DB, GITHUB_TOKEN: "test-token", CREATE_LIMIT: { limit: async () => ({ success: true }) } as any };
  github = vi.fn(async () => reply(user()));
  vi.stubGlobal("fetch", github);
});
afterEach(() => vi.unstubAllGlobals());

describe("summary", () => {
  it("finds the streak, peaks and languages, and hides private repos", () => {
    const s = summarize(user(), 1, 2025, "2026-05-01");
    expect(s.longestStreak).toEqual({ days: 3, from: "2025-03-04", to: "2025-03-06" });
    expect(s.busiestDay).toEqual({ date: "2025-03-04", count: 5 });
    expect(s.busiestMonth).toBe(3);
    expect(s.activeDays).toBe(5);
    expect(s.topLanguages.map((l) => [l.name, l.share])).toEqual([["Rust", 0.75], ["Go", 0.25]]);
    expect(JSON.stringify(s)).not.toContain("secret");
  });
  it("ignores future days", () => {
    const s = summarize(user(), 0, 2025, "2025-03-04");
    expect(s.through).toBe("2025-03-04");
    expect(s.calendar).toHaveLength(4);
  });
  it("handles an empty year", () => {
    const s = summarize(user({ totalCommitContributions: 0, totalPullRequestContributions: 0, commitContributionsByRepository: [],
      contributionCalendar: { totalContributions: 0, weeks: [{ contributionDays: [day("2025-01-01", 0)] }] } }), 0, 2025, "2026-01-01");
    expect(s).toMatchObject({ type: "quiet", busiestDay: null, busiestMonth: null, longestStreak: null, topLanguages: [] });
  });
});

describe("refresh rule", () => {
  it("refreshes daily until 7 January, then freezes", () => {
    const hour = 3_600_000;
    const dec = Date.UTC(2026, 11, 22);
    expect(isStale(2026, dec, dec + 23 * hour)).toBe(false);
    expect(isStale(2026, dec, dec + 24 * hour)).toBe(true);
    expect(isStale(2026, dec, Date.UTC(2027, 5, 1))).toBe(true);
    expect(isStale(2026, Date.UTC(2027, 0, 8), Date.UTC(2028, 0, 1))).toBe(false);
  });
});

describe("api", () => {
  it("builds once, then serves the saved copy for any casing", async () => {
    expect((await call("GET", "octo/2025")).status).toBe(404);
    expect(github).not.toHaveBeenCalled();
    expect((await call("POST", "octo/2025")).status).toBe(200);
    const again = await call("POST", "OCTO/2025");
    expect(await again.json()).toMatchObject({ state: "ready", stale: false, summary: { total: 10 } });
    expect(github).toHaveBeenCalledTimes(1);
  });
  it("merges simultaneous requests", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    github.mockImplementation(async () => { await gate; return reply(user()); });
    const all = Array.from({ length: 5 }, () => call("POST", "octo/2025"));
    await vi.waitFor(() => expect(github).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 100));
    finish();
    const statuses = (await Promise.all(all)).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 202, 202, 202, 202]);
    expect(github).toHaveBeenCalledTimes(1);
  });
  it("caps concurrency and recovers expired locks", async () => {
    const got = await Promise.all(Array.from({ length: 10 }, (_, i) => acquire(env.DB, `u${i}`, "o", 1000)));
    expect(got.filter(Boolean)).toHaveLength(MAX_CONCURRENT);
    expect(await acquire(env.DB, "u0", "o2", 1000 + 60_000)).toBe(true);
  });
  it("pauses new rewinds at the reserve but serves saved ones", async () => {
    github.mockImplementation(async () => reply(user(), 500));
    expect((await call("POST", "octo/2025")).status).toBe(200);
    const paused = await call("POST", "other/2025");
    expect(paused.status).toBe(503);
    expect(Number(paused.headers.get("retry-after"))).toBeGreaterThan(1000);
    expect((await call("POST", "octo/2025")).status).toBe(200);
    expect(github).toHaveBeenCalledTimes(1);
  });
  it("obeys retry-after from GitHub", async () => {
    github.mockImplementation(async () => new Response("", { status: 403, headers: { "retry-after": "120" } }));
    expect((await call("POST", "octo/2025")).status).toBe(503);
    expect((await call("POST", "other/2025")).status).toBe(503);
    expect(github).toHaveBeenCalledTimes(1);
  });
  it("remembers unknown users", async () => {
    github.mockImplementation(async () => reply(null, 4000, [{ type: "NOT_FOUND", message: "x" }]));
    for (let i = 0; i < 2; i++) expect((await call("POST", "nobody/2025")).status).toBe(404);
    expect(github).toHaveBeenCalledTimes(1);
  });
  it("does not save partial data, and releases the lock", async () => {
    github.mockImplementationOnce(async () => reply(user(), 4000, [{ type: "SERVICE_UNAVAILABLE", message: "x" }]));
    expect((await call("POST", "octo/2025")).status).toBe(502);
    expect((await call("GET", "octo/2025")).status).toBe(404);
    expect((await call("POST", "octo/2025")).status).toBe(200);
  });
  it("serves the old copy when a refresh fails", async () => {
    const year = new Date().getUTCFullYear();
    await call("POST", `octo/${year}`);
    await env.DB.prepare("UPDATE rewinds SET fetched_at = fetched_at - 90000000").run();
    github.mockImplementation(async () => new Response("", { status: 500 }));
    const res = await call("POST", `octo/${year}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ stale: true });
    expect(github).toHaveBeenCalledTimes(2);
  });
  it("respects opt-outs, limits and the bot check without calling GitHub", async () => {
    await env.DB.prepare("INSERT INTO optouts VALUES ('octo')").run();
    expect((await call("POST", "Octo/2025")).status).toBe(410);
    env.TURNSTILE_SECRET = "s";
    expect((await call("POST", "other/2025")).status).toBe(403);
    env.CREATE_LIMIT = { limit: async () => ({ success: false }) } as any;
    expect((await call("POST", "other/2025")).status).toBe(429);
    expect(github).not.toHaveBeenCalled();
  });
  it("rejects bad names and years", async () => {
    expect((await call("POST", "a%20is:private/2025")).status).toBe(404);
    expect((await call("POST", "octo/2007")).status).toBe(400);
    expect((await call("POST", "octo/2999")).status).toBe(400);
    expect(github).not.toHaveBeenCalled();
  });
});

const open = (path: string) => worker.fetch!(new Request(`https://w${path}`) as any, env, ctx) as Promise<Response>;

describe("shared links", () => {
  it("writes large numbers with commas", () => {
    expect([0, 999, 1000, 1234567].map(withCommas)).toEqual(["0", "999", "1,000", "1,234,567"]);
  });
  it("shows a preview with a picture for a saved rewind", async () => {
    await call("POST", "octo/2025");
    github.mockClear();
    const html = await (await open("/octo/2025")).text();
    expect(html).toContain("<title>Octo's 2025 on GitHub</title>");
    const text = (page: string) => /og:description" content="([^"]+)"/.exec(page)![1]!;
    expect(text(html)).toMatch(/^10 contributions, 5 active days, a 3-day streak, mostly Rust\. /);
    for (const page of [html, await (await open("/nobody/2025")).text()]) {
      expect(text(page).length).toBeGreaterThanOrEqual(100);
      expect(text(page).length).toBeLessThanOrEqual(160);
      expect(page).toContain(`twitter:description" content="${text(page)}"`);
    }
    expect(html).toContain('href="https://rewind.naschenweng.eu/?u=octo&amp;y=2025"');
    const image = /og:image" content="https:\/\/w([^"]+)"/.exec(html)![1]!;
    const res = await open(image);
    expect(res.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(1, 4)]).toEqual([80, 78, 71]);
    expect(new DataView(bytes.buffer).getUint32(16)).toBe(1200);
    const start = new TextDecoder("latin1").decode(bytes).indexOf("IDAT");
    const data = bytes.slice(start + 4, start + 4 + new DataView(bytes.buffer).getUint32(start - 4));
    // Also fails on a wrong checksum.
    const raw = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
    expect(raw.byteLength).toBe(1201 * 630);
    expect(github).not.toHaveBeenCalled();
  });
  it("never calls GitHub or names anyone when nothing is saved", async () => {
    const html = await (await open("/nobody/2025")).text();
    expect(html).toContain("<title>Github Rewind: ");
    expect((await open("/nobody/2025.png")).status).toBe(404);
    expect(github).not.toHaveBeenCalled();
  });
  it("rejects names that could break out of the page", async () => {
    expect((await open("/%22%3E%3Cscript%3E/2025")).status).toBe(404);
  });
});

describe("opting out", () => {
  it("deletes saved rewinds of issue authors only, and keeps them out", async () => {
    await call("POST", "octo/2025");
    await call("POST", "other/2025");
    github.mockImplementation(async () => Response.json({ data: { repository: { issues: { nodes: [
      { author: { __typename: "User", login: "Octo" } }, { author: { __typename: "Bot", login: "other" } }, { author: null },
    ] } } } }));
    await worker.scheduled!({} as any, env, ctx);
    expect((await call("GET", "octo/2025")).status).toBe(410);
    expect((await call("POST", "octo/2025")).status).toBe(410);
    expect((await open("/octo/2025.png")).status).toBe(404);
    expect(await (await open("/octo/2025")).text()).not.toContain("Octo");
    expect((await call("GET", "other/2025")).status).toBe(200);
  });
});

describe("bot check", () => {
  const answer = (over = {}) => ({ success: true, action: "rewind", hostname: "rewind.naschenweng.eu", ...over });
  const withCheck = (result: unknown) => {
    env.TURNSTILE_SECRET = "test";
    github.mockImplementation(async (url: string) => (String(url).includes("turnstile") ? Response.json(result) : reply(user())));
  };
  it("builds only with a valid token for this site and action", async () => {
    withCheck(answer());
    expect((await call("POST", "octo/2025")).status).toBe(403);
    expect((await call("POST", "octo/2025", { "x-turnstile-token": "t" })).status).toBe(200);
  });
  it.each([{ success: false }, { action: "login" }, { hostname: "evil.example" }])("refuses %o", async (over) => {
    withCheck(answer(over));
    expect((await call("POST", "octo/2025", { "x-turnstile-token": "t" })).status).toBe(403);
  });
  it("isn't needed for saved rewinds", async () => {
    await call("POST", "octo/2025");
    withCheck(answer());
    expect((await call("GET", "octo/2025")).status).toBe(200);
  });
});

describe("stats", () => {
  it("counts rewinds and people on schedule, without opt-outs, even if GitHub fails", async () => {
    await call("POST", "octo/2025");
    await call("POST", "octo/2024");
    await call("POST", "other/2025");
    const stats = async () => (await open("/api/stats")).json();
    github.mockImplementation(async () => new Response("", { status: 500 }));
    await expect(worker.scheduled!({} as any, env, ctx)).rejects.toThrow();
    expect(await stats()).toEqual({ rewinds: 3, people: 2 });
    github.mockImplementation(async () => Response.json({ data: { repository: { issues: { nodes: [{ author: { __typename: "User", login: "octo" } }] } } } }));
    await worker.scheduled!({} as any, env, ctx);
    expect(await stats()).toEqual({ rewinds: 1, people: 1 });
  });
});
