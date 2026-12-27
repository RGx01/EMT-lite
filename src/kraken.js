// The only code that talks to a supplier (design §4, §5). Each client is built for one supplier
// (src/suppliers.js: Octopus at api.oegb-kraken.energy, EDF at api.edfgb-kraken.energy), and every
// request goes to that supplier's host, which the page's CSP enforces as well. One question, the Octoplus
// events, goes to Octopus's app API instead (joinedEvents): the token goes there, never the key.
//
// The API key, or an email and password (EDF, docs/suppliers-design.md §3), is used once, for
// obtainKrakenToken, and is not kept: the page holds the token (about an hour) and the refresh token.
// No mutation other than obtainKrakenToken is ever sent.

import { TOKEN_MUTATION, ACCOUNT_NUMBERS, ACCOUNT_INFO, BILLING_TRIGGER, measurementsQuery, GAS_MEASUREMENTS, CREDITS, STATEMENTS, POINTS_BALANCE, JOINED_EVENTS } from './queries.js';
import { parseCredit, parseStatement, parsePoints, parseEvent } from './credits.js';
import { parseNode, parseGasNode } from './measurements.js';
import { isoLocal, midnight, addDays, addMonths, parseKey, noon } from './time.js';
import { supplierOf } from './suppliers.js';

const RETRY_DELAYS = [1000, 2000, 4000, 8000];
const PACE_MS = 400;               // between request starts: one account's limit is shared (design §5.4)
const MAX_IN_FLIGHT = 4;           // small asks, a few at a time: EMT found big asks time out
const REFRESH_SKEW_S = 120;


export class KrakenError extends Error {
  constructor(message, { code = null, status = null, refused = false } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.refused = refused;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function jwtExp(token) {
  try {
    const b = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b)).exp || null;
  } catch {
    return null;
  }
}

export class Kraken {
  constructor(supplier = 'octopus') {
    this.supplier = supplierOf(supplier);
    this.gqlUrl = `${this.supplier.api}/v1/graphql/`;
    this.restUrl = `${this.supplier.api}/v1`;
    this.token = null;
    this.tokenExp = null;
    this.refreshToken = null;
    this.refreshExp = null;          // Unix seconds (Octopus's refreshExpiresIn)
    this._last = 0;
  }

  // ── sign-in ────────────────────────────────────────────────────────────────

  async signInWithKey(apiKey) {
    await this._obtain({ APIKey: String(apiKey).trim() });
  }

  /** Email and password (EDF; deprecated on Kraken, so a fallback for a key, design §2.3). Used for
   *  this one request and not kept. A refusal is never retried: repeated refused logins could lock
   *  the customer's account (EMT's EDF design §4). */
  async signInWithPassword(email, password) {
    try {
      await this._obtain({ email: String(email).trim(), password: String(password) });
    } catch (e) {
      // could not reach them, or they were busy (an HTTP status, or Kraken's rate limit): not a refusal
      if (e.status != null || e.code === 'KT-CT-1199') throw e;
      throw new KrakenError(`${this.supplier.name} did not accept that email and password. Check them, or sign in with your API key.`,
        { code: e.code, refused: true });
    }
  }

  /** A remembered sign-in. A refusal (revoked, or past its life) says so in words, not Kraken's. */
  async signInWithRefreshToken(refreshToken) {
    try {
      await this._obtain({ refreshToken });
    } catch (e) {
      if (e.status != null || e.code === 'KT-CT-1199') throw e;
      throw new KrakenError(`${this.supplier.name} no longer accepts the sign-in remembered on this device. Sign in again.`,
        { code: e.code, refused: true });
    }
  }

  async _obtain(input) {
    const data = await this._post(TOKEN_MUTATION, { input }, false);
    const t = data.obtainKrakenToken;
    if (!t?.token) throw new KrakenError(`${this.supplier.name} did not return a token.`);
    this.token = t.token;
    this.tokenExp = jwtExp(t.token);
    this.refreshToken = t.refreshToken || null;
    this.refreshExp = t.refreshExpiresIn || null;
    this.onTokens?.(this);
  }

  async _ensureToken() {
    if (!this.token) throw new KrakenError('Not signed in.');
    if (this.tokenExp && Date.now() / 1000 > this.tokenExp - REFRESH_SKEW_S) {
      if (!this.refreshToken) throw new KrakenError(`Your ${this.supplier.name} session has expired. Sign in again.`);
      // requests run several at a time: the first to notice refreshes, the rest wait for it
      this._refreshing = this._refreshing || this._obtain({ refreshToken: this.refreshToken })
        .finally(() => { this._refreshing = null; });
      await this._refreshing;
    }
  }

  signOut() {
    this.token = this.tokenExp = this.refreshToken = this.refreshExp = null;
  }

  // ── transport ──────────────────────────────────────────────────────────────

  async gql(query, variables = {}) {
    if (/^\s*mutation\b/.test(query)) throw new KrakenError('EMT-Lite sends no mutations.');
    await this._ensureToken();
    return this._post(query, variables, true);
  }

  async _pace() {
    const wait = this._last + PACE_MS - Date.now();
    this._last = Math.max(Date.now(), this._last + PACE_MS);     // reserve the next start
    if (wait > 0) await sleep(wait);
  }

  /** Run `fn` when fewer than MAX_IN_FLIGHT requests are out. */
  async _slot(fn) {
    this._inFlight = this._inFlight || 0;
    this._queue = this._queue || [];
    if (this._inFlight >= MAX_IN_FLIGHT) await new Promise((r) => this._queue.push(r));
    this._inFlight++;
    try {
      return await fn();
    } finally {
      this._inFlight--;
      this._queue.shift()?.();
    }
  }

  _post(query, variables, auth, to) {
    return this._slot(() => this._postNow(query, variables, auth, to));
  }

  async _postNow(query, variables, auth, { url = this.gqlUrl, retries = RETRY_DELAYS.length } = {}) {
    if (/^\s*mutation\b/.test(query) && query !== TOKEN_MUTATION) {
      throw new KrakenError('EMT-Lite sends no mutations.');
    }
    for (let attempt = 0; ; attempt++) {
      await this._pace();
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: this.token } : {}) },
          body: JSON.stringify({ query, variables }),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        });
      } catch (e) {
        if (attempt < retries) { await sleep(RETRY_DELAYS[attempt]); continue; }
        throw new KrakenError(`Could not reach ${this.supplier.name}. Check your connection.`, { status: 0 });
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) { await sleep(RETRY_DELAYS[attempt]); continue; }
        throw new KrakenError(`${this.supplier.name} answered ${res.status}. Try again later.`, { status: res.status });
      }
      const body = await res.json().catch(() => ({}));
      const errors = body.errors || [];
      if (errors.length) {
        const code = errors[0]?.extensions?.errorCode || null;
        if (code === 'KT-CT-1199' && attempt < retries) {
          await sleep(RETRY_DELAYS[attempt] * 4);
          continue;
        }
        throw new KrakenError(errors[0]?.message || `${this.supplier.name} returned an error.`, { code });
      }
      return body.data || {};
    }
  }

  // ── what the page asks ─────────────────────────────────────────────────────

  async accountNumbers() {
    const d = await this.gql(ACCOUNT_NUMBERS);
    return (d.viewer?.accounts || []).map((a) => a.number);
  }

  async accountInfo(number) {
    const d = await this.gql(
      ACCOUNT_INFO,
      { n: number },
    );
    return d.account || null;
  }

  /** Kraken's billing trigger: the day of the month billing runs, if the account has one. */
  async billingTrigger(number) {
    const d = await this.gql(
      BILLING_TRIGGER,
      { n: number },
    );
    return d.account?.billingTriggerConfiguration || null;
  }

  /** Half-hours for [fromKey, toKey) local days, with costs. `direction`: CONSUMPTION | GENERATION. */
  async measurements(number, mpan, fromKey, toKey, direction = 'CONSUMPTION') {
    return this.measurementsBetween(number, mpan, midnight(fromKey), midnight(toKey), direction);
  }

  /** Half-hours for [startMs, endMs). Ask exact local days or months: a padded window comes back
   *  without costs (design §5.3). */
  async measurementsBetween(number, mpan, startMs, endMs, direction = 'CONSUMPTION') {
    const dir = direction === 'GENERATION' ? 'GENERATION' : 'CONSUMPTION';
    return this._paged(measurementsQuery(dir), { n: number, mpan, start: isoLocal(startMs), end: isoLocal(endMs) }, parseNode);
  }

  /** Half-hourly gas readings for [fromKey, toKey) local days (the gas heatmap; no costs). */
  async gasMeasurements(number, mprn, fromKey, toKey) {
    return this._paged(GAS_MEASUREMENTS, { n: number, mprn, start: isoLocal(midnight(fromKey)), end: isoLocal(midnight(toKey)) }, parseGasNode);
  }

  /** Every page of a measurements connection, 500 rows a page, each node through `parse`. */
  async _paged(q, vars, parse) {
    const out = [];
    let after = null;
    for (let page = 0; page < 200; page++) {
      const d = await this.gql(q, { ...vars, first: 500, after });
      const conn = (d.account?.properties || []).map((p) => p.measurements).find((m) => m && (m.edges || m.pageInfo));
      if (!conn) break;
      for (const e of conn.edges || []) {
        const iv = parse(e.node);
        if (iv) out.push(iv);
      }
      if (!conn.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break;
      after = conn.pageInfo.endCursor;
    }
    return out;
  }

  /** The account's credits posted on or after `fromKey`. */
  async credits(number, fromKey) {
    return this._pagedAccount(CREDITS, { n: number, from: fromKey }, 'transactions', parseCredit);
  }

  /** The statements issued on or after `fromKey`. */
  async statements(number, fromKey) {
    return this._pagedAccount(STATEMENTS, { n: number, from: fromKey }, 'bills', parseStatement);
  }

  /** The Octopoints held now, { points, pence }, or null; never asked of a supplier without them. */
  async pointsBalance(number) {
    if (!this.supplier.octopoints) return null;
    return parsePoints((await this.gql(POINTS_BALANCE, { n: number })).loyaltyPointsBalance);
  }

  /** The Octoplus events the account joined, from Octopus's app API, with this sign-in's token (never
   *  the key). Undocumented, so tried once more at most, and its answer not taken on trust: an answer
   *  without the list is an error. Null for a supplier without one. */
  async joinedEvents(number) {
    if (!this.supplier.eventsApi) return null;
    await this._ensureToken();
    const d = await this._post(JOINED_EVENTS, { n: number }, true, { url: `${this.supplier.eventsApi}/v1/graphql/`, retries: 1 });
    const list = d.savingSessions?.account?.joinedEvents;
    if (!Array.isArray(list)) throw new KrakenError(`${this.supplier.name} did not return the events.`);
    return list.map(parseEvent).filter(Boolean);
  }

  /** Every page of one of the account's own connections, each node through `parse`. */
  async _pagedAccount(q, vars, field, parse) {
    const out = [];
    let after = null;
    for (let page = 0; page < 50; page++) {
      const conn = (await this.gql(q, { ...vars, after })).account?.[field];
      for (const e of conn?.edges || []) {
        const x = parse(e?.node);
        if (x) out.push(x);
      }
      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break;
      after = conn.pageInfo.endCursor;
    }
    return out;
  }

  /** A tariff's published unit rates, ex VAT, p/kWh, each with the time it holds: [{ from, to, exc }].
   *  `kind` is the price list ('standard-unit-rates', or a day / night / EV one, prices.js). Public: no
   *  key or token is sent. Without `toKey`, to the last one published. */
  async publishedRates(productCode, tariffCode, fromKey, toKey = null, kind = 'standard-unit-rates') {
    const REST = this.restUrl;
    const out = [];
    let url = `${REST}/products/${encodeURIComponent(productCode)}/electricity-tariffs/${encodeURIComponent(tariffCode)}`
      + `/${kind}/?page_size=1500&period_from=${encodeURIComponent(new Date(midnight(fromKey)).toISOString())}`
      + (toKey ? `&period_to=${encodeURIComponent(new Date(midnight(toKey)).toISOString())}` : '');
    for (let page = 0; url && page < 20; page++) {
      await this._pace();
      const body = await this._slot(async () => {
        const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!res.ok) throw new KrakenError(`${this.supplier.name} answered ${res.status} for published rates.`, { status: res.status });
        return res.json();
      });
      out.push(...(body.results || []));
      url = body.next && body.next.startsWith(REST) ? body.next : null;
    }
    return out.map((r) => ({ from: Date.parse(r.valid_from), to: r.valid_to ? Date.parse(r.valid_to) : Infinity, exc: r.value_exc_vat }));
  }
}

/**
 * Fill costs Octopus left out (EMT's recover_measurement_costs, design §5.3), in EMT's order:
 * each half-hour's exact local DAY; what that leaves, its local MONTH; what that leaves, NOON TO
 * NOON (the previous noon to this noon for a half-hour before midday, else this noon to the next).
 * On some days Octopus costs nothing in any window that STARTS at that day's midnight, whatever
 * its end, and everything in one that starts later: noon to noon recovered 57 of 72 such
 * half-hours in EMT (18 Nov 2026). So a window with no costs at all is still worth recovering.
 *
 * Not asked: the last three days (usually not priced yet) and days before the supply started
 * (another supplier's kWh: Octopus prices none of it). Mutates and returns `intervals`.
 */
export async function recoverCosts(octo, number, mpan, intervals, direction, dayKeyOf, now = Date.now(), supplyFrom = null) {
  const recent = dayKeyOf(now - 3 * 86400000);
  const lacking = () => intervals.filter((iv) => iv.costExc == null && iv.kwh > 0 && dayKeyOf(iv.start) < recent
    && (!supplyFrom || dayKeyOf(iv.start) >= supplyFrom));
  const merge = (got) => {
    const by = new Map(got.filter((g) => g.costExc != null).map((g) => [g.start, g]));
    for (const iv of intervals) {
      const g = by.get(iv.start);
      if (iv.costExc == null && g) {
        iv.costExc = g.costExc;
        iv.offPeak = g.offPeak;
        iv.split = g.split;
        if (iv.standingExc == null) iv.standingExc = g.standingExc;
      }
    }
  };
  let asked = 0;
  const ask = async (windows) => {
    for (const [a, b] of [...windows.values()].sort((x, y) => y[0] - x[0])) {      // newest first
      if (!lacking().length) return;
      asked++;
      merge(await octo.measurementsBetween(number, mpan, a, b, direction));
    }
  };
  const windowsOf = (f) => { const m = new Map(); for (const iv of lacking()) { const w = f(iv); m.set(w.join(), w); } return m; };
  const total = lacking().length;
  if (!total) return intervals;
  const asked0 = asked;
  await ask(windowsOf((iv) => { const k = dayKeyOf(iv.start); return [midnight(k), midnight(addDays(k, 1))]; }));
  const afterDay = lacking().length;
  await ask(windowsOf((iv) => {
    const k = dayKeyOf(iv.start), first = `${k.slice(0, 8)}01`;
    const { y, m } = parseKey(first);
    return [midnight(first), midnight(addMonths(y, m, 1, 1))];
  }));
  await ask(windowsOf((iv) => {
    const k = dayKeyOf(iv.start), n = noon(k);
    return iv.start < n ? [noon(addDays(k, -1)), n] : [n, noon(addDays(k, 1))];
  }));
  // EMT's log line: counts only, nothing about the account
  const left = lacking().length;
  console.info(`recover costs ${direction}: ${total - left}/${total} half-hours recovered `
    + `(day ${total - afterDay}, then month and noon ${afterDay - left}), ${asked - asked0} requests, ${left} still without a cost`);
  return intervals;
}
