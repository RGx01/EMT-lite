// Loading an account (design §5): who, which meters, the billing day, then the half-hours a month
// at a time, newest first. Everything is held in memory; nothing is stored here.

import { recoverCosts } from './kraken.js';
import { reusable, monthKey, CACHE_SHAPE } from './cache.js';
import { byDay } from './measurements.js';
import { anchorFromBillingDay } from './periods.js';
import { statutoryRate } from './vat.js';
import { addMonths, addDays, parseKey, todayKey, dayKeyOf, midnight, HALF_HOUR, slotOf, dayWindows } from './time.js';

export const DEFAULT_MONTHS = 13;
// At most 482 half-hours (a clocks-back day has 50): one 500-row page of measurements.
export const WINDOW_DAYS = 10;

const dateKey = (iso) => (iso ? dayKeyOf(Date.parse(iso)) : null);

function isExportPoint(mp) {
  if (String(mp.direction || '').toUpperCase() === 'EXPORT') return true;
  if (String(mp.direction || '').toUpperCase() === 'IMPORT') return false;
  return (mp.agreements || []).some((a) => a.tariff?.isExport);
}

/** The agreement in force at `ms`: valid, and not a zero-length blip (EMT v5 #53). */
export function agreementAt(agreements, ms) {
  return (agreements || []).find((a) => {
    const f = a.validFrom ? Date.parse(a.validFrom) : -Infinity;
    const t = a.validTo ? Date.parse(a.validTo) : Infinity;
    return t > f && f <= ms && ms < t;
  }) || null;
}

/** An Agile tariff (the AGILE family, Agile Outgoing included), by its product or tariff code. */
export const isAgile = (tariff) => /AGILE/i.test(`${tariff?.productCode || ''} ${tariff?.tariffCode || ''}`);

/** A predicate on a half-hour's start (ms): the agreement in force then is Agile. Null when no
 *  agreement is, so an account never on Agile passes nothing (EMT's statement_kwh.covers). */
export function agileOn(agreements) {
  if (!(agreements || []).some((a) => isAgile(a.tariff))) return null;
  return (ms) => isAgile(agreementAt(agreements, ms)?.tariff);
}

function meterOf(mp) {
  const ags = (mp.agreements || []).slice().sort((a, b) => String(a.validFrom).localeCompare(String(b.validFrom)));
  return { mpan: mp.mpan, agreements: ags, from: dateKey(ags[0]?.validFrom) };
}

/** The default for a business account whose tariff does not show its VAT: the standard rate. */
export const BUSINESS_VAT_DEFAULT = 0.2;

/**
 * The account's VAT (design §5.3). Domestic: the calendar (vat.js). Business (Kraken's
 * `accountType` BUSINESS…): the rate its import tariff carries, standing charge inc VAT ÷ ex VAT,
 * from the agreement in force now (else the latest), snapped to a statutory rate; 20% if no tariff
 * shows one. One rate throughout: business VAT on electricity has not changed in the years loaded.
 */
export function accountVat(accountType, agreements, now = Date.now()) {
  if (!/^BUSINESS/i.test(String(accountType || ''))) return { business: false, rate: null, source: 'calendar' };
  const ags = [agreementAt(agreements, now), ...(agreements || []).slice().reverse()].filter(Boolean);
  for (const a of ags) {
    const inc = Number(a.tariff?.standingCharge), exc = Number(a.tariff?.preVatStandingCharge);
    const r = exc > 0 && inc > 0 ? statutoryRate(inc / exc - 1) : null;
    if (r != null) return { business: true, rate: r, source: 'tariff' };
  }
  return { business: true, rate: BUSINESS_VAT_DEFAULT, source: 'default' };
}

/** Pick meters and the billing rule from Octopus's account answer. Pure. */
export function describeAccount(number, acc, today = todayKey()) {
  const points = (acc?.properties || []).flatMap((p) => p.electricityMeterPoints || []);
  const now = Date.now();
  const live = (mp) => !!agreementAt(mp.agreements, now);
  const imports = points.filter((mp) => !isExportPoint(mp));
  const exports = points.filter(isExportPoint);
  const pick = (list) => list.find(live) || list[0] || null;
  const imp = pick(imports), exp = pick(exports);
  // Gas (the gas heatmap only): the meter point with an agreement in force, else the first.
  const gasPoints = (acc?.properties || []).flatMap((p) => p.gasMeterPoints || []).filter((g) => g?.mprn);
  const gp = gasPoints.find(live) || gasPoints[0] || null;
  const gas = gp ? (() => {
    const ags = (gp.agreements || []).slice().sort((a, b) => String(a.validFrom).localeCompare(String(b.validFrom)));
    return { mprn: gp.mprn, agreements: ags, from: dateKey(ags[0]?.validFrom) };
  })() : null;

  // The billing day (design §5.2): Octopus's periodStartDay. currentBillingPeriodStartDate is
  // not used: on the first real account it was the statement cycle's date, not the billing day.
  const bo = acc?.billingOptions || {};
  const months = (String(bo.periodLength || 'MONTHLY').toUpperCase() === 'QUARTERLY' ? 3 : 1)
    * Math.max(1, Number(bo.periodLengthMultiplier) || 1);
  const billing = bo.periodStartDay ? billingFromDay(bo.periodStartDay, 'octopus', today, months) : null;
  const vat = accountVat(acc?.accountType, imp ? meterOf(imp).agreements : [], now);
  return { number, import: imp && meterOf(imp), export: exp && meterOf(exp), gas, billing, vat };
}

/**
 * One view over several sign-ins (docs/suppliers-design.md §5.3–5.4): electricity from one supplier,
 * gas from another. `accounts` is [{ supplier, info }], `info` from describeAccount. Import, export
 * and gas are each taken from the account that has them; where more than one does, the one with an
 * agreement in force now (a switch's history joining is PR 3), else the first. Each meter carries
 * `src`, the index of its account, so its half-hours are asked of that sign-in. The billing rule and
 * VAT are the import account's: the electricity bill is its supplier's. Pure.
 */
export function joinAccounts(accounts, now = Date.now()) {
  const live = (m) => !!agreementAt(m.agreements, now);
  const pick = (kind) => {
    const has = accounts.map((a, i) => ({ m: a.info[kind], i })).filter((x) => x.m);
    return has.find((x) => live(x.m)) || has[0] || null;
  };
  const imp = pick('import'), exp = pick('export'), gas = pick('gas');
  const home = (imp || gas)?.i ?? 0;
  const at = (x) => (x ? { ...x.m, src: x.i } : null);
  const h = accounts[home].info;
  return {
    number: h.number,
    supplier: accounts[home].supplier,
    import: at(imp),
    export: at(exp),
    gas: at(gas),
    billing: h.billing ?? null,
    vat: h.vat,
    sources: accounts.map((a) => ({ supplier: a.supplier, number: a.info.number })),
  };
}

export const DEFAULT_BILLING_DAY = 1;

export function billingFromDay(day, source, today = todayKey(), months = 1) {
  const d = Math.max(1, Math.min(31, Math.round(Number(day)) || DEFAULT_BILLING_DAY));
  return { day: d, anchor: anchorFromBillingDay(d, today), months, source };
}

/** A monthly trigger day from Kraken's billing trigger configuration, or null. */
export function triggerDay(trigger) {
  if (!trigger || trigger.error || trigger.isActive === false) return null;
  const f = (trigger.operationFrequencies || []).find((o) => /MONTH/i.test(String(o.frequency || ''))
    && Number(o.multiplier || 1) === 1 && Number(o.triggerAtStartDay) >= 1);
  return f ? Number(f.triggerAtStartDay) : null;
}

/**
 * The billing rule, in order: a day the user chose; Octopus's periodStartDay; Kraken's monthly
 * billing trigger day; the 1st. Pure.
 */
export function chooseBilling({ userDay = null, info = null, trigger = null, today = todayKey() }) {
  if (userDay) return billingFromDay(userDay, 'user', today);
  if (info?.billing) return info.billing;
  const t = triggerDay(trigger);
  if (t) return billingFromDay(t, 'trigger', today);
  return billingFromDay(DEFAULT_BILLING_DAY, 'default', today);
}

/** The local months to load, newest first: `count` months ending with this one. */
/** How many days back Octopus's figures are provisional: a smart-charge dispatch is often re-banded,
 *  and the House / EV split corrected, a day or two after Octopus first prices a day. */
export const PROVISIONAL_DAYS = 3;

/** The loaded months holding today or a provisional day: what a refresh asks Octopus for again. */
export function provisionalMonths(loaded, today = todayKey()) {
  const from = addDays(today, -PROVISIONAL_DAYS);
  return monthsToLoad(2, today).filter((m) => loaded.includes(m.start) && m.end > from && m.start <= today);
}

export function monthsToLoad(count, today = todayKey()) {
  const { y, m } = parseKey(today);
  const out = [];
  for (let i = 0; i < count; i++) {
    const start = addMonths(y, m, 1, -i);
    const s = parseKey(start);
    out.push({ start, end: addMonths(s.y, s.m, 1, 1) });
  }
  return out;
}

/** Whether "Load 12 more months" could find anything older. No once the oldest month loaded starts
 *  on or before the first agreement of every meter (`froms`, a null where unknown), and no once a
 *  batch it loaded came back with no readings on any meter (`batchEmpty`): Octopus keeps half-hours
 *  only so far back, and not a fixed 12 months (25 on the first real account, Dec 2026). */
export function olderMayExist(froms, oldestLoaded, batchEmpty = false) {
  if (batchEmpty) return false;
  if (froms.length && froms.every(Boolean) && oldestLoaded && oldestLoaded <= froms.slice().sort()[0]) return false;
  return true;
}

export class AccountData {
  constructor(octo, info, cache = null) {
    this.octo = octo;
    this.info = info;
    this.cache = cache;           // the device cache (design §6), or null: Remember me off, or the demo
    this.imp = [];
    this.exp = [];
    this.gas = [];                // gas half-hours (the gas heatmap), when the account has gas
    this.published = new Map();   // slot start ms → p/kWh exc VAT (Agile)
    this.loaded = [];             // month starts loaded
    this.floor = null;            // the oldest month shown, once Octopus has nothing older (trimEmptyTail)
    this._rebuild();
  }

  _rebuild() {
    this.impDays = byDay(this.imp);
    this.expDays = this.info.export ? byDay(this.exp) : null;
    const lastOf = (ivs) => ivs.reduce((mx, iv) => Math.max(mx, iv.start), -Infinity);
    const li = lastOf(this.imp), le = lastOf(this.exp);
    this.impCover = { from: this.info.import?.from || null, last: Number.isFinite(li) ? li : null };
    this.expCover = { from: this.info.export?.from || null, last: Number.isFinite(le) ? le : null };
    this.gasDays = this.info.gas ? byDay(this.gas) : null;
    const lg = lastOf(this.gas);
    this.gasCover = { from: this.info.gas?.from || null, last: Number.isFinite(lg) ? lg : null };
    // the unit Octopus reports gas in (m³ or kWh): the most common one loaded
    const units = new Map();
    for (const g of this.gas) units.set(g.unit, (units.get(g.unit) || 0) + 1);
    this.gasUnit = [...units].sort((a, b) => b[1] - a[1])[0]?.[0] || 'kWh';
  }

  /** Whether any meter has a reading in `months` ([{start,end}]). */
  readingsIn(months) {
    const spans = months.map((m) => [midnight(m.start), midnight(m.end)]);
    const inside = (iv) => spans.some(([lo, hi]) => iv.start >= lo && iv.start < hi);
    return this.imp.some(inside) || this.exp.some(inside) || this.gas.some(inside);
  }

  /** Whether "Load 12 more months" could find anything older (olderMayExist); `batch` is the months
   *  the button just loaded, or null after the first load. */
  olderMayExist(batch = null) {
    const froms = [this.info.import, this.info.export, this.info.gas].filter(Boolean).map((m) => m.from);
    const oldest = this.shownMonths().at(-1)?.start || null;
    return olderMayExist(froms, oldest, Boolean(batch?.length) && !this.readingsIn(batch));
  }

  /** The import tariff in force on a day (its agreement at local noon), or null. */
  tariffOn(dayKey) {
    return agreementAt(this.info.import?.agreements, midnight(dayKey) + 12 * 3600000)?.tariff || null;
  }

  /** Published rates for one day as Map<slot, p exc VAT>, or null. */
  publishedFor(dayKey) {
    if (!this.published.size) return null;
    const out = new Map();
    const end = midnight(addDays(dayKey, 1));
    for (let t = midnight(dayKey); t < end; t += HALF_HOUR) {
      const r = this.published.get(t);
      if (r != null) out.set(slotOf(t), r);
    }
    return out.size ? out : null;
  }

  // A month is asked as windows of at most 10 local days, each within one 500-row page, import
  // and export together. Small asks are what EMT found reliable: its 60-day asks timed out where
  // 30-day ones landed (EMT CHANGELOG, 6 Nov 2026). The Octopus client keeps four in flight.
  async loadMonth(month) {
    const key = monthKey(this.info, month);
    const kept = this.cache ? await this.cache.get(key) : null;
    if (reusable(kept, month)) {
      // a month cached before gas was loaded: ask Octopus for its gas only, and keep it with the rest
      if (this.info.gas && !Array.isArray(kept.gas)) {
        kept.gas = await this._fetchGas(month);
        await this.cache?.put(key, kept);
      }
      this._add(month, kept.imp || [], kept.exp || [], kept.rates || [], kept.gas || []);
      return 'device';
    }
    const fresh = await this._fetchMonth(month);
    await this.cache?.put(key, { shape: CACHE_SHAPE, fetchedAt: Date.now(), ...fresh });
    this._add(month, fresh.imp, fresh.exp, fresh.rates, fresh.gas);
    return 'octopus';
  }

  /** Who to ask for a meter's half-hours: its own sign-in (joinAccounts' `src`), else the one client
   *  this was built with (one sign-in, the demo, the tests). */
  via(kind) {
    const src = this.info[kind]?.src;
    const s = src != null ? this.info.sources?.[src] : null;
    return s?.client ? { octo: s.client, number: s.number } : { octo: this.octo, number: this.info.number };
  }

  /** A month's gas half-hours, in the same 10-day windows as electricity, or [] without gas. */
  async _fetchGas(month) {
    const g = this.info.gas;
    if (!g) return [];
    const { octo, number } = this.via('gas');
    const windows = dayWindows(month.start, month.end, WINDOW_DAYS);
    return (await Promise.all(windows.map((w) => octo.gasMeasurements(number, g.mprn, w.start, w.end)))).flat();
  }

  _add(month, imp, exp, rates, gas = []) {
    this.imp.push(...imp);
    if (this.info.export) this.exp.push(...exp);
    if (this.info.gas) this.gas.push(...gas);
    for (const r of rates) {
      for (let s = r.from; s < Math.min(r.to ?? Infinity, midnight(month.end)); s += HALF_HOUR) this.published.set(s, r.exc);
    }
    this.loaded.push(month.start);
    this._rebuild();
  }

  /** Ask Octopus for a loaded month again, and put its answer in place of what was there: a day
   *  re-priced since, or costs that have arrived. */
  async refreshMonth(month) {
    const fresh = await this._fetchMonth(month);
    await this.cache?.put(monthKey(this.info, month), { shape: CACHE_SHAPE, fetchedAt: Date.now(), ...fresh });
    const lo = midnight(month.start), hi = midnight(month.end);
    const outside = (iv) => iv.start < lo || iv.start >= hi;
    this.imp = this.imp.filter(outside);
    this.exp = this.exp.filter(outside);
    this.gas = this.gas.filter(outside);
    for (const t of [...this.published.keys()]) if (t >= lo && t < hi) this.published.delete(t);
    this.loaded = this.loaded.filter((s) => s !== month.start);
    this._add(month, fresh.imp, fresh.exp, fresh.rates, fresh.gas);
  }

  async _fetchMonth(month) {
    const imp = this.info.import;
    const windows = dayWindows(month.start, month.end, WINDOW_DAYS);
    // each meter is asked of the sign-in it came from (via): import and export may be two suppliers'
    const fetchAll = async ({ octo, number }, mpan, dir) => (await Promise.all(
      windows.map((w) => octo.measurements(number, mpan, w.start, w.end, dir)))).flat();
    const importing = imp ? (async () => {
      const src = this.via('import');
      const got = await fetchAll(src, imp.mpan, 'CONSUMPTION');
      await recoverCosts(src.octo, src.number, imp.mpan, got, 'CONSUMPTION', dayKeyOf, Date.now(), imp.from);
      const ag = agreementAt(imp.agreements, midnight(month.start) + 15 * 86400000);
      const t = ag?.tariff;
      const rates = t?.productCode && /AGILE/i.test(t.productCode)
        ? await src.octo.publishedRates(t.productCode, t.tariffCode, month.start, month.end) : [];
      return { got, rates };
    })() : Promise.resolve(null);
    const exporting = this.info.export ? fetchAll(this.via('export'), this.info.export.mpan, 'GENERATION') : Promise.resolve(null);
    const [i, e, gas] = await Promise.all([importing, exporting, this._fetchGas(month)]);
    // nothing is added until the whole month is in, so a month is never half shown. A rate's
    // open end (Infinity) is stored as null: IndexedDB keeps it, but plainly.
    return { imp: i?.got || [], exp: e || [], gas, rates: (i?.rates || []).map((r) => ({ ...r, to: Number.isFinite(r.to) ? r.to : null })) };
  }

  /** The months to show: the unbroken run of loaded months back from this one. Months load
   *  several at a time, so a later one can arrive first; it waits until those between are in,
   *  rather than showing them as gaps. Newest first. */
  shownMonths(today = todayKey()) {
    const out = [];
    for (const m of monthsToLoad(this.loaded.length, today)) {
      if (!this.loaded.includes(m.start) || (this.floor && m.start < this.floor)) break;
      out.push(m);
    }
    return out;
  }

  /** Once Octopus has nothing older: stop showing the run of months at the far end with no reading
   *  on any meter, so a last press of "Load 12 more months" does not leave a year of empty grids.
   *  Months with readings, and empty ones between them, stay. */
  trimEmptyTail() {
    const shown = this.shownMonths();
    const withReadings = shown.filter((m) => this.readingsIn([m]));
    if (withReadings.length) this.floor = withReadings.at(-1).start;
  }

  firstDay() {
    return this.shownMonths().at(-1)?.start || todayKey();
  }
}
