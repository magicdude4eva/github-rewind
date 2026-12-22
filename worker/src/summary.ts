export interface Contributions {
  totalCommitContributions: number;
  totalIssueContributions: number;
  totalPullRequestContributions: number;
  totalPullRequestReviewContributions: number;
  totalRepositoryContributions: number;
  restrictedContributionsCount: number;
  contributionCalendar: {
    totalContributions: number;
    weeks: { contributionDays: { date: string; contributionCount: number }[] }[];
  };
  commitContributionsByRepository: {
    contributions: { totalCount: number };
    repository: {
      nameWithOwner: string;
      isPrivate: boolean;
      stargazerCount: number;
      primaryLanguage: { name: string; color: string | null } | null;
    };
  }[];
}

export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  createdAt: string;
  current: Contributions;
  previous: { contributionCalendar: { totalContributions: number } };
}

export type DeveloperType = "reviewer" | "collaborator" | "planner" | "explorer" | "builder" | "quiet";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function developerType(c: Contributions, repoCount: number): DeveloperType {
  const commits = c.totalCommitContributions;
  const prs = c.totalPullRequestContributions;
  const issues = c.totalIssueContributions;
  const reviews = c.totalPullRequestReviewContributions;
  const total = commits + prs + issues + reviews;
  if (total === 0) return "quiet";
  if (reviews / total >= 0.25) return "reviewer";
  if (prs / total >= 0.25) return "collaborator";
  if (issues / total >= 0.25) return "planner";
  if (repoCount >= 20) return "explorer";
  return "builder";
}

/** `today` is a UTC date (YYYY-MM-DD). GitHub pads the current year with future days. */
export function summarize(user: GitHubUser, mergedPrs: number, year: number, today: string) {
  const c = user.current;
  const first = `${year}-01-01`;
  const last = today < `${year}-12-31` ? today : `${year}-12-31`;
  const days = c.contributionCalendar.weeks
    .flatMap((w) => w.contributionDays)
    .filter((d) => d.date >= first && d.date <= last);

  const months = new Array<number>(12).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  let activeDays = 0;
  let busiestDay: { date: string; count: number } | null = null;
  let streak = 0;
  let longestStreak: { days: number; from: string; to: string } | null = null;
  let streakStart = "";

  for (const { date, contributionCount: count } of days) {
    if (count === 0) {
      streak = 0;
      continue;
    }
    activeDays++;
    months[Number(date.slice(5, 7)) - 1]! += count;
    weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()]! += count;
    if (!busiestDay || count > busiestDay.count) busiestDay = { date, count };
    if (streak++ === 0) streakStart = date;
    if (!longestStreak || streak > longestStreak.days) longestStreak = { days: streak, from: streakStart, to: date };
  }

  // The token should only see public repos. Never rely on that alone.
  const repos = c.commitContributionsByRepository.filter((r) => !r.repository.isPrivate);
  const languages = new Map<string, { name: string; color: string | null; commits: number }>();
  let languageCommits = 0;
  for (const { repository, contributions } of repos) {
    const lang = repository.primaryLanguage;
    if (!lang) continue;
    const entry = languages.get(lang.name) ?? { ...lang, commits: 0 };
    entry.commits += contributions.totalCount;
    languageCommits += contributions.totalCount;
    languages.set(lang.name, entry);
  }

  const total = c.contributionCalendar.totalContributions;
  const previousTotal = user.previous.contributionCalendar.totalContributions;
  const peak = (values: number[]) => (activeDays ? values.indexOf(Math.max(...values)) : null);
  const topWeekday = peak(weekdays);
  const topMonth = peak(months);

  return {
    version: 1,
    login: user.login,
    name: user.name,
    avatarUrl: user.avatarUrl,
    memberSince: user.createdAt.slice(0, 10),
    year,
    through: last,
    total,
    previousTotal,
    commits: c.totalCommitContributions,
    issues: c.totalIssueContributions,
    pullRequests: c.totalPullRequestContributions,
    mergedPullRequests: mergedPrs,
    reviews: c.totalPullRequestReviewContributions,
    newRepositories: c.totalRepositoryContributions,
    privateContributions: c.restrictedContributionsCount,
    activeDays,
    busiestDay,
    busiestMonth: topMonth === null ? null : topMonth + 1,
    busiestWeekday: topWeekday === null ? null : WEEKDAYS[topWeekday]!,
    longestStreak,
    months,
    calendar: days.map((d) => d.contributionCount),
    repositoryCount: repos.length,
    /** GitHub returns at most 100 repositories. */
    repositoryCountCapped: c.commitContributionsByRepository.length >= 100,
    topRepositories: repos
      .map((r) => ({ name: r.repository.nameWithOwner, commits: r.contributions.totalCount, stars: r.repository.stargazerCount }))
      .sort((a, b) => b.commits - a.commits)
      .slice(0, 5),
    /** Commits counted by each repository's main language. */
    topLanguages: [...languages.values()]
      .sort((a, b) => b.commits - a.commits)
      .slice(0, 5)
      .map((l) => ({ name: l.name, color: l.color, share: l.commits / languageCommits })),
    type: developerType(c, repos.length),
  };
}

export type Summary = ReturnType<typeof summarize>;

/** 1234567 becomes 1,234,567. Loading toLocaleString alone takes most of the free plan's 10 ms. */
export const withCommas = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
