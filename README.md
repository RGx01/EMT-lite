# EMT-Lite

Octopus Energy and EDF bills and a missing-data heatmap, drawn in the browser from your API key (or,
for EDF, your email and password). It goes from your browser to your supplier — Octopus
(`api.oegb-kraken.energy`) or EDF (`api.edfgb-kraken.energy`) — and nowhere else: the page is static
files. For an Octopus account the short-lived token, never the key, also asks Octopus's app API
(`api.backend.octopus.energy`) which Octoplus events you joined. The page's Content-Security-Policy lets
it connect to those three hosts and no other.

The design is [docs/design.md](docs/design.md). What changed in each version is
[CHANGELOG.md](CHANGELOG.md); the version you are on is in the page's footer.

## Running it

```bash
npm install
npm test            # unit tests (Vitest)
npm run build       # static output in dist/
npm run preview     # serves dist/ on :4173 with the production headers from public/_headers
npm run test:e2e    # the CSP check in Chromium (`npx playwright install chromium` once)
npm run check:kraken  # the page's GraphQL queries and sign-in fields against Octopus's and EDF's live schemas
```

`npm run dev` serves the source with hot reload but **without** the CSP. Check anything
security-related with `build` + `preview`.

**Try the demo** on the sign-in page loads a made-up account through the same code a real one uses, gas meter included.

The bills EMT-Lite shows are worked out from Octopus's half-hourly data. They are **not
authoritative** and may contain mistakes; the customer's Octopus statement is. The page says so on
the sign-in page and on every bill card, with a link to raise an issue.

## Deploying

The site is a Cloudflare Pages project, `emt-lite`, uploaded with Wrangler, not built by Cloudflare
from GitHub. `main` is live at <https://emt-lite.pages.dev/> and `dev` at
<https://dev.emt-lite.pages.dev/>:

```bash
npx wrangler login   # once per machine
npm run deploy:dev   # from a clean dev, level with GitHub
npm run deploy       # from a clean main, level with GitHub
```

`scripts/deploy.sh` refuses a dirty tree, the wrong branch, or a branch behind GitHub. It then tests,
builds and uploads `dist/`, tagged with the commit. `public/_headers` becomes the live response
headers (CSP and the rest). After a deploy, check them:

```bash
curl -sI https://emt-lite.pages.dev/ | grep -i content-security-policy
```

A release is tagged and published, then deployed, by `npm run release` (CONTRIBUTING.md
"Releasing"). Branches, checks and what a change must carry: [CONTRIBUTING.md](CONTRIBUTING.md).

The project was created as a **classic Pages project** (`wrangler pages project create emt-lite
--production-branch main --force`). Without `--force`, Wrangler 4.168 converts the repository into a
Cloudflare Worker, rewriting `package.json` and the Vite config; that is not wanted here. The project
exists now, so later commands need no `--force`.

## Layout

| file | what |
|---|---|
| `src/kraken.js` | the only code that talks to a supplier: token, account, measurements, Agile rates |
| `src/suppliers.js` | the suppliers: Octopus and EDF, each its own Kraken host |
| `src/queries.js` | every GraphQL document the page sends, checked weekly against each supplier's schema |
| `src/data.js` | picks meters and the billing rule; loads months newest first |
| `src/prices.js` | each half-hour's real rate: published, or in the agreement |
| `src/csv.js` | Export data (CSV): everything loaded, as one table |
| `src/credits.js` | the account's credits, and the bill each belongs to |
| `src/measurements.js` | Octopus measurement nodes → half-hours (pence, ex VAT) |
| `src/time.js`, `src/vat.js` | UK local time; VAT by date (domestic) or the business rate |
| `src/periods.js`, `src/bill.js`, `src/rates.js` | period cutting, the bill card's arithmetic, the rate line |
| `src/heatmap.js`, `src/bills.js`, `src/main.js` | the two views and the page |
| `src/demo.js` | the demo account |
| `public/_headers` | Cloudflare Pages response headers (CSP and the rest) |
| `tests/`, `e2e/` | Vitest unit tests; the Playwright CSP check |
| `scripts/` | the Kraken schema check, the deploy and release scripts, the changelog reader |
| `CHANGELOG.md` | what changed in each version, for users |

## Licence

PolyForm Noncommercial 1.0.0, as EMT.
