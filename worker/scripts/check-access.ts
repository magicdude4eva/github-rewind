// Runs the real query with GITHUB_TOKEN and prints what that token can see.
import { fetchYear } from "../src/github.ts";

const logins = process.argv.slice(2);
const year = new Date().getUTCFullYear();
let failed = logins.length === 0;
for (const login of logins) {
  try {
    const { user, mergedPrs, quota } = await fetchYear({ GITHUB_TOKEN: process.env.GITHUB_TOKEN }, login, year, Date.now());
    const total = user?.current.contributionCalendar.totalContributions ?? 0;
    if (!total) failed = true;
    console.log(JSON.stringify({
      login, total, mergedPrs,
      previous: user?.previous.contributionCalendar.totalContributions,
      repositories: user?.current.commitContributionsByRepository.length,
      remaining: quota?.remaining,
    }));
  } catch (error) {
    failed = true;
    console.log(login, String(error));
  }
}
process.exit(failed ? 1 : 0);
