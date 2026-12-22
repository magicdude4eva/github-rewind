import type { GitHubUser } from "./summary";

export interface GitHubEnv {
  GITHUB_APP_ID?: string;
  GITHUB_INSTALLATION_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  /** Local development only. */
  GITHUB_TOKEN?: string;
}

/** GitHub refused the call because of a limit: stop calling until `until` (ms). */
export class RateLimited extends Error {
  readonly until: number;
  constructor(until: number) {
    super("GitHub rate limit reached");
    this.until = until;
  }
}

const USER_AGENT = "github-rewind (+https://github.com/magicdude4eva/github-rewind)";
const TIMEOUT_MS = 20_000;

const QUERY = `query($login:String!,$from:DateTime!,$to:DateTime!,$prevFrom:DateTime!,$prevTo:DateTime!,$merged:String!){
  rateLimit{remaining resetAt}
  user(login:$login){
    login name avatarUrl createdAt
    current:contributionsCollection(from:$from,to:$to){
      totalCommitContributions totalIssueContributions totalPullRequestContributions
      totalPullRequestReviewContributions totalRepositoryContributions restrictedContributionsCount
      contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}
      commitContributionsByRepository(maxRepositories:100){
        contributions{totalCount}
        repository{nameWithOwner isPrivate stargazerCount primaryLanguage{name color}}
      }
    }
    previous:contributionsCollection(from:$prevFrom,to:$prevTo){contributionCalendar{totalContributions}}
  }
  mergedPrs:search(type:ISSUE,first:1,query:$merged){issueCount}
}`;

function limitedUntil(res: Response, now: number): number {
  const retryAfter = Number(res.headers.get("retry-after"));
  if (retryAfter > 0) return now + retryAfter * 1000;
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (res.headers.get("x-ratelimit-remaining") === "0" && reset > 0) return reset * 1000;
  return now + 60_000;
}

const base64url = (data: ArrayBuffer | Uint8Array | string) =>
  btoa(typeof data === "string" ? data : String.fromCharCode(...new Uint8Array(data)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

async function appJwt(appId: string, pem: string, now: number): Promise<string> {
  if (!pem.includes("BEGIN PRIVATE KEY")) {
    throw new Error("GITHUB_APP_PRIVATE_KEY must be PKCS#8 (openssl pkcs8 -topk8 -nocrypt)");
  }
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\\n|\s/g, "")), (ch) => ch.charCodeAt(0));
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", der, algorithm, false, ["sign"]);
  const seconds = Math.floor(now / 1000);
  const body = `${base64url('{"alg":"RS256","typ":"JWT"}')}.${base64url(
    JSON.stringify({ iat: seconds - 60, exp: seconds + 540, iss: appId }),
  )}`;
  return `${body}.${base64url(await crypto.subtle.sign(algorithm.name, key, new TextEncoder().encode(body)))}`;
}

// Kept in memory only, never in the database.
let cached: { token: string; expiresAt: number } | null = null;

async function getToken(env: GitHubEnv, now: number): Promise<string> {
  if (env.GITHUB_APP_ID && env.GITHUB_INSTALLATION_ID && env.GITHUB_APP_PRIVATE_KEY) {
    if (cached && cached.expiresAt - now > 300_000) return cached.token;
    const res = await fetch(`https://api.github.com/app/installations/${env.GITHUB_INSTALLATION_ID}/access_tokens`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await appJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, now)}`,
        accept: "application/vnd.github+json",
        "user-agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GitHub App token request failed: ${res.status}`);
    const body = await res.json<{ token: string; expires_at: string }>();
    cached = { token: body.token, expiresAt: Date.parse(body.expires_at) };
    return cached.token;
  }
  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;
  throw new Error("No GitHub credentials configured");
}

interface GraphQLResponse {
  data?: {
    rateLimit: { remaining: number; resetAt: string } | null;
    user: GitHubUser | null;
    mergedPrs: { issueCount: number } | null;
  };
  errors?: { type?: string; message: string }[];
}

/** One query, one rate-limit point. `user` is null when the account doesn't exist. */
export async function fetchYear(env: GitHubEnv, login: string, year: number, now: number) {
  const token = await getToken(env, now);
  const range = (y: number) => [`${y}-01-01T00:00:00Z`, `${y}-12-31T23:59:59Z`] as const;
  const [from, to] = range(year);
  const [prevFrom, prevTo] = range(year - 1);
  const merged = `author:${login} is:pr is:public is:merged merged:${year}-01-01..${year}-12-31`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify({ query: QUERY, variables: { login, from, to, prevFrom, prevTo, merged } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 403 || res.status === 429) throw new RateLimited(limitedUntil(res, now));
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`);

  const { data, errors } = await res.json<GraphQLResponse>();
  if (errors?.some((e) => e.type === "RATE_LIMITED")) throw new RateLimited(limitedUntil(res, now));
  const quota = data?.rateLimit ? { remaining: data.rateLimit.remaining, resetAt: Date.parse(data.rateLimit.resetAt) } : null;
  if (data && !data.user && errors?.every((e) => e.type === "NOT_FOUND")) return { user: null, mergedPrs: 0, quota };
  // Partial data would be saved as a wrong rewind, so any other error fails the request.
  if (errors?.length || !data?.user || !data.mergedPrs) {
    throw new Error(`GitHub query failed: ${errors?.map((e) => e.type ?? e.message).join(", ") ?? "incomplete data"}`);
  }
  return { user: data.user, mergedPrs: data.mergedPrs.issueCount, quota };
}

const OPT_OUTS = `query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){
    issues(labels:["opt-out"],first:100,orderBy:{field:CREATED_AT,direction:DESC}){nodes{author{__typename login}}}
  }
}`;

/** Who asked not to be included. GitHub vouches for the author, so nobody can opt out someone else. */
export async function fetchOptOuts(env: GitHubEnv, repo: string, now: number): Promise<string[]> {
  const [owner, name] = repo.split("/");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${await getToken(env, now)}`, "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify({ query: OPT_OUTS, variables: { owner, name } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Opt-out query failed: ${res.status}`);
  const body = await res.json<{
    data?: { repository: { issues: { nodes: { author: { __typename: string; login: string } | null }[] } } | null };
    errors?: { message: string }[];
  }>();
  if (!body.data?.repository) throw new Error(`Opt-out query failed: ${body.errors?.[0]?.message ?? "no repository"}`);
  return body.data.repository.issues.nodes.flatMap(({ author }) => (author?.__typename === "User" ? [author.login] : []));
}
