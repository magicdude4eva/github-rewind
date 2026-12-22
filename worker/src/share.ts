import { withCommas, type Summary } from "./summary";

const SCRIPT = "location.replace(document.links[0].href)";
let scriptHash: string | undefined;

/** LinkedIn wants at least 100 characters, so this is long enough on its own. */
const INVITE = "Watch a year on GitHub played back as an 80s VHS tape, with music. Free, for any public username. Be kind, rewind.";

const count = (n: number, one: string) => `${withCommas(n)} ${n === 1 ? one : `${one}s`}`;
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The numbers come first, because some sites cut the text. */
function describe(s: Summary): string {
  const facts = [count(s.total, "contribution")];
  if (s.activeDays) facts.push(count(s.activeDays, "active day"));
  if (s.longestStreak && s.longestStreak.days > 1) facts.push(`a ${s.longestStreak.days}-day streak`);
  if (s.topLanguages[0]) facts.push(`mostly ${s.topLanguages[0].name}`);
  return `${escape(facts.join(", "))}. ${INVITE}`;
}

/** A page for link previews. People go straight on to the website. */
export async function sharePage(site: string, self: string, login: string, year: number, summary: Summary | null, version: number) {
  scriptHash ??= btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SCRIPT)))));
  // `login` has passed the route's pattern: letters, digits, _ and - only. So has summary.login at GitHub.
  const target = `${site}/?u=${login}&amp;y=${year}`;
  const title = summary ? `${summary.login}'s ${year} on GitHub` : "Github Rewind";
  const text = summary ? describe(summary) : INVITE;
  const image = summary ? `${self}.png?v=${version}` : `${site}/preview.png`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<meta name="description" content="${text}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Github Rewind">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${text}">
<meta property="og:url" content="${self}">
<meta property="og:image" content="${image}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${title}, shown as the label of a VHS tape with a calendar of the year">
<meta name="twitter:card" content="summary_large_image">
</head>
<body>
<p><a href="${target}">Play the rewind</a></p>
<script>${SCRIPT}</script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src 'sha256-${scriptHash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
    },
  });
}
