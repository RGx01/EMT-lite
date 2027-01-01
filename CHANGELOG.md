# Changelog

What changed in EMT-Lite, release by release, for the people who use it. The page at
<https://emt-lite.pages.dev/> is always the latest release: a refresh brings it. The version is in the
page's footer.

Versions are CalVer, `YYYY.M.PATCH`, as in [EMT](https://github.com/RGx01/EMT). Each release is tagged
`vYYYY.M.PATCH` and has a [GitHub release](https://github.com/RGx01/EMT-lite/releases) with its notes.
A change that moves a bill's figures says so here, so a total that differs from one you noted down
can be explained.

## [Unreleased]

## [2027.1.1] — 2027-01-01

- **Fixed: last year was missing its first months.** EMT-Lite starts with 13 months, so from February a year no longer
  reached back to its January: its total was short, and the card said your supplier had no readings for those days.
  Opening a year, quarter or bill now loads any months it is missing. Until they arrive, the card says which aren't
  loaded yet.

## [2027.1.0] — 2027-01-01

- **Fixed: credits not on a statement yet were counted in the wrong year.** From 1 January, credits dated in December
  that your supplier hadn't put on a statement yet came off 2027, so **Year**, **Quarter** and **Month** showed
  2026 costing more than it did. A credit now counts in the month and year it is dated in, as in EMT, and stays on the bill
  it is dated in until its statement comes.
- **Fixed: the standing charge on a variable tariff, before its last price change.** EMT-Lite compared each day's charge
  with today's price, so for earlier months it kept Octopus's rounded half-hourly amounts. It now uses the price
  published for that day, so those bills can change by a few pence.

## [2026.12.12] — 2026-12-28

- **EDF's credits on the bill.** With an EDF sign-in, each bill now lists the credits EDF has given you, as it does
  for Octopus: Power Perks free electricity, the smart charging saving, a referral reward. They come off the bill,
  so the headline, the bar and the comparisons are after credits too, and an EDF bill with credits now shows a
  lower total. EDF doesn't say which hours a free electricity credit was for, so it shows the day it was credited.

## [2026.12.11] — 2026-12-23

- **Fixed: Safari's Adaptive Dark Mode could darken the light theme**, which left the charts' grid lines too bright and
  the rate line hard to see. If you switch EMT-Lite to light with the logo, it now stays light. The logo is still the
  way to switch it to dark.

## [2026.12.10] — 2026-12-22

- **The rate is shown for every half-hour, used or not.** The data table under each day showed a dash where
  nothing was imported or exported. It now shows the rate you would have paid, and so does the exported CSV.
  Where the cost has not arrived yet it shows your tariff's rate for that time; on an Intelligent tariff a dispatch
  can still make it off-peak, and the rate then changes when the cost arrives.
- **Fixed: the chart's rate could change at the wrong time.** After a half-hour with no import, the line kept the
  rate before it, so an off-peak rate ran on into the day. It now follows your tariff's hours: the published ones
  (Go, Cosy, Flux), or for Economy 7, whose hours are not published, those your own half-hours show. No bill
  figure changes.
- **Export data (CSV)** is in the bar that stays on screen as you scroll, next to Show Data on the bills. It appears
  once everything has loaded.
- **The day chart's price axis starts at zero at the bottom**, so a day with a lot of export no longer squeezes the
  prices into the top. On a day with a negative price (Agile), the price and kWh axes share a zero, and the negative
  price is drawn below it: on a day with no export it was cut off.

## [2026.12.9] — 2026-12-22

- **Fixed: export before a price change was credited at the price after it.** Since 2026.12.8 a single-rate
  export was priced at the rate on your agreement, which on a variable tariff is today's. Outgoing Octopus fell
  from 15p to 12p on 1 March 2026, so earlier export showed at 12p and the credit on those bills was too low.
  It is now priced at the rate of the day.
- **Rates are the real ones**: the price published for your tariff, or the one in your agreement, on the charts
  and in the data tables, for import and export, Agile included. Before, a very small half-hour could show a
  rate that nobody charges. Import costs are still exactly what your supplier gives. Agile Outgoing's credit can
  move by a few pence, as each half-hour is now its published price.
- **Export data (CSV)**, beside the status line: everything the page has loaded, in one file made in your browser.
  Half-hours of electricity and gas, rates and costs, agreements, credits, statements and Octoplus events; the
  `record` column says which each row is. Your account and meter numbers are left out.

## [2026.12.8] — 2026-12-18

- **A fixed export rate is paid at that rate.** Octopus's half-hourly export amounts come to a little less
  than your rate, and less still on a day of small exports, so a fixed 12p showed as 10.83p one day and
  11.9p the next, and the export credit was short by as much. A fixed export is now priced at the rate on
  your account, kWh × rate, as EMT does; the bill's export credit may rise. A rate that varies (Agile
  Outgoing) is as before. ([#85](https://github.com/RGx01/EMT-lite/issues/85))

## [2026.12.7] — 2026-12-16

- **The total at the top of the bill, and in the bar that stays as you scroll, is now after credits**, so
  they match the bill's last line, as do the comparisons with the previous bill and last year. The figures
  move by your credits; the bill before them is still listed. Each says what is off it: "after export and
  credits".

## [2026.12.6] — 2026-12-16

- **Your Octopus credits are on the bill.** Weekend Happy Hours, referrals, goodwill and the like are
  listed under the bill they were credited on, with the bill after them. The total at the top and the
  comparisons stay before credits. Corrections a statement lists are shown and not counted.
  A Weekend Happy Hour shows the hour it was for, where Octopus says.
- **The Octopoints you hold**, and what they are worth, on the current bill; and the Saving Sessions and
  Power Ups you joined, with the points they earned, on each.
- **The page now connects to a third address**, Octopus's own app service (`api.backend.octopus.energy`), and
  only for Octopus accounts: it is the only place that says which events you joined. It is sent the
  short-lived token, never your key. If it does not answer, your bill is unchanged.
- All of it is read when the page opens and never stored on your device. Octopus accounts only for now.

## [2026.12.5] — 2026-12-16

- **Your account number is blurred in the top bar**, so a screenshot does not give it away. Click it to
  show it, and again to hide it. It starts hidden each time the page opens.

## [2026.12.4] — 2026-12-14

- The top bar no longer carries the line about EMT for Home Assistant; the footer still does.

## [2026.12.3] — 2026-12-07

- **EMT-Lite works with EDF.** Choose EDF on the sign-in page and sign in with your EDF email and
  password, or with an EDF API key if you have one. Either is used once, for a short-lived token,
  and never kept; the page's security policy lets it connect to Octopus's and EDF's APIs and nowhere
  else. EDF GoElectric's rate line uses its 23:00–05:00 off-peak window. Octopus sign-ins work as
  before. First tried by an EDF customer with Octopus gas on 7 Dec 2026.
- **Gas and electricity from different suppliers.** Signed in, choose **Add a supplier** and sign in to
  the other one: electricity (bills and heatmap) comes from the account that has it, gas from the one
  that has gas. Signing in to a gas-only account first shows the gas heatmap and says to add your
  electricity supplier. With *Remember me*, each sign-in is remembered (its refresh token, never a key
  or password); one that has expired is named, and the other still loads.
- **A switch of supplier joins up.** If you moved from Octopus to EDF (or back, or left and returned),
  add both accounts with **Add a supplier**: the meter's history comes from whichever supplied each day,
  each day is priced at that supplier's tariff, and your bills follow the switch — the old supplier's
  last bill ends on the switch date and the new one's first starts on it, each on its own billing day.
  *Not yet tried on a real switch.*
- **Every note names the right supplier.** A day's *Provisional*, *Costs still arriving* and *Not
  costed* notes, a bill card's notes and its VAT line, and the heatmap key say EDF on EDF's days and
  Octopus on Octopus's, from the agreement in force that day. Octopus's House / EV split is only
  mentioned for Octopus.
- **The billing day is easier to find.** When your supplier does not give EMT-Lite your billing day,
  the bills ask at once which day your bill starts, with *Keep the 1st* to stay as you are; and
  *Change billing day* is a button now, not a faint link.
- **No more shaking as a bill scrolls away.** The *Bill — … | Show Bill* strip now hangs just below the
  bills bar instead of making it taller, which had moved the page and hidden the strip again, over and
  over, at the point the bill card left the screen.
- **Heatmaps free the old grids as they redraw.** A tester's heatmaps showed empty months; the likely
  cause is the browser running short of canvas memory while months load. Not yet confirmed.

## [2026.12.2] — 2026-12-02

- **EMT-Lite talks to Octopus at its new address.** Octopus has moved its API to
  `api.oegb-kraken.energy`, and the old address began turning signed-in requests away with *"This API
  address has changed"*, so loading stopped. Everything now goes there, and the page's security policy
  lets it connect there and nowhere else. The same API key and the same data; bill figures do not move.

## [2026.12.1] — 2026-12-01

- **The heatmaps fit a phone's screen.** Each month's grid narrows its half-hours to the width there
  is, rather than scrolling sideways; on a wide screen it is as before.
- **The heatmaps keep your place.** When new data arrives the page no longer jumps; the month you
  were looking at stays where it was, and the status line no longer grows and pushes the page down.
- **The heatmap cell you are on is outlined**, and its details stay on the screen at any width.
- **On a phone, touch and hold a cell, then slide your finger** across the heatmap to read each
  half-hour. The details show at the top, just under the colour key, and Android phones give a tick
  of vibration on each new cell (iPhones don't let web pages vibrate). A tap shows one cell.

## [2026.12.0] — 2026-12-01

- **The heatmaps' status line and colour key stay at the top as you scroll**, under the page's bar, as
  the Bills tab's bar does.
- **Load 12 more months goes away when there is nothing older.** Octopus keeps half-hours only so
  far back (about two years on one account, not a fixed 12 months), so once a batch comes back with no
  readings, or reaches back past your first agreement, the button is hidden and the status says so.
  Each press asks for the month just older first, and stops there when it is empty, so the last press
  does not fetch, or show, a year of empty months.

## [2026.11.12] — 2026-11-30

- **A bill spanning the clocks going back or forward shows one standing charge line, not three.**
  Octopus spreads that week's standing charge over its extra (or missing) hour, so its days added up
  to a little under or over the daily rate, and the card listed them as different rates. Each day is
  now the tariff's daily rate. The standing charge total and the bill do not change.

## [2026.11.11] — 2026-11-29

- *Report a problem or suggest a change*, in the footer, now opens the forms for a new issue, and the
  problem form asks for the version and which tab.

## [2026.11.10] — 2026-11-28

- On an Intelligent Octopus Go smart-meter-breakdown tariff, each day's figures now show the House and
  EV kWh and cost alongside the day's total, with the standing charge and any half-hours Octopus has
  not split yet, so the parts add up to the total.
- With an export meter, each day's figures now show the day's export kWh and credit as their own
  item. The day's total is still the import's: the export is taken off on the bill card.
- Hovering over a day's chart now shows each bar's cost in pence after its kWh, VAT included, where
  Octopus has costed the half-hour. Export shows its credit.

## [2026.11.9] — 2026-11-27

- **The tab icon shows in Safari,** and on an iPhone or iPad's home screen.

## [2026.11.8] — 2026-11-27

- **A tab icon:** EMT's gauge, in pink.

## [2026.11.7] — 2026-11-27

- **EMT's logo is in the header,** in its light or dark form to match the page.
- **Click the logo to switch between light and dark,** as in EMT. The page follows your device until
  you do; the choice is then kept on this device, whether or not you ticked Remember me.

## [2026.11.6] — 2026-11-26

- **The version is in the footer,** linking to this changelog. Say which version you are on when you
  report a problem.

## [2026.11.5] — 2026-11-26

- **The bill matches an Agile statement.** Octopus's Agile statement prices each half-hour at its rate
  × its kWh rounded to 0.01 kWh, half to even. A half-hour of a few watt-hours (a home running from its
  battery has hundreds a month) costs nothing on the statement, so the card read a little above it. On
  Agile and Agile Outgoing the card now rounds the same way, as EMT does. **Agile bills may read a
  few pence to tens of pence lower than before.** The heatmap and day charts still show the meter's
  kWh, and the card says so. Other tariffs are unchanged.

## [2026.11.4] — 2026-11-26

- **A day that is not final says so.** A half-hour Octopus has the kWh for but not the cost is drawn
  hatched, with a line above the chart: its costs are still arriving, or, after a week, Octopus has not
  costed it and the bill estimates it.
- **Today and the 3 days before it are marked provisional.** Octopus's first price for a day can
  change once smart-charge dispatches and the House / EV split land, often a day or two later.
- **Coming back to the page an hour or more later fetches those days again,** so a tab left open
  catches up without a reload.

## [2026.11.3] — 2026-11-26

Found by comparing two years of one account's bills with EMT. **Bill totals move by a few pence**, and
more where Octopus never costed some half-hours.

- **The standing charge is a daily charge.** Octopus spreads it over the half-hours and rounds each
  share, so a day's shares came to a little under the rate the statement charges. A finished day now
  takes the tariff's daily rate, and a day with only some of its half-hours is scaled to the whole day.
- **Half-hours Octopus never costed are estimated** at their band's rate, and the card says how many
  kWh were estimated. They used to be left out.
- **Missing export is a warning on the card,** as missing import is: the export credit will look short.

## [2026.11.2] — 2026-11-25

- **A gas heatmap** when the account has a gas meter. The tabs are now **Electric Bills**,
  **Electric Heatmap** and **Gas Heatmap**, the last only for accounts with gas.
- **The clocks-back day:** a repeated half-hour with one of its two readings missing is counted as
  missing and hatched, instead of passing as complete.

## [2026.11.1] — 2026-11-25

- **Bills are rounded as Octopus rounds them** (EMT's Bill Rounding): every half-hour summed
  unrounded, each bill line rounded once, with the lines shown ex VAT and a VAT line. **Totals can
  move by a penny.**
- **The Intelligent rate line:** a half-hour with no import now shows off-peak inside 23:30–05:30 and
  peak outside it, instead of carrying on a dispatch's rate.
- **The bills are not authoritative:** the sign-in page and every bill say so, with a link to raise an
  issue.

## [2026.11.0] — 2026-11-25

The first public version.

- **Sign in with an Octopus API key.** The key is swapped for a token at once and never stored; the
  page talks only to Octopus. *Remember me* keeps the sign-in, and the months that have settled, on
  this device; Sign out removes both. *Try the demo* shows a made-up account.
- **Bills** by bill period, month, quarter or year, on your billing day: off-peak and peak, Octopus's
  House / EV split on Intelligent, standing charge, VAT (a business account at its tariff's rate),
  export, and comparisons with the previous period and last year. A chart and a table of half-hours
  for each day.
- **A heatmap** of net use by the half-hour, with every half-hour Octopus has no reading for hatched.
- **EMT:** the header and footer say where to get EMT for Home Assistant.

[Unreleased]: https://github.com/RGx01/EMT-lite/compare/v2027.1.1...dev
[2027.1.1]: https://github.com/RGx01/EMT-lite/releases/tag/v2027.1.1
[2027.1.0]: https://github.com/RGx01/EMT-lite/releases/tag/v2027.1.0
[2026.12.12]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.12
[2026.12.11]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.11
[2026.12.10]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.10
[2026.12.9]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.9
[2026.12.8]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.8
[2026.12.7]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.7
[2026.12.6]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.6
[2026.12.5]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.5
[2026.12.4]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.4
[2026.12.3]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.3
[2026.12.2]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.2
[2026.12.1]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.1
[2026.12.0]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.12.0
[2026.11.12]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.12
[2026.11.11]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.11
[2026.11.10]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.10
[2026.11.9]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.9
[2026.11.8]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.8
[2026.11.7]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.7
[2026.11.6]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.6
[2026.11.5]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.5
[2026.11.4]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.4
[2026.11.3]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.3
[2026.11.2]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.2
[2026.11.1]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.1
[2026.11.0]: https://github.com/RGx01/EMT-lite/releases/tag/v2026.11.0
