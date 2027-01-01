# EMT-Lite — billing charts and a missing-data heatmap in the browser

*Design, 25 Nov 2026. **Being built** (first pass 25 Nov 2026, §10). Its six open questions were decided on 25 Nov 2026 (§9). Almost everything it knows about Octopus,
EMT learned first: a file named here without a repository (`kraken_api_client.py`,
`web/templates/heatmap_module.html`, …) is in [RGx01/EMT](https://github.com/RGx01/EMT).
This repository was private while the design was drafted, and went public on 25 Nov 2026, before
anyone but its author entered a key (§2).*

---

## 1. What it is

A web page for an Octopus customer **without Home Assistant**. They paste their API key and see:

1. **Bills.** The bill for each billing period: total, energy, standing charge, off-peak and peak
   split. Under it, one chart a day with the half-hours' kWh as bars and the rate charged as a
   stepped line. The periods are cut the way EMT's Billing tab cuts them (`web/templates/billing_module.html`):
   Bill / Month / Quarter / Year, with *vs previous* and *vs last year*. As in EMT: a **header bar**
   that stays at the top (period, stepper, *Show Data*); once the bill has scrolled away, a
   one-line **bill strip** in it with *↑ Show Bill*; each day's half-hours as a **data table**
   (its own *☰ Data* button, or all at once from the header), with the standing charge and the
   day's total under it; legend and hover keys drawn as a line for a rate, a block for a bar.
   Beside each day's date, its import kWh and cost (energy and standing charge, VAT added). On an
   IOG-SMB day, in brackets, what that cost is made of: Octopus's House and EV buckets (kWh and £),
   any half-hours not split yet, and the standing charge. With an export meter, the day's export
   kWh and credit follow as their own item: the import total leaves them out (`dayHeadText`).
   The hover gives each bar's kWh and, where Octopus has costed the half-hour, its cost in pence
   with VAT (export: its credit, without VAT) (`hoverLabel`).
2. **A data heatmap.** EMT's kWh heatmap (`web/templates/heatmap_module.html`): one row per day, one
   square per local half-hour, a month per chart, coloured by **net** kWh (import − export) with
   EMT's colour stops, and the daily net as bars beside it: one grid, as EMT's kWh heatmap.
   The grid fits its card (1 Dec 2026): 16px squares when there is room, as before; on a phone the
   half-hours narrow (rows stay at least 10px), the day bars shorten, and the hours are labelled
   every 4 rather than every 2, so a month needs no sideways scroll. It redraws when the width changes.
   A redraw keeps the page where it was: the width is measured and the month in view noted before
   the grid is cleared, and that month is put back where it was (Safari has no scroll anchoring); the
   status line in the sticky header is one line, so its changing text never moves the page.
   The cell or day bar under the pointer is outlined; the tip is never wider than the window. On
   touch, a tap shows one cell; touching and holding 250 ms picks a cell and follows the finger
   without scrolling, the tip fixed just under the sticky header (1 Dec 2026: not top-or-bottom, which jumped), and
   `navigator.vibrate` ticks on each new cell where it exists (not Safari). Moving before the hold
   is a scroll.
   Hovering a cell gives its import, export and net; hovering a day's bar (anywhere across the bar
   column, so a short bar is easy to hit) gives the day's net, import, export and missing half-hours.
   A half-hour Octopus has **no reading for** is hatched over its cell: **green** where the export
   reading is missing (the colour is the import alone), **red** where the import is missing (the
   colour is the export alone), **black and white** where neither is there, or the import is
   missing on an account without export. Green and red slant opposite ways (`/` and `\`), so they
   differ without red-green colour vision. A finished half-hour with no reading is hatched even
   when it is only late, today included: the heatmap shows what Octopus holds now. Decided
   25 Nov 2026, replacing an Import / Export toggle.
3. **A gas heatmap** (26 Nov 2026), when the account has a gas meter point
   (`properties.gasMeterPoints`, the one with an agreement in force):
   - It is not billed. It has the same grid, in the unit Octopus reports gas in (m³ or kWh, shown
     as given, not converted).
   - It has the same hatching for half-hours with no reading, and its own day bars.
   - It has its own header tab, **Gas Heatmap**, shown only when the account has gas.
   - Gas is fetched in the same 10-day windows as electricity, with `gasFilters`
     (`src/queries.js`), and cached with each month. A month cached before gas was loaded fetches
     its gas once, not its electricity again.
4. **The House / EV split** on an IOG-SMB tariff: Octopus's own split, from the kWh and cost of
   each of its buckets (EMT's `bucket_side`), as rows on the bill card. A half-hour with a bucket
   label it does not recognise is left unsplit, not guessed, and the card says how many. The day
   charts stack each bucket as its own bar, with a solid rate line for the House and one for the
   EV (§5.5).

**Around the page.** The page's own header bar (EMT's logo, which switches light / dark; EMT-Lite, the account, Electric Bills / Electric Heatmap / Gas Heatmap, Sign out)
stays at the top on every view; the bills' bar sticks just under it, and on a heatmap so does a header holding the status line and the colour key. The
account number there is blurred until clicked, and hidden again by the next click or a reload, so a
screenshot does not give it away (16 Dec 2026); what is blurred is a stand-in, so the number is not in
the page until it is asked for. The footer bar, always in view at the bottom of the window, says
*Got Home Assistant? EMT does more*, linking EMT on GitHub, with Home Assistant's own *Add app
repository to My* badge linking to its add-repository page for EMT,
and a link to this repository's issues, for problems and suggestions.
EMT's logo is EMT's `logo.png` cropped to its gauge and name (`public/emt-logo.webp`). It is drawn for a
dark page; on a light one it is inverted with its hue turned back to teal, as EMT's own sidebar shows it.
**Tab icon:** EMT's own 32px tab icon (its gauge) with the teal turned pink: every pixel of
saturation ≥ 0.5 takes hue 330°, keeping its saturation, with its value raised 15%; the grey ring
and dark tile stay. It is served as files, `public/favicon.ico` (32px), `favicon.png` (64px) and
`apple-touch-icon.png` (180px, from EMT's 512px `icon.png`): Safari takes no data-URI icon, and asks
for `/favicon.ico`, which Cloudflare Pages answers with the page itself when the file is missing.
**Light and dark:** the page follows the device until the logo is clicked, which switches to the
other, as clicking EMT's logo does (`src/theme.js`). The choice, `light` or `dark`, is kept in
`localStorage` (`emt_lite_theme`) whether or not *Remember me* is ticked: it says nothing about the
account, so Sign out leaves it. `public/theme.js`, a plain script in the head, applies it before the
first paint, so a dark choice never flashes light. The charts and heatmap redraw on a switch.
Safari 27.3's *Adaptive Dark Mode* (off unless the reader turns it on) darkens a page that does not say it
supports dark. The page says it supports both until light is chosen; a chosen light is `color-scheme: only light`,
which opts out, as Safari would darken the page around charts drawn for a light one (issue #85, 23 Dec 2026).

**Not authoritative.** The bills are worked out from Octopus's half-hourly data and may contain
mistakes; the customer's Octopus statement is what counts. The sign-in page and every bill card say
so, with a link to raise an issue (26 Nov 2026).

**Colours** are Okabe–Ito, distinguishable with red-green colour blindness: House off-peak / peak
sky blue / blue, EV off-peak / peak orange / vermillion, export bluish green, the EV rate reddish
purple, the House rate the text colour.

What it is not: no live power, no devices or EV split, no Data Management, no corrections, no bill
PDFs, no carbon. It shows what Octopus holds, and the gaps in it.

### 1.1 Missing is not zero

The hatch means *Octopus returned no interval for this half-hour*. A reading of `0.000 kWh` is real
data (solar covering the house, a house standing empty) and is drawn as the lightest colour, not
hatched. Keeping the two apart is the point of the heatmap: hatched squares are the reason a bill
can be short.

Local-time rules come from EMT's heatmap: the clocks-forward hour does not exist and is left blank,
**not** hatched; the repeated clocks-back hour is summed into its slot. Each slot remembers which UTC
half-hours it holds. If one of a repeated half-hour's two readings is missing (finished, at or before
Octopus's latest reading), the slot is **partial** (26 Nov 2026):
- the half it has still counts
- the bill counts it as missing
- the heatmap hatches it as missing on that side
- its tooltip says one of the two readings is missing

## 2. The trust model: the key never leaves the browser

The page is **static files with no server-side code**. The browser calls Octopus directly. This
was checked on 25 Nov 2026: `api.octopus.energy/v1/graphql/` and the REST endpoints answer with
`Access-Control-Allow-Origin: *`, allow the `authorization` and `content-type` headers, and allow
`POST`.

**Octopus's API moved to `api.oegb-kraken.energy`** (EMT moved on 21 Nov 2026). On 2 Dec 2026 the old
host began refusing a signed-in user's queries with *"This API address has changed. Please use
https://api.oegb-kraken.energy/v1/graphql/."*, so EMT-Lite moved too. Checked that day before moving:
developer.octopus.energy redirects (301) to developer.oegb-kraken.energy; the new host answers GraphQL
and REST as Kraken, with an Amazon certificate for `api.oegb-kraken.energy`; and it allows any origin
(`Access-Control-Allow-Origin: *`, `authorization` and `content-type`, `POST`), as the old one did.

So the key goes from the user's browser to Octopus at `api.oegb-kraken.energy` and nowhere else.
**Since EDF (docs/suppliers-design.md, Dec 2026):** to the supplier the user chose — Octopus, or EDF at
`api.edfgb-kraken.energy`, where an email and password may stand in for the key — and nowhere else. The token an Octopus key is
swapped for also goes to Octopus's app API, `api.backend.octopus.energy`, for the Octoplus events (16 Dec 2026, §5.6). EMT-Lite's host
never sees it, never logs it, and has nothing to leak. That is what the page tells the user, in one
line beside the key field, and the open source code lets them check it.

An Octopus API key is not read-only. Through GraphQL it reaches the whole account. This is why
§4 matters and why §8 rejects every design with a server in the path.

## 3. Hosting

Static hosting, free tier. Any of these will do:

| host | for | against |
|---|---|---|
| **Cloudflare Pages** (decided) | free with no commercial-use limit; a `_headers` file sets CSP and the rest per path; deploys from a GitHub repo | one more account |
| GitHub Pages | the repository is already there | **cannot set response headers**: CSP only by `<meta>`, which cannot carry `frame-ancestors` |
| Vercel | easy; `vercel.json` sets headers | Hobby (free) is non-commercial only; its strength (functions) is what we do not want |
| Netlify | `_headers` like Cloudflare | no advantage over Cloudflare here |

**Decided: Cloudflare Pages**, launched as **EMT-Lite** on its free address,
<https://emt-lite.pages.dev/> (live 25 Nov 2026). A custom domain can be added later without changing
anything else.

**Built:** a classic Pages project, `emt-lite`, uploaded from a clean checkout of `main` with
`npm run deploy` (Wrangler direct upload), not built by Cloudflare from GitHub: the site matches a
commit that was tested here, and Cloudflare needs no access to the repository. The live headers match
`public/_headers`.

## 4. Security

1. **Content-Security-Policy**, as a response header:
   `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://my.home-assistant.io;
   connect-src https://api.oegb-kraken.energy https://api.edfgb-kraken.energy https://api.backend.octopus.energy; font-src 'self'; frame-ancestors 'none';
   base-uri 'none'; form-action 'none'`.
   `connect-src` is the key line: even code injected into the page could not send the key anywhere
   but the suppliers (Octopus, with its app API, §5.6; EDF). `img-src` also allows `my.home-assistant.io`, for Home Assistant's official
   *Add app repository to My* badge on the EMT advert, linked as EMT's README links it: the
   visitor's browser fetches that image (no referrer), and an image request cannot carry the key.
2. **No third-party code at runtime.** No analytics, no CDN. EMT loads Chart.js and
   `chartjs-chart-matrix` from cdnjs and jsDelivr; EMT-Lite **bundles** them, pinned with a
   lockfile. Every dependency is reviewed when it is bumped.
3. **The key is swapped for a token at once.** `obtainKrakenToken(input: {APIKey})` returns a token
   (about an hour) and a refresh token. The page keeps the token and refresh token **in memory**
   and drops the key. Closing the tab forgets everything.
4. **"Remember me" is an opt-in tickbox** and says what it does: it stores the *refresh token*
   (never the key) in `localStorage`, with a "Forget me" button that clears it and the cache (§6).
   The only other thing written to the browser is the light / dark choice (§1, "Around the page").
   When the refresh token expires, the user pastes the key again. *Its lifetime is not known yet:
   check it with a real key when built, and state it beside the tickbox.* Rejected: storing the key
   encrypted under a passphrase, which adds a password to forget and more code for little gain.
5. **Nothing reaches the URL.** Not the key, account, MPAN or dates: they would land in history and
   in `Referer`. Also `Referrer-Policy: no-referrer`.
6. Other headers: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
   `Permissions-Policy` denying everything.
7. **The page never calls a mutation** except `obtainKrakenToken` and its refresh. This is
   enforced in code: the one GraphQL helper refuses any other mutation.
8. **No user content is rendered as HTML.** Octopus strings such as tariff names go in with
   `textContent`, never `innerHTML`.

## 5. Data from Octopus

Everything below is EMT's own experience (`kraken_api_client.py`). The schema facts were checked by
introspection on 25 Nov 2026.

### 5.1 Who and what

- **Account:** `viewer { accounts { number } }`. The key is enough. If there is more than one
  account, the user picks one.
- **Meters:** the account's electricity meter points, with their agreements. Import is required.
  **Export is fetched only when the account has an export meter point**, so an import-only account
  pays no extra calls. With export, the bill gets an export credit line. The active meter is picked as EMT's `_pick_active_meter` does, and the
  agreement in force as `_current_agreement` does (never a zero-length blip, v5 #53).

### 5.2 The billing day

`account.billingOptions` carries `periodStartDay`, `periodLength` (`MONTHLY` | `QUARTERLY`),
`periodLengthMultiplier`, `isFixed`, `currentBillingPeriodStartDate` and
`currentBillingPeriodEndDate`.

**The billing day (decided 25 Nov 2026).** In order:

1. A day the user chose on the page. It holds for the visit, and is stored with the account when
   *Remember me* is on (§4.4).
2. `billingOptions.periodStartDay`.
3. A monthly `billingTriggerConfiguration.operationFrequencies[].triggerAtStartDay` (Kraken's
   "day of the month when billing is triggered").
4. The 1st.

Not used: `currentBillingPeriodStartDate` and the statements' dates. On the first real account
tried, the user's billing day was the 3rd while Octopus held no start day and no billing trigger,
its current period began on a different day, and its statements closed on different days each
month. The payment schedule's `paymentDay` is the Direct Debit day, not the billing day. The page
does not fetch or show any of these. A panel that listed them (*What Octopus says about your
billing*) was dropped on 25 Nov 2026 as not useful.

**Monthly and quarterly use one rule.** Bill periods step from the billing day in `periodLength` ×
`periodLengthMultiplier` months (monthly unless Octopus says otherwise).

### 5.3 The half-hours, with their cost

One query does it all: GraphQL `measurements` with
`readingFrequencyType: THIRTY_MIN_INTERVAL` and `timezone: "Europe/London"` (EMT's
`get_measurements`). Each interval carries kWh, Octopus's `OFF_PEAK` / `STANDARD_RATE` label (the
dispatch-aware split on Intelligent tariffs), `costExclTax`, `costInclTax` and the standing charge
per interval.

What EMT learned the hard way, which EMT-Lite starts with:

- **Ask windows of whole local days, at most 10** (25 Nov 2026), each starting and ending at a
  local midnight. A padded window comes back with **no cost**, and narrow windows mislabel the
  middle of a long smart charge. Small asks are what EMT found reliable: its 60-day asks timed
  out where 30-day ones landed. Ten days is at most 482 half-hours, one 500-row page.
- **Recover what a window leaves without a cost**, in EMT's order (`recover_measurement_costs`):
  each half-hour's local **day**, then its local **month**, then **noon to noon** (the previous
  noon to this noon before midday, else this noon to the next). On some days Octopus costs nothing
  in any window that *starts* at that day's midnight, whatever its end; a window with no costs at
  all is therefore recovered too. Not asked: the last three days (not priced yet) and days before
  the supply started. What is still left is shown as *kWh, no cost from Octopus*. On the first
  real account, August to October left 175–366 half-hours a month without a cost; recovery
  costed all of them, about a quarter by the month and noon to noon after the day.
- **Page size 500.**
- **VAT:** compute the VAT-inclusive cost from `costExclTax` and EMT's VAT calendar
  (`vat_calendar.py`: 5% up to 30 Sep 2026, 0% from 1 Oct 2026, at local midnight).
  **Do not use `costInclTax`**: Octopus's half-hourly figures carried 5% after the change (v4
  #505).
- **Standing charge, a daily charge** (26 Nov 2026). Octopus spreads it over the half-hours and
  rounds each share, so a day's shares can sum to a few hundredths of a penny under the daily rate
  the statement charges.
  - A finished day with only some half-hours carrying it, such as half-hours Octopus never costed,
    is scaled up to the whole day.
  - A day within rounding of the tariff's daily rate is that rate. Which rate (1 Jan 2027, `standingRates`): on a
    variable tariff, Agile included, the one published for that day, as the agreement's `preVatStandingCharge` is
    today's price whatever the day, so that months before a price change kept the half-hours' sum; on a fixed one the
    agreement's first, as the published price is a new customer's.
  - Over a clock change (30 Nov 2026), Octopus spreads a stretch of days' charge evenly over the
    stretch's half-hours. On one real account, the week of 25 Oct 2026 (7 days, 338 half-hours)
    carried the same share in every half-hour, so each day summed to a little under the daily rate
    and the 50-half-hour day to a little over it, and the card showed three rates for one. A day of a run
    of days with the same even share, holding a clock change, whose half-hours sum to its days ×
    the tariff's rate within rounding, is that rate (`spreadOverClockChange`).
  - A day far from it is a real price change, and keeps the half-hours' sum.
  - Today is left as it is.
- **Half-hours Octopus never costed** (26 Nov 2026), even after the day / month / noon-to-noon
  retries, are **estimated**, and the card says how many kWh. The rate is the day's charged rate for
  their band, else the bill period's. The band is chosen in this order:
  1. Octopus's label.
  2. The band Octopus charged most at that time of day in the period (charging often runs past
     05:30).
  3. The tariff's fixed window (Intelligent's 23:30–05:30).

  With nothing to go by, the half-hour stays uncosted.
- **Missing export** is a warning on the card, as missing import is: the export credit will look
  short.
- **The day charts say when a day is not final** (26 Nov 2026):
  - A half-hour with kWh but no cost is drawn as its own hatched grey bar, never as peak. Within 7
    days (`ARRIVING_DAYS`) the line above the chart says the costs are still arriving; after that, that
    Octopus has not costed them and the bill estimates them.
  - Otherwise, today and the 3 days before it (`PROVISIONAL_DAYS`) are marked provisional. Octopus's
    first price for a day can be wrong: on one real account its first answer for a night put the whole
    night on the House with no EV, and priced dispatched charging at peak. A day later it had split
    out the EV and re-banded the dispatches to off-peak, and the day cost about a third. The figures
    give no sign that a first answer is wrong, so the note goes by age alone.
- **Checked against EMT** (26 Nov 2026) on two years of one real account's bills.
  - **Recent bills:** they agree to the penny or within 1p of rounding.
  - **Larger gaps:** where Octopus lacked export readings (EMT had them from the meter), or never
    costed some half-hours.
  - **Older bills:** a little further apart. Before v5, EMT's kWh came partly from the household's
    own meter; EMT-Lite uses Octopus's settled data.
- **Rounding: EMT's Bill Rounding** (built 25 Nov 2026; EMT `energy_charts._bill_method_breakdown`,
  `bill_card.bill_total`). This is how Octopus builds a bill.
  - Every half-hour's ex-VAT cost is summed **unrounded**. Each line of the bill is rounded to the
    penny **once**: energy ex VAT, standing charge ex VAT (one line per distinct daily rate), VAT,
    and Total incl. VAT.
  - The export credit is rounded once, as printed. The bill is Total incl. VAT less that credit.
  - Lines are rounded separately, so energy + standing + VAT can be a penny off Total incl. VAT, as
    on EMT's card.
  - A half penny rounds to even, as Python's `round` does in EMT.
  - The card shows these lines ex VAT, with a VAT line ("VAT @ 5% to 30 Sep, 0% from 1 Oct" across
    the change). Each day's table note does the same for that day.
  - Before this, the card summed VAT-inclusive pence and rounded only for display, so its rows could
    miss the total by a penny and the export credit was taken off unrounded.
  - **On Agile, each half-hour at the statement's kWh** (26 Nov 2026; EMT `statement_kwh`,
    `agile_bill`, EMT #253). An Agile statement prices every half-hour at its rate × its kWh rounded
    to 0.01, **half to even** (0.005 → 0.00, 1.945 → 1.94). Octopus's API, and so EMT-Lite, carry the
    meter's 0.001 kWh and a cost at that kWh, so a home running from a battery, with hundreds of
    few-watt-hour half-hours a month, read above its statement.
    - Which half-hours: those whose agreement in force is in the AGILE family, by product or tariff
      code (`isAgile`, `agileOn`). That covers import, and Agile Outgoing export. Other half-hours keep
      Octopus's cost: an Intelligent statement charges Octopus's own cost.
    - How: the cost is scaled by statement kWh ÷ meter kWh (`statementOf`), an estimated cost too.
      Each of a clocks-back half-hour's two readings is rounded on its own (`parts`, kept by `byDay`).
    - Where: the bill card's lines and kWh (`billKwh`, `billExportKwh`), and the day headers' £,
      which come from the same `summarise`. The heatmap, the day charts and the day tables show the
      meter's kWh (`kwh`, `exportKwh`). The card says so, with the meter's figures when they differ.
- **Business VAT** (built 25 Nov 2026). Kraken's `account.accountType` is `BUSINESS…` for a business
  account. Such an account pays the rate its import tariff carries (standing charge inc VAT ÷
  `preVatStandingCharge`; every tariff type has both). The rate comes from the agreement in force
  now, else the latest, snapped to a statutory rate (0, 5 or 20%). If no tariff shows one, the
  standard 20% is used. That one rate applies to every day loaded, because the calendar's 0% from
  1 Oct 2026 is domestic. The bill card says which rate was added and why.

The REST `/consumption/` endpoint is not needed: `measurements` has the kWh too. *Still open:
whether REST is cheaper against the rate limit for months that are only needed for the heatmap
(§9).*

### 5.5 The rate line

The day chart's rate for each half-hour is what Octopus charged:
`costExclTax ÷ kWh`, with VAT added from the calendar (§5.3).

- **A half-hour with no kWh** has no cost to divide, and nothing in it carries a label, so it has no
  band. On an **Intelligent** tariff (a product code with `INTELLI`, without Octopus's House/EV
  split) it takes the day's off-peak rate inside IOG's 23:30–05:30 window and the day's peak rate
  outside it. After a dispatch ends, a half-hour that drew nothing is back at peak; until 26 Nov 2026
  it carried the dispatch's off-peak rate on. On other tariffs it takes the day's rate only when
  the day charged a single rate; otherwise it has no point, and the solid line carries the rate
  before it.
- **Agile** prices every half-hour differently, so the label does not fill gaps. For an Agile
  agreement, the page also fetches the tariff's published unit rates
  (`/v1/products/{product}/electricity-tariffs/{tariff}/standard-unit-rates/`, using
  `value_exc_vat` and the VAT calendar). That endpoint is public and needs no key. Those rates fill
  the zero-kWh half-hours. Where kWh is not zero, the charged rate still comes from the cost.
- **Solid lines:** a half-hour left without a rate takes the one before it (the first after it at
  the start of the day), so the line has no gaps. On IOG-SMB the House and EV each get a line:
  that side's bucket cost ÷ its kWh. Where a side drew nothing (a battery covering the house, say),
  the half-hour's **band** decides, never the half-hour before: off-peak if any bucket in it
  carries off-peak (a dispatch), else off-peak inside IOG's 23:30–05:30 window, else peak; the
  rate is that side's own rate for the band that day, or the other side's. (Carrying the rate on
  left a house at the dispatch's off-peak rate until 23:30, found on a real account 25 Nov 2026.)
- **The price axis** (`dayAxes`, 22 Dec 2026, #85) has its zero at the bottom, whatever the export below the kWh zero.
  Only a day with a negative price shares one zero between the axes, as every day did before (EMT's rule): there a
  price below zero must read as below it, and is given room, with export or without. No setting: the day decides.
- **The rate itself** (`src/prices.js`, 22 Dec 2026; the user: every rate shown should be the one published or in
  the agreement). Amount ÷ kWh is noise on a small half-hour: export amounts come in hundredths of a penny, so
  0.001 kWh can read 10p. Two sources, and neither is enough alone:
  - the **published prices** of the tariff, dated (public, no key; Agile's with each month, the others' once a
    visit for the months shown). A fixed tariff's are what new customers get, not what was agreed;
  - the **agreement's own rates**, which for a variable tariff are today's. Outgoing Octopus fell from 15p to
    12p on 1 March 2026. 2026.12.8 priced every fixed or variable export at the agreement's `unitRate`, so export
    before a price change was credited at the price after it.

  Octopus's own amounts say which was charged. **Export** is priced at the rate, kWh × rate: for each day the
  candidate nearest to what was paid, if within 15% (15p and 12p are 20% apart; the fixed 12p of #85 strayed 10%);
  a day too small to tell goes with the nearest that could; where neither is near, Octopus's amounts stand.
  **Import** keeps Octopus's amounts, which are the bill, and only the rate shown is named: the day's price that
  the amount fits, at any hour (a dispatch is off-peak in the afternoon). An amount that fits no known price shows
  as amount ÷ kWh, never as a price that was not charged. The cache keeps the supplier's answers; rates are
  worked out when the half-hours are read.
- **Where nothing was used** (`clockRates`, 22 Dec 2026, from #85's reporter: a table dash at 09:00, and a line still
  at the night rate). The rate is still known: from the published price in force, where a tariff's prices come with
  their hours (on a fixed tariff swapped for the agreement's own, matched cheapest to dearest, when the account's
  charges say so); on Intelligent and GoElectric, from their fixed off-peak hours, never learned (dev did learn them
  for IOG-SMB for a few hours: evenings the car often charged showed as off-peak on a day with no readings yet); or, for
  day and night prices published without hours (Economy 7), from the off-peak labels on the
  agreement's own half-hours, read by GMT or by local time, whichever they contradict less, at that band's price on
  the nearest day. Only then the rules above. The day table and CSV show it, a half-hour used but not costed yet included (the user,
  22 Dec 2026: always a rate; a dispatch's changes to off-peak when its cost arrives). They leave a dash only where the
  rate is not known, rather than carry one over a gap.
- Rejected: published rates alone, by the clock, for every account. They miss Intelligent's dispatch off-peak
  half-hours, which only Octopus's labels and amounts carry.

### 5.6 Credits and Octopoints

Built 16 Dec 2026 (`src/credits.js`), from EMT's own (its `account_credits.py` and account credits design,
which checked the rules against real statements). Read from the Kraken API the page already uses, with
the same sign-in: no new host.

- **On the bill card**, under the total: each credit by name, the day it was posted and its amount, under
  the statement it was issued on; their total; the bill after them. The headline, the header bar and the
  comparisons are after credits too, so every total on the page is the card's last line (the user, 16 Dec
  2026: first built before credits, which confused).
- **Which bill:** a credit names its statement, else it is on the first one issued on or after the day it
  was made. The statement belongs to the bill holding a fortnight before its last day, as its own days run
  a few days into the next bill. One not on a statement yet stays in the bill it is dated in, until a statement
  issued after that bill ended is held without it; then it is in the bill holding today.
- **Which month or year:** the one it is dated in, its date first moved inside its bill where it is outside it
  (`creditDay`, EMT's `credit_day`, 1 Jan 2027). Placed by the statement's day, or by today, December's credits
  were counted in the new year from 1 January.
- **Corrections** (a reversed or negative credit, a re-billed charge) are listed and not counted.
- **A credit is the whole account's.** Where that account has gas too, the card says so: this bill is the
  electricity only. After a switch of supplier, only the days the account supplied the electricity count.
- **Octopoints held now**, and their worth, on the period holding today.
- **Private:** kept on the page only, never in the device cache. Octopus's free-text note on a credit is not
  asked for, and an account number in a title is masked (a referral names another customer's).
- **Four small questions a visit** (more pages for a long history), beside the months; a failure never
  stops the bills.
- **EDF's too** (27 Dec 2026; `credits` in `src/suppliers.js`). EMT read one EDF account's: Power Perks, smart charging
  and referral credits, each a positive amount naming its statement, and an EDF customer confirmed that EMT's bills
  after credits match EDF's statements. The rules above are the same as EMT's, so they stand as they are. The smart
  charging saving is EDF's monthly reward, not a refund of a half-hour's cost, so nothing is counted twice. EDF gives
  no hours for its free electricity, so the credited day shows. **Not seen:** an EDF correction. A negative or
  reversed one is listed and not counted; a positive one under a code of EDF's own would be counted.
- **Octopus only:** the Octopoints (`octopoints`) and the Octoplus events (`eventsApi`). EDF is not asked for either.
- **After a switch of supplier**, the notes on a card name the supplier they are about.
- **The Octoplus events joined** (the user, 16 Dec 2026: a Weekend Happy Hour showed the day it was credited,
  not the day it was). A credit does not say which hour it pays, so it is paired, as EMT does, with the oldest
  joined event of the same reward not yet paid; within 45 days, as the page holds only some of the credits.
  Unpaired, it shows "credited" and the day: never a guess. Saving Sessions and Power Ups are listed with their
  Octopoints, by the day they were held.
- **Where they come from:** `savingSessions.account.joinedEvents` on Octopus's app API,
  `api.backend.octopus.energy`: undocumented, and a third host in the CSP. The risks taken: it can change, or
  stop answering web pages, without notice, and the token (about an hour; never the key) goes to a second
  Octopus address. So: only that one query goes there, only for an Octopus sign-in, tried again once at most; if
  it fails the bill is unmoved and the credited day shows. The weekly schema check validates it too.

### 5.7 Export data (CSV)

A button in the bar that stays on screen, the bills' (beside Show Data) or a heatmap's (`src/csv.js`, 22 Dec 2026): everything loaded, as one file made in
the browser. Nothing is asked for or sent. One header and a `record` column: a row per half-hour (by instant, so
the clocks-back hour is two), with import, export, gas, the rate, the House / EV split and VAT; then the
agreements, credits, statements, Octoplus events and Octopoints. Export has both EMT-Lite's credit and the one the
supplier gave. **Account and meter numbers are left out**, as the file is likely to be shared. Text a spreadsheet
would run as a formula is made plain. It appears only once
the months, credits and prices are all in, so a file is never half a load; its place in the bar is kept, so the bar
does not change height.

### 5.4 Rate limits

Kraken limits by query points per hour, **per account**, so each user spends their own. EMT's
experience is that the limit is shared by everything using the account. A user running EMT, or
Octopus's app, takes from the same pot.

- Requests are paced (400 ms between starts), with EMT's backoff on the rate-limit error `KT-CT-1199`.
- At most **four requests in flight**. Months come **newest first**, three at a time, each
  month's windows for import and export together. A month is shown only once it and every newer
  month are in, so a month still loading never appears as gaps.
- The query asks only `costExclTax` (VAT comes from the calendar), not `costInclTax`.
- Measured on the first real account (IOG-SMB with export, 25 Nov 2026): one request at a time,
  month windows, about 3½ minutes for 13 months (an import page took about 5 s). Now about 90 s
  and 216 requests, of which about 80 fetch and the rest recover costs; each request about 1 s.
  The 400 ms between starts is now the limit. With *Remember me*, settled months then come from
  the device (§6).
- **History depth defaults to 13 months** (enough for *vs last year*). "Load more" goes further, 12
  months a click, until there is nothing older (`olderMayExist`): a batch it loaded has no readings on
  any meter, or the oldest month starts on or before every meter's first agreement. Octopus's depth is
  not a fixed 12 months: the first real account had 25 (Dec 2026), its agreements reaching further back
  than its readings.
- **A period opened before all its months are loaded loads them** (1 Jan 2027, `unloadedIn`, `loadBack`): from
  February the 13 months no longer reach the January before, and by December they miss most of that year. Only the
  months it lacks are asked for, when it is opened and not before, as each is several questions of the supplier. Until they
  are in, the card says which are not loaded, its figures are for the rest, and no other period is compared with it. Before this it said
  Octopus had no reading for them. Older bills load the same way, one more as each is opened.

## 6. Cache

Built 25 Nov 2026 (`src/cache.js`). Only when the user ticked *Remember me*, and never for the demo:
each month's answer from Octopus (import, export, Agile rates) in **IndexedDB on the user's device**,
keyed by account, meters and month, with when it was fetched.

- **A month is settled 35 days after it ends** (`SETTLE_DAYS`): Octopus's late readings, its cost
  recovery and its House/EV split revisions (EMT holds a split back up to 28 days) have had their
  time. A cached month is used only if it was **fetched** after that; anything fetched earlier is
  asked again and stored again. So the newest two months come from Octopus on every visit.
- An entry of an older stored shape (`CACHE_SHAPE`) is asked again.
- **Sign out** deletes the database, as does signing in with *Remember me* unticked and a
  remembered sign-in that has expired. A sign-in **error** keeps them: a network blip must not
  throw away what the user asked to be remembered (before 25 Nov 2026 it did, token included).
- If IndexedDB is unavailable (a private window), the page asks Octopus as without the cache.

### 6.1 Coming back to the page

The page asks Octopus when it loads; it does not poll. When the tab is shown again an hour or more
after the last answer (`REFRESH_AFTER_MS`), it asks again for the months holding today and the
provisional days (one month, or two early in a month), and puts each answer in place of the old one.
A load already running is left alone. A reload does the same at once.

Measured on the first real account: the first visit as before (about 90 s, 216 requests); the next
**10 s and 20 requests**, 11 months from the device and 2 from Octopus. Sign out checked the same
day: the database gone, the remembered token and billing day gone, the key field empty.

## 7. Building it

- **Plain JavaScript modules and Vite**, producing static output. No framework: two views do not
  need one, and every dependency is attack surface (§4.2).
- **Chart.js 4** for the day charts, as EMT uses. The heatmap is drawn on a plain canvas with
  EMT's colour stops, so `chartjs-chart-matrix` is not needed: one dependency fewer (§4.2).
  Both views are written fresh from `heatmap_module.html` and `billing_module.html`, without the
  EMT-only parts: corrections, settlement states, devices, carbon, PDF.
- **Hatching:** a canvas pattern (`createPattern` from a small black-and-white diagonal tile) as
  the cell's fill. EMT's heatmap already draws its "no block" cells this way.
- **The bill card's arithmetic** lives in one pure module with unit tests: periods, totals,
  standing charge, VAT, off-peak and peak. In EMT that is Python (`bill_card.py`,
  `billing_view.py`). In EMT-Lite it is JavaScript, so it has its own tests.
- **Tests:** Vitest for the arithmetic and period cutting, with recorded (fictional) Octopus
  answers as fixtures. A Playwright check (`e2e/csp.spec.js`, built 25 Nov 2026) serves the built
  page with `public/_headers` and runs the demo in Chromium. It fails on any CSP violation, any
  console error, or a request to a host other than the page and the HA badge's. It also checks that
  a request to another host is blocked.
- **CI** (`.github/workflows/`, 25 Nov 2026; CONTRIBUTING.md):
  - Unit tests with a build, the CSP check and the Changelog check, on every pull request. All three
    are required on `main` and `dev` (Changelog since 26 Nov 2026).
  - CodeQL.
  - A weekly **Kraken schema check**: every GraphQL document in `src/queries.js` is validated
    against Octopus's live schema, and an issue opens for anything deprecated or removed. The same
    check runs on a pull request that changes a query.
- **Branches:** work goes to `dev` (live at `dev.emt-lite.pages.dev`); a release is `dev` → `main`.
- **Versions and the changelog** (26 Nov 2026; CONTRIBUTING.md "Releasing"). The page updates on a
  refresh, so a version is not for updating: it says which build a report or a bill came from, and
  `CHANGELOG.md` says why a figure moved between releases.
  - CalVer `YYYY.M.PATCH`, as EMT, in `package.json`; the footer shows it, linking to the changelog.
    The dev preview adds `· dev` and the commit (`scripts/deploy.sh` → `vite.config.js`).
  - Each release is a signed tag `vVERSION` and a GitHub release with that version's notes, made by
    `npm run release` (`scripts/release.sh`), which then deploys.
  - The Changelog workflow holds a page change to a changelog line (or the `no-changelog` label),
    and a release PR to a bumped version with dated notes (`scripts/changelog.js`).
  - The versions before the changelog were backfilled from the release PRs: 2026.11.0 is the
    first public version (#1–#6), then #11, #16, #18, #20 and #22.
  - No betas: the dev preview serves that purpose.
- **Licence:** PolyForm Noncommercial, as EMT.

## 8. Rejected

- **A server or serverless proxy** (Vercel Functions, Cloudflare Workers). It would only be needed
  for CORS, which Octopus already allows (§2), and it would put every user's key through
  infrastructure we run. That is the one thing this design exists to avoid.
- **Storing keys server-side for scheduled fetches or e-mailed reports.** Same reason.
- **Asking for the account number.** `viewer.accounts` finds it.
- **`costInclTax` as the bill.** See §5.3.
- **A backend database of users' data.** IndexedDB on their device is enough.

## 9. Decisions and open questions

Decided on 25 Nov 2026:

| question | decided | where |
|---|---|---|
| Remember me | opt-in tickbox storing the refresh token, never the key; "Forget me" clears it | §4.4 |
| Export | in v1, fetched only when the account has an export meter point | §1, §5.1 |
| Quarterly billing | supported: monthly and quarterly cut by one rule | §5.2 |
| Rate line | cost ÷ kWh; zero-kWh half-hours take the day's rate for their label; Agile also fetches its public rates | §5.5 |
| Name and address | EMT-Lite on a free `*.pages.dev` address; a custom domain later if wanted | §3 |
| Heatmap colour | kWh with EMT's colour stops, hatched where missing, daily totals beside | §1 |

Still open:

1. Whether the REST `/consumption/` endpoint costs less of the rate limit than `measurements` for
   months that are only needed for the heatmap (§5.3).
2. The refresh token's lifetime (§4.4) and whether `periodStartDay` is filled in (§5.2). Both are
   checked with a real key, first thing when built.

## 10. The first pass (25 Nov 2026)

Built on `feat/scaffold`: sign-in with the key or a remembered refresh token, account and meter
discovery, the billing day (Octopus, then the latest bill, then the user), months loaded newest
first with the day and noon-to-noon cost fallbacks, Agile's published rates, the Bills view with
day charts, and the heatmap with Import / Export. Checked under the production headers with
`npm run preview`: no CSP violations, and a request to any other host is blocked.

Added beyond the design:

- **Try the demo.** A made-up account that runs through the same loader, so the page can be seen
  before a key is pasted. Its account and MPANs are the project placeholders.
- **'Future' half-hours.** A half-hour that has not happened yet is neither missing nor pending,
  and a period that has not ended is shown "so far", without comparisons.

Not yet:

- ~~Tried with a real key.~~ Done 25 Nov 2026: sign-in, Remember me, account discovery, statements,
  export detection, the House/EV split and the measurement query all work on an IOG-SMB account
  with export. Its export meter sends zero readings at night, so a night is not hatched green.
- ~~**Business VAT.**~~ Built 25 Nov 2026 (§5.3). Not yet tried on a real business account.
- ~~**Playwright CSP check** (§7).~~ Built 25 Nov 2026, run in CI on every pull request.
- ~~**Making the repository public**, which §2 requires before anyone else enters a key.~~ Done
  25 Nov 2026.
