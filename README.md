# Github Rewind

Your year on GitHub as a short, swipeable story: contributions, streaks, top repositories, languages and more, for any public username.

> **Live at [rewind.naschenweng.eu](https://rewind.naschenweng.eu)**

[![A cassette with the name magicdude4eva rewinds, then cards show the contributions, calendar, top repositories, languages, badges and a poster of the year](docs/rewind.gif)](https://rewind.naschenweng.eu/?u=magicdude4eva&y=2026)

Independent project, not affiliated with or endorsed by GitHub.

## How it works

1. The website (GitHub Pages) asks the API for a username and year.
2. The API (Cloudflare Worker) returns the saved rewind from its database (D1) if there is one.
3. Otherwise it makes one GraphQL query to GitHub, calculates the summary, saves it and returns it.

It uses only GitHub's official API. There is no crawling.

### Staying within GitHub's rate limits

- A new rewind costs 1 point of the hourly GraphQL quota. A saved one costs nothing.
- The current year is refreshed at most once a day. Past years are frozen after a final refresh in January.
- Simultaneous requests for the same rewind are merged, and at most 4 queries run at once.
- New rewinds pause when 500 points are left, or when GitHub asks to slow down. Saved ones keep working.
- Each visitor can request about 10 rewinds a minute.
- Cloudflare Turnstile can check that new rewinds are requested by people. It is on when the site key (`site/check.js`) and the Worker secret `TURNSTILE_SECRET` are set. Set the key and deploy the site first.

### Privacy

- Only the calculated summary is stored: no commit messages, tokens or visitor data.
- Private work appears only as a number, and only if the user shows it on their profile.
- API responses ask search engines not to index them.
- The browser remembers whether sound is on or off. Nothing else is stored there.
- Anyone can [have their rewind removed](https://rewind.naschenweng.eu/imprint.html#opt-out): the Worker looks for issues with the label `opt-out` every 15 minutes, deletes what is saved about their authors and builds no new rewinds for them.
- Profile pictures load directly from GitHub, so GitHub sees the visitor's request.

## API

| Request | Result |
|---|---|
| `GET /api/rewind/:login/:year` | The saved rewind, or 404. Never calls GitHub. |
| `POST /api/rewind/:login/:year` | Builds or refreshes the rewind if needed. `202` means: try again after `Retry-After`. |
| `GET /:login/:year` | A link to share: shows a preview, then leads to the website. |
| `GET /:login/:year.png` | The preview picture of a saved rewind. |
| `GET /api/stats` | How many rewinds are saved, and for how many people. Counted every 15 minutes. |

## Development

Needs Node.js 24.

```bash
cd worker
npm ci
npm test
npm run typecheck
```

To run the API locally, put `GITHUB_TOKEN=...` in `worker/.dev.vars` (ignored by Git), then:

```bash
npx wrangler d1 migrations apply github-rewind --local
npm run dev -- --var ALLOWED_ORIGIN:http://localhost:8080
```

The website in `site/` is plain HTML, CSS and JavaScript without a build step. The music and tape noises are generated in the browser (`sound.js`). Run this from the repository root, then open <http://localhost:8080>:

```bash
node --test test/*.test.js
python3 -m http.server 8080 --directory site
```

## Licence

[MIT](LICENSE). The fonts in `site/fonts/` have their own licences, included there: Archivo and VT323 (SIL OFL 1.1), and Permanent Marker (Apache 2.0).
