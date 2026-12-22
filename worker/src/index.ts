import { fetchYear, RateLimited, type GitHubEnv } from "./github";
import * as store from "./store";
import { summarize } from "./summary";

export interface Env extends GitHubEnv {
  DB: D1Database;
  CREATE_LIMIT: RateLimit;
  ALLOWED_ORIGIN: string;
  TURNSTILE_SECRET?: string;
}

/** Stop building new rewinds when this few points are left. */
const RESERVE = 500;
const ROUTE = /^\/api\/rewind\/([a-z\d][a-z\d_-]{0,38})\/(\d{4})$/i;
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
  if (!response) return false;
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response }),
    signal: AbortSignal.timeout(5_000),
  });
  return res.ok && (await res.json<{ success: boolean }>()).success;
}

/**
 * GET  returns a saved rewind and never calls GitHub.
 * POST builds or refreshes one if needed. 202 means: try again after Retry-After.
 */
async function handle(request: Request, env: Env): Promise<Response> {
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
  const match = ROUTE.exec(new URL(request.url).pathname);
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
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "unknown error");
      return json(env, 500, { state: "error" });
    }
  },
  async scheduled(_event, env) {
    await store.cleanup(env.DB, Date.now());
  },
} satisfies ExportedHandler<Env>;
