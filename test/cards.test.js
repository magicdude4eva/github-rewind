import assert from "node:assert/strict";
import { test } from "node:test";
import { badges, buildCards, comparison, dateOf, ownName, scenes, traits, TYPES } from "../site/cards.js";
import { pixels } from "../site/icons.js";

const summary = (over = {}) => ({
  login: "octo", year: 2025, through: "2025-12-31", memberSince: "2015-02-03", total: 10, previousTotal: 4, privateContributions: 0,
  activeDays: 2, busiestDay: { date: "2025-03-04", count: 1 }, busiestMonth: 3, busiestWeekday: "Tuesday",
  longestStreak: { days: 2, from: "2025-03-04", to: "2025-03-05" }, months: Array(12).fill(1), calendar: Array(365).fill(0),
  repositoryCount: 1, repositoryCountCapped: false, topRepositories: [{ name: "a/b", commits: 1, stars: 0 }],
  topLanguages: [{ name: "Go", color: null, share: 1 }], pullRequests: 1, mergedPullRequests: 1, reviews: 0, issues: 0, newRepositories: 0, type: "builder", ...over,
});

test("a full year has every card", () => {
  assert.deepEqual(buildCards(summary()).map((c) => c.kind), ["opening", "number", "calendar", "meter", "streak", "shelf", "levels", "menu", "scenes", "badges", "words", "poster"]);
});
test("an empty year skips the cards without data", () => {
  const cards = buildCards(summary({ total: 0, previousTotal: 0, activeDays: 0, busiestDay: null, busiestMonth: null, busiestWeekday: null, longestStreak: null,
    topRepositories: [], topLanguages: [], pullRequests: 0, mergedPullRequests: 0, type: "quiet" }));
  assert.deepEqual(cards.map((c) => c.kind), ["opening", "number", "words", "poster"]);
  assert.equal(cards[1].note, "");
});
test("comparison with last year", () => {
  assert.equal(comparison(summary()), "Up 150% on 2024, which had 4.");
  assert.equal(comparison(summary({ total: 2 })), "Down 50% on 2024, which had 4.");
  assert.equal(comparison(summary({ total: 2, through: "2025-06-01" })), "All of 2024 had 4.");
  assert.equal(comparison(summary({ previousTotal: 0 })), "2024 had none.");
  assert.equal(comparison(summary({ total: 80 })), "20 times as many as 2024, which had 4.");
});
test("singular words", () => {
  const cards = buildCards(summary({ activeDays: 1 }));
  assert.equal(cards[2].title, "Active on 1 day");
  assert.match(cards[2].note, /1 contribution\.$/);
});
test("day numbers handle leap years", () => {
  assert.equal(dateOf(2024, 59), "2024-02-29");
  assert.equal(dateOf(2025, 59), "2025-03-01");
});
test("own repositories lose the owner", () => {
  assert.equal(ownName("Octo/tape", "octo"), "tape");
  assert.equal(ownName("octopus/tape", "octo"), "octopus/tape");
});
test("deleted scenes come from the calendar", () => {
  const calendar = Array(365).fill(0);
  calendar[3] = 6; // Saturday, 4 January 2025
  calendar[5] = 2; // Monday, 6 January 2025
  const result = scenes(summary({ calendar, busiestDay: { date: "2025-01-04", count: 6 } }));
  assert.deepEqual(result.map(([value]) => value), ["75%", "75%", "4", "359 days", "Year 11"]);
  assert.match(result[3][1], /7 January to 31 December/);
});
test("a break doesn't start before the account did", () => {
  const calendar = Array(365).fill(0);
  calendar[364] = 1;
  const pause = scenes(summary({ calendar, memberSince: "2025-12-01" })).find(([value]) => value.endsWith("days"));
  assert.equal(pause[0], "30 days");
});
test("badges unlock at the goal", () => {
  const list = badges(summary({ longestStreak: { days: 30 }, mergedPullRequests: 49 }));
  assert.equal(list.find((b) => b.name === "On a Roll").unlocked, true);
  assert.equal(list.find((b) => b.name === "Merge Machine").unlocked, false);
});
test("traits are limited to four and need activity", () => {
  assert.ok(traits(summary({ total: 100, longestStreak: { days: 20 }, newRepositories: 12, months: [9, ...Array(11).fill(0)] })).length <= 4);
  assert.deepEqual(traits(summary({ activeDays: 0 })), []);
});
test("every icon is 12 by 12 and exists", () => {
  for (const name of [...Object.values(TYPES).map((t) => t[1]), ...badges(summary()).map((b) => b.icon)]) {
    assert.ok(pixels(name).every(([x, y]) => x < 12 && y < 12) && pixels(name).length > 20, name);
  }
});
