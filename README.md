# Github Rewind

Your year on GitHub as a short, swipeable story: contributions, streaks, top repositories, languages and more, for any public username.

> **Status:** early development. The backend works locally. The website isn't built yet.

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
- Each visitor can request 10 rewinds a minute.

### Privacy

- Only the calculated summary is stored: no commit messages, tokens or visitor data.
- Private work appears only as a number, and only if the user shows it on their profile.
- API responses ask search engines not to index them.

## API

| Request | Result |
|---|---|
| `GET /api/rewind/:login/:year` | The saved rewind, or 404. Never calls GitHub. |
| `POST /api/rewind/:login/:year` | Builds or refreshes the rewind if needed. `202` means: try again after `Retry-After`. |

## Development

Needs Node.js 24.

```bash
cd worker
npm ci
npm test
npm run typecheck
```

To run it locally, put `GITHUB_TOKEN=...` in `worker/.dev.vars` (ignored by Git), then:

```bash
npx wrangler d1 migrations apply github-rewind --local
npm run dev
```

## Licence

[MIT](LICENSE)
