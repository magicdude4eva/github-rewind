import { checkToken } from "./check.js";

const API = location.hostname === "localhost" ? "http://localhost:8787" : "https://rewind.naschenweng.info";
const MAX_WAIT_MS = 45_000;

export const MESSAGES = {
  no_such_user: "No GitHub user has that name. Organisations don't have a rewind.",
  opted_out: "This person asked not to have a rewind.",
  too_many_requests: "That's a lot of rewinds. Wait a minute, then try again.",
  paused: "GitHub's hourly limit is used up, so new rewinds are on pause.",
  check_failed: "Couldn't confirm that you're not a bot. If you block scripts, allow challenges.cloudflare.com and try again.",
  github_error: "GitHub didn't answer in time. Try again in a moment.",
  offline: "Couldn't reach Github Rewind. Check your connection and try again.",
  error: "Something went wrong on our side. Try again in a moment.",
};

/** Has a preview picture, and leads back to this site. */
export const shareLink = ({ login, year }) => `${API}/${login}/${year}`;

/** How many rewinds exist, or null if that can't be read. */
export async function loadStats() {
  try {
    const res = await fetch(`${API}/api/stats`, { signal: AbortSignal.timeout(10_000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export class RewindError extends Error {
  constructor(state, retryAfter = 0) {
    const minutes = Math.ceil(retryAfter / 60);
    const when = state === "paused" && minutes ? ` Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` : "";
    super((MESSAGES[state] ?? MESSAGES.error) + when);
  }
}

async function request(method, path, signal) {
  const token = method === "POST" ? await checkToken() : null;
  signal.throwIfAborted();
  let res;
  try {
    res = await fetch(`${API}/api/rewind/${path}`, { method, signal, headers: token ? { "x-turnstile-token": token } : {} });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new RewindError("offline");
  }
  const body = await res.json().catch(() => ({ state: "error" }));
  return { ...body, retryAfter: Number(res.headers.get("retry-after")) || 0 };
}

/** Saved copy first. Builds or refreshes only when needed. */
export async function loadRewind(login, year, signal) {
  const path = `${encodeURIComponent(login)}/${year}`;
  const saved = await request("GET", path, signal);
  if (saved.state === "ready" && !saved.stale) return saved.summary;
  const deadline = Date.now() + MAX_WAIT_MS;
  while (true) {
    const built = saved.state === "opted_out" ? saved : await request("POST", path, signal);
    if (built.state === "ready") return built.summary;
    if (built.state !== "building" || Date.now() > deadline) {
      throw new RewindError(built.state === "building" ? "github_error" : built.state, built.retryAfter);
    }
    await new Promise((resolve) => setTimeout(resolve, (built.retryAfter || 3) * 1000));
    signal.throwIfAborted();
  }
}
