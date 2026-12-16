# EMT-Lite — EDF, and a supplier for each fuel

*Design, 7 Dec 2026. **Being built:** PR 1 (EDF) merged 7 Dec 2026 (#61); PR 2 (a second sign-in) merged (#62); PR 3 (a switch) built 7 Dec 2026. Once built, what it settles moves into
[design.md](design.md) and this file says so at the top. A file named without a repository
(`kraken_api_client.py`, `docs/design/EMT-v5_edf_support_design.md`, …) is in
[RGx01/EMT](https://github.com/RGx01/EMT), which supports EDF from 2026.12.3b1.*

---

## 1. Why

EMT is bringing EDF on board, and EMT-Lite should too. The user, 7 Dec 2026:

> EMT-lite needs to also support EDF. There is a slight snag that some users use Octopus for gas EDF
> electric and vice versa.

EDF runs on Kraken, Octopus's own platform, on a host of its own. So EMT-Lite's queries, bill rules
and heatmaps carry over; what changes is **who it signs in to**, and that one person may need **two
sign-ins**: one supplier for electricity, the other for gas. The same machinery covers someone who
**switched** supplier: each account holds part of the history, and EMT-Lite joins them by date (§3).

## 2. What we know

### 2.1 Checked for EMT-Lite, 7 Dec 2026 (no account needed)

| check | result |
|---|---|
| EDF's API host | `https://api.edfgb-kraken.energy`, an Amazon certificate for that name |
| CORS on GraphQL and REST, from `https://emt-lite.pages.dev` | `Access-Control-Allow-Origin: *`, `authorization` and `content-type` allowed, `POST` allowed — as Octopus's |
| EMT-Lite's 7 GraphQL documents against EDF's schema (`scripts/check-kraken.mjs` pointed at EDF) | 7 valid, none deprecated |
| `obtainKrakenToken`'s input, both hosts | `APIKey`, `refreshToken`, `email`, `password` (and others). **`email` and `password` are deprecated on both**: *"The Auth Server should be used for customer authentication."* |
| its output | `token`, `refreshToken`, `refreshExpiresIn`, as Octopus's |

So the browser can talk to EDF directly, as it does to Octopus, with no server in between: the trust
model (design §2) holds.

### 2.2 From EMT's EDF work (its design and an EDF tester, 3–7 Dec 2026)

- **EDF regenerates its API key**, and a program cannot read it back (masked). EMT therefore signs in
  with email and password. EMT-Lite uses a key **once**, swapping it for a token at once (design §4),
  so a later regeneration does not touch a session already signed in.
- **EMT never mints a key**: `regenerateSecretKey` cancels every key on the account. Nor does EMT-Lite
  (it sends no mutation but `obtainKrakenToken`, design §4.7).
- EDF's IOG is **GoElectric** (`…EDF_EV_FIX_GOELEC…`), pre-SMB, no cap, off-peak 23:00–05:00. EMT
  prices it as an Intelligent tariff (`GOELEC`). EMT-Lite's rate line keys on `INTELLI` with Octopus's
  23:30–05:30 window (`src/rates.js`, design §5.5): it gains `GOELEC` with EDF's 23:00–05:00.
- Band labels in settled data are `OFF_PEAK` and `STANDARD_RATE`, already understood.
- EDF does **not publish** its export product (404 on REST). EMT-Lite reads published rates only for
  Agile (design §5.3), and Agile is Octopus's, so nothing on EDF asks REST for rates.
- The tester's bills look identical to Octopus's (seen by the user, not shared).
- **An EDF Home Assistant integration** ([stevekirtley/HomeAssistant-EDFEnergy](https://github.com/stevekirtley/HomeAssistant-EDFEnergy),
  read 7 Dec 2026) has no OAuth. It signs in with email and password and **mints a key**
  (`regenerateSecretKey`), warning that this *"replaces any existing EDF API key"*, then uses only the
  key; or it takes "an existing key", such as one it minted before and shows in Home Assistant. It
  points to no page on EDF's site that shows a key. So an EDF customer may well have no key to paste:
  the password is likely the usual way in for EDF, the key for those who have one (§2.4).

### 2.3 OAuth: Kraken's "Auth Server" (checked 7 Dec 2026)

The deprecation in §2.1 points at Kraken's **Auth Server**: an OAuth 2.0 / OpenID Connect provider each
supplier runs, found by its discovery document (`/.well-known/openid-configuration/`):

| | EDF | Octopus |
|---|---|---|
| issuer | `https://auth.edfgb-kraken.energy/token/` | `https://auth.octopus.energy/token/` |
| authorize, token | `…/authorize/`, `…/token/` | the same |
| response types | `code`, `token`, `id_token` and their combinations | the same |
| client authentication | `client_secret_post`, `client_secret_basic` only | the same |
| PKCE (`code_challenge_methods_supported`) | not listed | not listed |
| scopes | about 140, including `view:detailed-usage`, `query:agreements`, `query:electricity-meter-point-details`, `view:api-key`, `full-customer-access` | the same |

**EMT-Lite cannot use it yet.** OAuth needs a client registered with the supplier; the only client
authentication listed needs a secret, which a page with no server cannot keep; and PKCE, which lets a
browser app sign in without one, is not listed. The user, 7 Dec 2026: OAuth for third parties *is coming*.

**What is likely to go.** Only `email` and `password` are deprecated; `APIKey` and `refreshToken` are
not, and the Auth Server's own scopes include `view:api-key`. OAuth's usual target is the app that
collects a customer's password, so the password sign-in should go first. Withdrawing keys would break
Octopus's public developer docs and every integration built on them, so it is less likely, and would
come with notice and an OAuth route — EDF, which documents no API and already regenerates keys, is the
likelier to tighten. Hence §3.1: the key first, the password only as a fallback.

**When OAuth opens to third parties**, EMT-Lite would ask each supplier to register it as a public
client with PKCE and read-only scopes (`view:detailed-usage`, `query:agreements`,
`query:electricity-meter-point-details`, `view:account-number`), and sign in on the supplier's own page,
so EMT-Lite never sees a password at all. Without PKCE it would need a small server to hold the secret,
which breaks design §2. EMT faces the same choice, with a server it already has.

**Early warning.** The weekly Kraken check (`scripts/check-kraken.mjs`) validates the fields EMT-Lite's
documents use, but the sign-in's `APIKey` and `refreshToken` travel in a variable (`$input`), which
document validation never sees: had `APIKey` been deprecated, the check would have passed. PR 1 adds a
check that the input fields EMT-Lite sends are not deprecated, run against both suppliers' hosts.

### 2.4 Not known yet (for an EDF customer to check, §7)

- Where an EDF customer finds their API key, and whether the page shows it in full.
- Whether EDF's refresh token works, and for how long (design §4.4 asks the same of Octopus's).
- Whether a password sign-in from a browser meets a captcha (`captchaResponse` is an input).
- After a switch, whether the old supplier still answers readings and costs for the dates it supplied,
  and whether both accounts list the same MPAN.

## 3. Decided (the user, 7 Dec 2026)

1. **EDF signs in with email and password, or with its API key.** At first the key was to come first,
   as it is not deprecated; once the EDF integration in §2.2 showed EDF customers have no key page, the
   user decided (7 Dec 2026) that **EDF's form opens on email and password**, with *"Have an EDF API key?
   Use it instead"* a click away. Octopus stays key only. A password is used once, for a token, and never
   kept — not in memory after the token arrives, not in the browser, not in the cache.
2. **"Add another supplier."** Sign in to one supplier as now; a link signs in to a second. Each
   fuel comes from the account that has it. The tabs, bills and heatmaps stay as they are.
3. **Join accounts by date.** If both accounts have electricity (a switch), each supplies the dates
   its agreement covers, and bills follow the switch (§5.6). Rejected: asking which one to use.

## 4. The rule that makes it simple

EMT-Lite already prices **by date**: the agreement in force on a day gives its tariff, standing charge
and VAT (`agreementAt`, design §5). So if every agreement carries **which sign-in it came from**,
joining two accounts is: put the agreements of the same meter side by side, and ask each half-hour of
the sign-in whose agreement covers it. The bill rules do not need to know there were two suppliers,
except where a bill period starts and ends (§5.6).

## 5. Design

### 5.1 Suppliers

A small table, `src/suppliers.js`, the one place a supplier is described:

| id | name | API host | key page | rate-line rules |
|---|---|---|---|---|
| `octopus` | Octopus Energy | `https://api.oegb-kraken.energy` | octopus.energy → Personal details → API access | `INTELLI` 23:30–05:30, Agile |
| `edf` | EDF | `https://api.edfgb-kraken.energy` | *to confirm (§2.4)* | `GOELEC` 23:00–05:00 (pre-SMB IOG) |

E.ON Next joins when someone can confirm its host and sign-in, as in EMT.

### 5.2 The client

`Octopus` becomes `Kraken`, built for a supplier: the same GraphQL helper, retries and mutation guard,
against that supplier's host. Messages name the supplier ("EDF answered 503…"). Sign-in:

- `signInWithKey(key)` — `{APIKey}`, as now.
- `signInWithPassword(email, password)` — `{email, password}`; the arguments are not stored. A
  refusal says so and suggests the key; it is never retried (EMT's rule: a repeated refused login
  could lock the customer's account).
- `signInWithRefreshToken(rt)` — as now.

`publishedRates` (REST, Agile only) stays Octopus's.

### 5.3 Sign-ins

The page holds a list of **sign-ins**: `{ supplier, client, number }`, one per account. The first is
made from the sign-in form. **Add another supplier** opens the same form for a second. Any supplier may
be added, the same one included: someone who left Octopus and came back has two Octopus accounts, each
holding part of the history, which is the same problem as a switch. A key with
several accounts asks which, as now. Sign out forgets them all.

### 5.4 The meters, across sign-ins

`describeAccount` stays pure and per account. A new `joinAccounts(described[])` makes what the rest of
the page reads today (`info.import`, `info.export`, `info.gas`, billing, VAT):

- For each of import, export and gas: gather that kind of meter point from every account. Pick the
  meter as now (the one with an agreement in force, else the first) by MPAN or MPRN.
- That meter's **agreements from every account that lists it**, each tagged with its sign-in, sorted by
  `validFrom`. Where two overlap, the later one wins from its `validFrom` (a switch is the new supplier
  from its start date).
- A meter only one account has (electricity from EDF, gas from Octopus) simply has one sign-in's
  agreements: the common case needs nothing more.
- A different import MPAN on each account is a move of house, not a switch: the page says so and uses
  the one in force, as now.

### 5.5 Asking for half-hours

Each month is asked in windows of at most 10 days (design §5.3). The windows are also **cut at
agreement boundaries**, and each piece is asked of the sign-in whose agreement covers it; a piece no
agreement covers is not asked (it is "before supply", as now). Cost recovery (day → month → noon to
noon) runs per piece, against the same sign-in. Export and gas the same. Cached months are keyed by the
account numbers, meters and month, so a month spanning a switch is one entry holding both parts.

Rate limits are per supplier: each client paces its own requests (design §5.4), so two suppliers load
in parallel.

### 5.6 Bills across a switch

- **Billing day** comes from the account whose agreement is in force on the period's start; a person
  can still set their own (design §5.2), per supplier.
- **A switch ends a bill.** The old supplier's last period ends on the switch date; the new
  supplier's first period starts on it and ends on its next billing day. Both are real bills: each
  supplier sent one.
- Standing charge, VAT (domestic or business, per account) and the rate line already come from the
  agreement in force on each day.
- *Bill*, *Month*, *Quarter* and *Year* views: Month, Quarter and Year are calendar spans and simply
  include both suppliers' days; the card lists each supplier's standing charge and energy on their
  own lines, as it already lists a tariff change.

### 5.7 Remember me

`localStorage` holds a list `[{ supplier, number, rt, rtExp }]` in place of one token. On a return
visit each signs in with its refresh token; one that has expired asks again for **that** supplier only
("EDF: sign in again"), and the other loads meanwhile. A password is never remembered: only the refresh
token a sign-in returns, as for a key.

### 5.8 Trust, CSP and the sign-in page

- `connect-src https://api.oegb-kraken.energy https://api.edfgb-kraken.energy`. The CSP test
  (`e2e/csp.spec.js`) and the Kraken schema check (`scripts/check-kraken.mjs`, run against both hosts)
  follow. Since 16 Dec 2026 also `https://api.backend.octopus.energy`, for an Octopus account's Octoplus events
  only (design §5.6).
- The trust line: *"Your key, or your password, goes from this browser to your supplier — Octopus or EDF
  — and nowhere else."* README, SECURITY and CONTRIBUTING the same.
- The form: a supplier choice (Octopus, EDF). Octopus shows the key box with its key link. EDF opens on
  an email and a password field (`autocomplete="username"` / `"current-password"`, so a password manager
  can fill it), with *"Have an EDF API key? Use it instead"* to swap to the key box. The password field
  is cleared as the request goes.
- The header names each sign-in ("Octopus A-0000ABC7 · EDF A-0000ABC8"); the page title and messages
  say "your supplier" where they now say "Octopus".

### 5.9 Not changed

The demo (Octopus, made-up figures); the heatmaps; the gas heatmap's rules (half-hours only, no bill);
the bill rounding; the cache's settle rule.

## 6. Building it, in pull requests

1. **Suppliers and EDF on its own.** `suppliers.js`, `Kraken` with key and password sign-in, the form's
   supplier choice, `GOELEC`, CSP for both hosts, wording. The Kraken check runs against both hosts and
   also fails on a deprecated sign-in input EMT-Lite sends (§2.3). One sign-in, EDF or Octopus.
2. **A second sign-in.** The sign-in list, *Add another supplier*, `joinAccounts`, routing by sign-in,
   Remember me as a list. Electricity from one, gas from the other.
   *Built:* `joinAccounts` (data.js) marks each meter with `src`, its account's index, and
   `AccountData.via` asks each meter of its own sign-in. Where both accounts have electricity, the one
   supplying now is used until PR 3. A gas-only first sign-in shows the gas heatmap and a notice to add
   the electricity supplier. The header link reads *Add a supplier*. Remember me stores `signIns`, a
   list; one stored before (a single `rt`) is read as Octopus's. A remembered sign-in that cannot be
   reached is kept for next time; one expired or refused is dropped and named. One Octopus sign-in
   keeps its cache key; two key on both accounts.
3. **A switch.** Agreements from both accounts on one meter, windows cut at a switch, bills ending at it.
   *Built:* `joinMeter` (data.js) joins a meter's agreements from every account listing the same MPAN
   or MPRN, tagged `src`, an earlier one ending where a later one starts (an old supplier can still
   list its agreement as open: the found bug — where two are in force, the one that started last
   supplies now). `supplySpans` gives who supplied when; `piecesBySupplier` cuts a month's windows at
   a switch, and `AccountData._askMeter` asks each piece of its supplier and recovers costs there from
   that supplier's own start. A piece before any supply is asked of the next supplier, as one supplier
   alone is asked today (§5.5 said "not asked"; asking keeps the heatmap as it is). Bills:
   `switchedBillPeriods` (periods.js) cuts each supplier's own periods to its days; the supplier now
   keeps the billing rule the page holds (the user may set its day), the other its own, or calendar
   months without one. **Not handled:** VAT is the account supplying now's — both domestic is the
   calendar either way, but a business account joined to a domestic one is priced at the current
   one's rule throughout.

Each with tests on fake clients (a meter on two accounts, a switch mid-month, an expired sign-in of
two), and the real-account check the user can do on Octopus after each.

## 7. To check with an EDF customer

- [ ] The key: where EDF shows it, and that signing in with it loads bills.
- [ ] Email and password: signs in, no captcha; a wrong password says so and is not retried.
- [ ] Side by side with EMT: sign in to EMT-Lite with email and password while EMT is running on the
      same EDF account (or the EDF app or website is signed in); EMT carries on with no banner and no
      refused login, and EDF's app still works. Each sign-in should be its own session (only
      `regenerateSecretKey`, which neither app sends, cancels others); not yet seen on EDF.
- [ ] A key minted by another tool (the EDF Home Assistant integration's): after that tool mints a new
      one, a remembered EMT-Lite sign-in either still loads, or asks to sign in again — say which.
- [ ] Remember me: the refresh token signs in on a return visit, and how long it lasts.
- [ ] GoElectric: the off-peak band and the rate line look right against a bill.
- [ ] Octopus gas with EDF electricity (or the reverse): both tabs load.
- [ ] A switch, from someone who has one: the old supplier's dates still load, and the bills end and
      start on the switch date.

## 8. Rejected

- **Email and password only, as EMT.** Rides on a sign-in Kraken has deprecated: the key stays a click
  away for an EDF customer who has one, and is what remains if the password sign-in goes.
- **The key first for EDF.** Decided first, then reversed the same day (§3.1): EDF shows no key page.
- **Choosing a supplier for each fuel up front.** More to fill in for the common one-supplier case.
- **Asking which account to use when both have electricity.** Leaves a switcher with half a history.
- **Minting an EDF key from a password sign-in.** Cancels every other key on the account (EMT's design §2.1).
- **OAuth now.** Not open to third parties: no registered client, no PKCE (§2.3). The way forward
  when it opens.
