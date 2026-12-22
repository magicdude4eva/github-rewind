// Turns a summary into card descriptions. No DOM here, so it can be tested in Node.
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const TYPES = {
  reviewer: ["The Reviewer", "eye", "At least a quarter of the activity was reviewing other people's code."],
  collaborator: ["The Collaborator", "merge", "Work that ships through pull requests: at least a quarter of all activity."],
  planner: ["The Planner", "clipboard", "At least a quarter of the activity was opening issues."],
  explorer: ["The Explorer", "compass", "Commits spread over 20 or more repositories."],
  builder: ["The Builder", "hammer", "Mostly commits, in a small set of repositories."],
  quiet: ["The Quiet One", "moon", "No public commits, pull requests, issues or reviews this year."],
};

export const number = (n) => n.toLocaleString("en-US");
export const plural = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const utc = (date) => new Date(`${date}T00:00:00Z`);
export const longDate = (date) => utc(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** The date of the nth day (0 = 1 January) as YYYY-MM-DD. */
export const dateOf = (year, index) => new Date(Date.UTC(year, 0, 1 + index)).toISOString().slice(0, 10);

/** Leaves out the owner when it is the person themselves. */
export const ownName = (repo, login) =>
  repo.toLowerCase().startsWith(`${login.toLowerCase()}/`) ? repo.slice(login.length + 1) : repo;

/** The running year can't fairly be called "down" on a full one. */
export function comparison(s) {
  const last = s.year - 1;
  const complete = s.through === `${s.year}-12-31`;
  if (!s.previousTotal) return s.total ? `${last} had none.` : "";
  const change = Math.round((s.total / s.previousTotal - 1) * 100);
  if (!complete && change < 0) return `All of ${last} had ${number(s.previousTotal)}.`;
  if (change === 0) return `About the same as ${last}.`;
  const amount = change >= 1000 ? `${number(Math.round(s.total / s.previousTotal))} times as many as` : `${change > 0 ? "Up" : "Down"} ${Math.abs(change)}% on`;
  return `${amount} ${last}, which had ${number(s.previousTotal)}.`;
}

const percent = (share) => (share > 0 && share < 0.01 ? "under 1%" : `${Math.round(share * 100)}%`);
const sum = (values) => values.reduce((a, b) => a + b, 0);

/** Share of contributions made on Saturdays and Sundays. */
function weekendShare(s) {
  const weekend = s.calendar.filter((_, i) => [0, 6].includes(utc(dateOf(s.year, i)).getUTCDay()));
  return sum(weekend) / Math.max(1, sum(s.calendar));
}

/** Longest run of days without contributions, not counting days before the account existed. */
function longestBreak(s) {
  let best = null, start = -1;
  s.calendar.forEach((count, i) => {
    if (count || dateOf(s.year, i) < s.memberSince) { start = -1; return; }
    if (start < 0) start = i;
    if (!best || i - start + 1 > best.days) best = { days: i - start + 1, from: dateOf(s.year, start), to: dateOf(s.year, i) };
  });
  return best;
}

/** Short tags for the developer type. Each one follows from the numbers. */
export function traits(s) {
  if (!s.activeDays) return [];
  const weekend = weekendShare(s);
  const steady = s.activeDays / s.calendar.length;
  return [
    s.longestStreak.days >= 14 && "Streak keeper",
    weekend >= 0.4 && "Weekend coder",
    weekend <= 0.1 && "Weekdays only",
    Math.max(...s.months) / Math.max(1, sum(s.months)) >= 0.35 && "Sprinter",
    steady >= 0.6 && "Always on",
    s.topLanguages[0]?.share >= 0.8 && `${s.topLanguages[0].name} loyalist`,
    s.topLanguages.length >= 5 && "Polyglot",
    s.previousTotal > 0 && s.total >= 2 * s.previousTotal && "On the rise",
    s.newRepositories >= 10 && "Serial starter",
  ].filter(Boolean).slice(0, 4);
}

export const badges = (s) => [
  ["flame", "On a Roll", s.longestStreak?.days ?? 0, 30, "day streak"],
  ["bolt", "Century Club", Math.max(0, ...s.months), 100, "in one month"],
  ["crown", "Thousand Club", s.total, 1000, "contributions"],
  ["calendar", "Regular", s.activeDays, 200, "active days"],
  ["merge", "Merge Machine", s.mergedPullRequests, 50, "merged"],
  ["eye", "Second Opinion", s.reviews, 50, "reviews"],
  ["star", "New Releases", s.newRepositories, 10, "new repos"],
  ["speech", "Polyglot", s.topLanguages.length, 5, "languages"],
].map(([icon, name, value, goal, unit]) => ({ icon, name, value, goal, unit, unlocked: value >= goal }));

export function scenes(s) {
  const pause = longestBreak(s);
  const nth = s.year - Number(s.memberSince.slice(0, 4)) + 1;
  return [
    [percent(s.busiestDay.count / Math.max(1, sum(s.calendar))), `of the year happened on one day, ${longDate(s.busiestDay.date)}.`],
    [percent(weekendShare(s)), "happened on a weekend."],
    [number(Math.round(sum(s.calendar) / s.activeDays)), "contributions on an average active day."],
    pause?.days > 1 && [plural(pause.days, "day"), `was the longest break, ${longDate(pause.from)} to ${longDate(pause.to)}.`],
    nth > 1 && [`Year ${nth}`, `on GitHub, counting from ${s.memberSince.slice(0, 4)}.`],
  ].filter(Boolean);
}

export function buildCards(s) {
  const complete = s.through === `${s.year}-12-31`;
  const [type, typeIcon, typeNote] = TYPES[s.type] ?? TYPES.builder;
  const cards = [
    { kind: "opening", screen: "blue", title: `${s.year} on GitHub, played back for`, big: s.login,
      note: complete ? `On GitHub since ${s.memberSince.slice(0, 4)}.` : `Recorded up to ${longDate(s.through)}.` },
    { kind: "number", screen: "yellow", title: "Total contributions", count: s.total,
      note: [comparison(s), s.privateContributions ? `${number(s.privateContributions)} of them were private.` : ""].filter(Boolean).join(" ") },
  ];
  if (s.activeDays) {
    cards.push(
      { kind: "calendar", screen: "green", title: `Active on ${plural(s.activeDays, "day")}`, year: s.year, days: s.calendar,
        note: `Busiest day: ${longDate(s.busiestDay.date)}, with ${plural(s.busiestDay.count, "contribution")}.` },
      { kind: "meter", screen: "magenta", title: `${MONTHS[s.busiestMonth - 1]} was the loudest month`, months: s.months, peak: s.busiestMonth - 1,
        note: `${s.busiestWeekday} was the busiest day of the week.` },
    );
  }
  if (s.longestStreak?.days > 1) {
    const { days, from, to } = s.longestStreak;
    cards.push({ kind: "streak", screen: "cyan", title: "Longest streak, in days", count: days, note: `${longDate(from)} to ${longDate(to)}, without a day off.` });
  }
  if (s.topRepositories.length) {
    const count = s.repositoryCountCapped ? "100 or more repositories" : plural(s.repositoryCount, "repository", "repositories");
    const top = s.topRepositories[0].commits;
    cards.push({ kind: "shelf", screen: "red", title: "Most played repositories",
      rows: s.topRepositories.map((r) => ({ name: ownName(r.name, s.login), value: number(r.commits), size: r.commits / top })),
      note: `Commits per tape. In total, commits went to ${count}.` });
  }
  if (s.topLanguages.length) {
    cards.push({ kind: "levels", screen: "yellow", title: `Mostly ${s.topLanguages[0].name}`,
      rows: s.topLanguages.map((l) => ({ name: l.name, value: l.share < 0.01 ? "under 1%" : `${Math.round(l.share * 100)}%`, size: l.share })),
      note: "Share of commits, by each repository's main language." });
  }
  if (s.pullRequests + s.mergedPullRequests + s.reviews + s.issues > 0) {
    cards.push({ kind: "menu", screen: "blue", title: "Working with others", stats: [
      ["Pull requests opened", number(s.pullRequests)], ["Pull requests merged", number(s.mergedPullRequests)],
      ["Reviews", number(s.reviews)], ["Issues opened", number(s.issues)],
    ] });
  }
  if (s.activeDays) {
    const list = badges(s);
    cards.push(
      { kind: "scenes", screen: "green", title: "Deleted scenes", scenes: scenes(s) },
      { kind: "badges", screen: "yellow", title: `${list.filter((b) => b.unlocked).length} of ${list.length} badges unlocked`, badges: list },
    );
  }
  cards.push(
    { kind: "words", screen: "magenta", title: `The ${s.year} tape goes to`, big: type, icon: typeIcon, traits: traits(s), note: typeNote },
    { kind: "poster", screen: "cyan", title: "Be kind, rewind" },
  );
  return cards;
}
