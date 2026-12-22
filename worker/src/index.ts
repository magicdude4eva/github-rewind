import { fetchOptOuts, fetchYear, RateLimited, type GitHubEnv } from "./github";
import { picture } from "./picture";
import { sharePage } from "./share";
import * as store from "./store";
import { summarize } from "./summary";

export interface Env extends GitHubEnv {
  DB: D1Database;
  CREATE_LIMIT: RateLimit;
  ALLOWED_ORIGIN: string;
  /** Bot protection for new rewinds. Off while this is empty. */
  TURNSTILE_SECRET?: string;
  /** Opt-out requests are issues with the label "opt-out" in this repository. */
  OPT_OUT_REPO?: string;
}

/** Stop building new rewinds when this few points are left. */
const RESERVE = 500;
const ROUTE = /^\/api\/rewind\/([a-z\d][a-z\d_-]{0,38})\/(\d{4})$/i;
/** Links to share: /name/2026 with a preview, and its picture /name/2026.png */
const SHARE_ROUTE = /^\/([a-z\d][a-z\d_-]{0,38})\/(\d{4})(\.png)?$/i;
const FIRST_YEAR = 2008;

function json(env: Env, status: number, body: unknown, headers: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: {
      "access-control-allow-origin": env.ALLOWED_ORIGIN,
      "access-control-expose-headers": "Retry-After",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
      ...headers,
    },
  });
}

const wait = (env: Env, status: number, state: string, seconds: number) =>
  json(env, status, { state }, { "retry-after": String(Math.max(1, Math.ceil(seconds))) });

async function isHuman(env: Env, request: Request): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true;
  const response = request.headers.get("x-turnstile-token");
  if (!response || response.length > 2048) return false;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) return false;
  const result = await res.json<{ success: boolean; action?: string; hostname?: string }>();
  return result.success && result.action === "rewind" && result.hostname === new URL(env.ALLOWED_ORIGIN).hostname;
}

/** Only shows saved rewinds: a shared link never costs GitHub quota. */
async function share(env: Env, ctx: ExecutionContext, url: URL, match: RegExpExecArray): Promise<Response> {
  const login = match[1]!.toLowerCase();
  const year = Number(match[2]);
  const { saved, optedOut } = await store.lookup(env.DB, login, year, Date.now());
  const summary = optedOut ? null : (saved?.summary ?? null);
  const version = saved?.fetchedAt ?? 0;
  if (!match[3]) return sharePage(env.ALLOWED_ORIGIN, `${url.origin}/${summary?.login ?? login}/${year}`, login, year, summary, version);
  if (!summary) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

  const key = `${url.origin}/${login}/${year}.png?v=${version}`;
  const cached = await caches.default.match(key);
  if (cached) return cached;
  const response = new Response(picture(summary), {
    headers: { "content-type": "image/png", "cache-control": "public, max-age=3600", "x-robots-tag": "noindex", "x-content-type-options": "nosniff" },
  });
  ctx.waitUntil(caches.default.put(key, response.clone()));
  return response;
}

/**
 * GET  returns a saved rewind and never calls GitHub.
 * POST builds or refreshes one if needed. 202 means: try again after Retry-After.
 */
async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": env.ALLOWED_ORIGIN,
        "access-control-allow-methods": "GET, POST",
        "access-control-allow-headers": "x-turnstile-token",
        "access-control-max-age": "86400",
      },
    });
  }
  const url = new URL(request.url);
  const shared = SHARE_ROUTE.exec(url.pathname);
  if (shared && (request.method === "GET" || request.method === "HEAD")) return share(env, ctx, url, shared);
  if (url.pathname === "/") return Response.redirect(env.ALLOWED_ORIGIN, 302);
  if (url.pathname === "/api/stats" && request.method === "GET") return json(env, 200, await store.readStats(env.DB));
  const match = ROUTE.exec(url.pathname);
  if (!match) return json(env, 404, { state: "bad_request" });
  if (request.method !== "GET" && request.method !== "POST") return json(env, 405, { state: "bad_request" });

  const now = Date.now();
  const login = match[1]!.toLowerCase();
  const year = Number(match[2]);
  if (year < FIRST_YEAR || year > new Date(now).getUTCFullYear()) return json(env, 400, { state: "bad_year" });

  const found = await store.lookup(env.DB, login, year, now);
  if (found.optedOut) return json(env, 410, { state: "opted_out" });
  const stale = found.saved !== null && store.isStale(year, found.saved.fetchedAt, now);
  const savedResponse = () => json(env, 200, { state: "ready", stale, ...found.saved });
  if (found.saved && (!stale || request.method === "GET")) return savedResponse();
  if (request.method === "GET") return json(env, 404, { state: "not_built" });
  if (found.missing) return json(env, 404, { state: "no_such_user" });

  // From here on the request may cost GitHub quota. An old copy beats an error.
  const refuse = (status: number, state: string, seconds: number) =>
    found.saved ? savedResponse() : wait(env, status, state, seconds);

  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await env.CREATE_LIMIT.limit({ key: ip })).success) return refuse(429, "too_many_requests", 60);
  if (found.pausedUntil > now) return refuse(503, "paused", (found.pausedUntil - now) / 1000);
  if (!(await isHuman(env, request))) return found.saved ? savedResponse() : json(env, 403, { state: "check_failed" });

  const lock = `${login}/${year}`;
  const owner = crypto.randomUUID();
  if (!(await store.acquire(env.DB, lock, owner, now))) return refuse(202, "building", 3);
  try {
    const { user, mergedPrs, quota } = await fetchYear(env, login, year, now);
    if (quota && quota.remaining <= RESERVE) await store.pauseUntil(env.DB, quota.resetAt);
    if (!user) {
      await store.saveMiss(env.DB, login, now);
      return json(env, 404, { state: "no_such_user" });
    }
    const summary = summarize(user, mergedPrs, year, new Date(now).toISOString().slice(0, 10));
    await store.save(env.DB, login, year, summary, now);
    return json(env, 200, { state: "ready", stale: false, summary, fetchedAt: now });
  } catch (error) {
    if (error instanceof RateLimited) {
      await store.pauseUntil(env.DB, error.until);
      return refuse(503, "paused", (error.until - now) / 1000);
    }
    console.error(error instanceof Error ? error.message : "unknown error");
    return refuse(502, "github_error", 30);
  } finally {
    await store.release(env.DB, lock, owner);
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "unknown error");
      return json(env, 500, { state: "error" });
    }
  },
  async scheduled(_event, env) {
    const now = Date.now();
    await store.cleanup(env.DB, now);
    try {
      if (env.OPT_OUT_REPO) await store.optOut(env.DB, await fetchOptOuts(env, env.OPT_OUT_REPO, now));
    } finally {
      await store.countRewinds(env.DB);
    }
  },
} satisfies ExportedHandler<Env>;
