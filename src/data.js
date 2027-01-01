// Loading an account (design §5): who, which meters, the billing day, then the half-hours a month
// at a time, newest first. Everything is held in memory; nothing is stored here.

import { recoverCosts } from './kraken.js';
import { supplierOf } from './suppliers.js';
import { isAgile, priceKinds, priceExport, rateImport, clockRates } from './prices.js';
import { creditsFor, chargedDay, eventsFor, matchHappyHours, HAPPY_HOUR } from './credits.js';
import { reusable, monthKey, CACHE_SHAPE } from './cache.js';
import { byDay } from './measurements.js';
import { anchorFromBillingDay, billPeriods, switchedBillPeriods } from './periods.js';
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

export { isAgile };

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
  const imp = joinMeter(accounts, 'import', now), exp = joinMeter(accounts, 'export', now), gas = joinMeter(accounts, 'gas', now);
  const home = (imp || gas)?.src ?? 0;
  const h = accounts[home].info;
  return {
    number: h.number,
    supplier: accounts[home].supplier,
    import: imp,
    export: exp,
    gas,
    billing: h.billing ?? null,
    // each account's own billing rule, for the bills either side of a switch (switchedBillPeriods)
    billings: accounts.map((a) => a.info.billing ?? null),
    // VAT is the electricity account's now: a domestic account on either side is on the calendar, so a
    // switch moves nothing; a business account joined to a domestic one is not handled (§5.6)
    vat: h.vat,
    sources: accounts.map((a) => ({ supplier: a.supplier, number: a.info.number })),
  };
}

const msOf = (iso) => (iso ? Date.parse(iso) : -Infinity);
const idOf = (kind, m) => (kind === 'gas' ? m.mprn : m.mpan);

/**
 * One kind of meter (import, export or gas) across the accounts (docs/suppliers-design.md §5.4): the
 * one with an agreement in force now, else the first; and if another account lists the SAME meter
 * (MPAN or MPRN: a switch, or leaving a supplier and coming back), its agreements joined in, each
 * tagged `src`, sorted, a later one winning from its start where two overlap. `src` on the meter is
 * the account supplying it now. Pure.
 */
export function joinMeter(accounts, kind, now = Date.now()) {
  const has = accounts.map((a, i) => ({ m: a.info[kind], i })).filter((x) => x.m);
  if (!has.length) return null;
  // in force now; where two are (an old supplier still listing its agreement as open), the one that
  // started last supplies now
  const inForce = has.map((x) => ({ ...x, a: agreementAt(x.m.agreements, now) })).filter((x) => x.a)
    .sort((p, q) => msOf(q.a.validFrom) - msOf(p.a.validFrom));
  const chosen = inForce[0] || has[0];
  const same = has.filter((x) => idOf(kind, x.m) === idOf(kind, chosen.m));
  if (same.length === 1) return { ...chosen.m, src: chosen.i };
  const ags = same.flatMap((x) => (x.m.agreements || []).map((a) => ({ ...a, src: x.i })))
    .sort((a, b) => msOf(a.validFrom) - msOf(b.validFrom));
  for (let k = 0; k + 1 < ags.length; k++) {
    const next = ags[k + 1].validFrom;
    const ends = ags[k].validTo ? msOf(ags[k].validTo) : Infinity;
    if (next && ends > msOf(next)) ags[k] = { ...ags[k], validTo: next };    // runs on past the next: it ends there
  }
  return { ...chosen.m, agreements: ags, from: dateKey(ags[0]?.validFrom), src: chosen.i };
}

/** Who supplied a meter when: runs of its agreements by account, [{ src, from, to }] as local day
 *  keys, `to` exclusive or null while it runs. One run for a meter only one account has. Pure. */
export function supplySpans(meter) {
  if (!meter) return [];
  // a zero-length blip (EMT v5 #53) supplied nothing
  const ags = (meter.agreements || []).filter((a) => a.src != null && !(a.validTo && msOf(a.validTo) <= msOf(a.validFrom)));
  if (!ags.length) return [{ src: meter.src ?? null, from: meter.from ?? null, to: null }];
  const out = [];
  for (const a of ags) {
    const from = dateKey(a.validFrom), to = a.validTo ? dateKey(a.validTo) : null;
    const last = out.at(-1);
    if (last && last.src === a.src) last.to = to;
    else out.push({ src: a.src, from, to });
  }
  return out;
}

/** A month's windows cut where the supplier changes, each piece with the account to ask (`src`):
 *  the one supplying its first day, else the next to supply (days before any supply, as one supplier
 *  alone asks them today), else the last. Pure. */
export function piecesBySupplier(windows, spans) {
  if (spans.length <= 1) return windows.map((w) => ({ ...w, src: spans[0]?.src ?? null }));
  const cuts = spans.flatMap((sp) => [sp.from, sp.to]).filter(Boolean);
  const srcOn = (k) => (spans.find((sp) => (!sp.from || sp.from <= k) && (!sp.to || k < sp.to))
    || spans.find((sp) => sp.from && sp.from > k) || spans.at(-1)).src;
  const out = [];
  for (const w of windows) {
    const inside = [...new Set(cuts.filter((c) => c > w.start && c < w.end))].sort();
    let start = w.start;
    for (const c of [...inside, w.end]) { out.push({ start, end: c, src: srcOn(start) }); start = c; }
  }
  return out;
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

/** The bill periods over [first, last], [{ start, end }], or [] with no billing rule. Across a switch of
 *  supplier, each one's bills, ending and starting on the switch date: the supplier now keeps the billing
 *  rule the page holds (the user may have set its day); the other its own. */
export function billsOver(info, first, last) {
  const b = info.billing;
  if (!b) return [];
  const spans = supplySpans(info.import);
  if (spans.length > 1) {
    const now = info.import.src;
    return switchedBillPeriods(spans.map((sp) => ({
      from: sp.from, to: sp.to, billing: sp.src === now ? b : info.billings?.[sp.src] ?? null,
    })), first, last);
  }
  return billPeriods(b.anchor, b.months, first, last);
}

const STANDING = 'standing-charges';     // the published price list of daily standing charges

export class AccountData {
  constructor(octo, info, cache = null) {
    this.octo = octo;
    this.info = info;
    this.cache = cache;           // the device cache (design §6), or null: Remember me off, or the demo
    this.imp = [];
    this.exp = [];
    this.gas = [];                // gas half-hours (the gas heatmap), when the account has gas
    this.published = new Map();   // slot start ms → p/kWh exc VAT (Agile)
    this.publishedExp = new Map();   // the same for Agile Outgoing
    this.prices = new Map();      // every other tariff's published prices: key → { from, records } (loadPrices)
    this.loaded = [];             // month starts loaded
    this.floor = null;            // the oldest month shown, once Octopus has nothing older (trimEmptyTail)
    this.credits = [];            // per account that supplies electricity (loadCredits); never cached
    this.creditsFailed = [];      // the accounts (src) whose credits could not be read
    this._rebuild();
  }

  /** The credits, statements, Octopoints and joined events of each account supplying the electricity, where its
   *  supplier gives them (src/suppliers.js `credits`). Asked once a visit, and again for older months;
   *  kept on the page only, never on the device. A failure never stops the bills: it keeps what was
   *  read before, and the card says so. */
  async loadCredits(fromKey) {
    const srcs = [...new Set(supplySpans(this.info.import).map((sp) => sp.src))];
    const asked = srcs.filter((src) => supplierOf(this.info.sources?.[src]?.supplier ?? this.info.supplier).credits);
    const failed = [];
    const got = await Promise.all(asked.map(async (src) => {
      const { octo, number } = this.via('import', src ?? undefined);
      const [c, s, p, e] = await Promise.allSettled([octo.credits(number, fromKey), octo.statements(number, fromKey), octo.pointsBalance(number), octo.joinedEvents(number)]);
      const before = this.credits.find((x) => x.src === src);
      if (c.status === 'rejected') failed.push(src);
      return { src,
        credits: c.status === 'fulfilled' ? c.value : before?.credits || [],
        statements: s.status === 'fulfilled' ? s.value : before?.statements || [],
        points: p.status === 'fulfilled' ? p.value : before?.points ?? null,
        events: e.status === 'fulfilled' ? e.value : before?.events ?? null };   // null: never read
    }));
    this.credits = got;
    this.creditsFailed = failed;
  }

  /** The bill card's credits for [start, end) days: { groups, pence, events, points, gas, failed,
   *  eventsMissing }. `gas` and `failed` name the suppliers they are true of, or are null. A Weekend
   *  Happy Hour credit has its `event` where one was found. The points are held now, so only the
   *  period holding today has them, from the account supplying it now. */
  creditsIn(start, end, today = todayKey()) {
    const spans = supplySpans(this.info.import);
    const srcOn = (k) => piecesBySupplier([{ start: k, end: addDays(k, 1) }], spans)[0].src;
    // the bills each credit is kept in (creditDay), from the oldest credit or statement held to today
    const oldest = this.credits.flatMap((a) => [...a.credits.map((c) => c.posted), ...a.statements.map(chargedDay)]).reduce((x, k) => (k < x ? k : x), start);
    const bills = billsOver(this.info, oldest, today);
    const each = this.credits.map((a) => {
      const got = creditsFor(a, start, end, today, (k) => srcOn(k) === a.src, bills);
      const hours = matchHappyHours(a.credits, a.events);
      for (const g of got.groups) g.credits = g.credits.map((c) => (hours.has(c.id) ? { ...c, event: hours.get(c.id) } : c));
      return { ...got, events: eventsFor(a.events, start, end, (k) => srcOn(k) === a.src) };
    });
    const named = (srcs) => [...new Set(srcs.map((src) => supplierOf(this.info.sources?.[src]?.supplier ?? this.info.supplier).name))].join(' and ') || null;
    const here = piecesBySupplier([{ start, end }], spans).map((p) => p.src);
    const now = today >= start && today < end ? this.credits.find((a) => a.src === srcOn(today)) : null;
    return {
      groups: each.flatMap((x) => x.groups),
      pence: each.reduce((t, x) => t + x.pence, 0),
      events: each.flatMap((x) => x.events),
      points: now?.points ?? null,
      // a credit is the whole account's: with gas on it too, this card's bill is only part of it
      gas: named(this.credits.filter((a, i) => each[i].pence && (a.src == null ? this.info.gas : supplySpans(this.info.gas).some((sp) => sp.src === a.src))).map((a) => a.src)),
      failed: named(this.creditsFailed.filter((src) => here.includes(src))),
      eventsMissing: this.credits.some((a, i) => a.events == null && each[i].groups.some((g) => g.credits.some((c) => c.reason === HAPPY_HOUR))),
    };
  }

  _rebuild() {
    // each half-hour with its real rate (prices.js); imp and exp stay as the supplier gave them
    const listed = (ag) => this.pricesOf(ag);
    this.impRated = rateImport(this.imp, this.info.import?.agreements, listed, (ms) => this.published.get(ms) ?? null);
    this.expPriced = this.info.export
      ? priceExport(this.exp, this.info.export.agreements, listed, (ms) => this.publishedExp.get(ms) ?? null) : [];
    this.impRateAt = clockRates(this.impRated, this.info.import?.agreements, listed, (ms) => this.published.get(ms) ?? null);
    this.impDays = byDay(this.impRated);
    this.expDays = this.info.export ? byDay(this.expPriced) : null;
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

  /** Who supplied a meter on a day, by name: the account of the agreement in force at local noon,
   *  else the meter's (supplying now), else the page's. "Octopus" for the demo and one sign-in of it. */
  supplierOn(dayKey, kind = 'import') {
    const m = this.info[kind];
    const a = agreementAt(m?.agreements, midnight(dayKey) + 12 * 3600000);
    const src = a?.src ?? m?.src;
    const id = (src != null ? this.info.sources?.[src]?.supplier : null) ?? this.info.supplier;
    return supplierOf(id).name;
  }

  /** Every supplier of a meter, by name ("Octopus and EDF" across a switch). */
  suppliersOf(kind = 'import') {
    const ids = supplySpans(this.info[kind]).map((sp) => (sp.src != null ? this.info.sources?.[sp.src]?.supplier : null) ?? this.info.supplier);
    return [...new Set(ids.map((id) => supplierOf(id).name))].join(' and ') || supplierOf(this.info.supplier).name;
  }

  /** Who supplied the electricity over [start, end) days: one name, or "Octopus and EDF" across a
   *  switch (a calendar month or year can span one; a bill period is cut at it). */
  supplierIn(start, end, kind = 'import') {
    const names = new Set();
    for (let k = start; k < end; k = addDays(k, 1)) names.add(this.supplierOn(k, kind));
    return [...names].join(' and ');
  }

  /** The import tariff in force on a day (its agreement at local noon), or null. */
  tariffOn(dayKey) {
    return agreementAt(this.info.import?.agreements, midnight(dayKey) + 12 * 3600000)?.tariff || null;
  }

  /** Published prices read for an agreement's tariff, [{ from, to, exc }], every list of it together. */
  pricesOf(ag) {
    const t = ag?.tariff;
    return priceKinds(t).flatMap((kind) => this.prices.get(`${ag?.src ?? ''}|${t?.tariffCode}|${kind}`)?.records || []);
  }

  /** What a day's standing charge can be, ex VAT, the likelier first: the price published for the tariff
   *  that day, and the one in its agreement, which on a variable tariff is today's whatever the day (the
   *  first real account's January came out at the half-hours' rounded shares, 1 Jan 2027). A fixed
   *  tariff's published price is a new customer's, so its agreement comes first. summarise takes the
   *  first that the day's half-hours add up to. */
  standingRates(dayKey) {
    const noon = midnight(dayKey) + 12 * 3600000, ag = agreementAt(this.info.import?.agreements, noon);
    const t = ag?.tariff;
    if (!t) return [];
    const own = [t.preVatStandingCharge];
    const listed = (this.prices.get(`${ag.src ?? ''}|${t.tariffCode}|${STANDING}`)?.records || [])
      .filter((r) => r.from <= noon && noon < r.to).map((r) => r.exc);
    return (/FIX/i.test(`${t.productCode || ''} ${t.tariffCode || ''}`) ? [...own, ...listed] : [...listed, ...own]).map(Number).filter((r) => r > 0);
  }

  /** The published prices of every tariff the account has had since `fromKey`, with its standing
   *  charges; but Agile's unit rates, which come with their month. A handful of public questions a visit, no key or token sent. A list the supplier
   *  does not publish (EDF's export) is simply not there: the agreement's own rate is the other source. */
  async loadPrices(fromKey) {
    const asks = new Map();
    for (const kind of ['import', 'export']) {
      for (const ag of this.info[kind]?.agreements || []) {
        const t = ag.tariff;
        if (!t?.productCode || !t.tariffCode || (ag.validTo && msOf(ag.validTo) <= midnight(fromKey))) continue;
        for (const list of [...(isAgile(t) ? [] : priceKinds(t)), ...(kind === 'import' ? [STANDING] : [])]) {
          const key = `${ag.src ?? ''}|${t.tariffCode}|${list}`;
          if (!(this.prices.get(key)?.from <= fromKey)) asks.set(key, { t, list, octo: this.via(kind, ag.src ?? undefined).octo });
        }
      }
    }
    await Promise.all([...asks].map(async ([key, { t, list, octo }]) => {
      try {
        this.prices.set(key, { from: fromKey, records: await octo.publishedRates(t.productCode, t.tariffCode, fromKey, null, list) });
      } catch { /* not published, or not reached: what is known stays */ }
    }));
    if (asks.size) this._rebuild();
  }

  /** The rates known for one day whether or not anything was used, as Map<slot, p exc VAT>, or null:
   *  import's from clockRates, Agile Outgoing's as published. A half-hour the supplier labelled off-peak
   *  or peak is left to its label, except on Agile. */
  publishedFor(dayKey, kind = 'import') {
    if (kind === 'export' && !this.publishedExp.size) return null;
    const labelled = (t) => kind === 'import' && !isAgile(this.tariffOn(dayKey)) && typeof this.impDays?.get(dayKey)?.get(slotOf(t))?.offPeak === 'boolean';
    const out = new Map();
    const end = midnight(addDays(dayKey, 1));
    for (let t = midnight(dayKey); t < end; t += HALF_HOUR) {
      const r = kind === 'export' ? this.publishedExp.get(t) : labelled(t) ? null : this.impRateAt?.(t);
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
      // and one cached before Agile Outgoing's prices were kept with it (18 Dec 2026)
      if (!Array.isArray(kept.expRates) && this._agileIn('export', month).length) {
        kept.expRates = await this._fetchAgile('export', month).catch(() => undefined);
        if (kept.expRates) await this.cache?.put(key, kept);
      }
      this._add(month, kept.imp || [], kept.exp || [], kept.rates || [], kept.gas || [], kept.expRates || []);
      return 'device';
    }
    const fresh = await this._fetchMonth(month);
    await this.cache?.put(key, { shape: CACHE_SHAPE, fetchedAt: Date.now(), ...fresh });
    this._add(month, fresh.imp, fresh.exp, fresh.rates, fresh.gas, fresh.expRates);
    return 'octopus';
  }

  /** Who to ask for a meter's half-hours: its own sign-in (joinAccounts' `src`), else the one client
   *  this was built with (one sign-in, the demo, the tests). */
  via(kind, src = this.info[kind]?.src) {
    const s = src != null ? this.info.sources?.[src] : null;
    return s?.client ? { octo: s.client, number: s.number } : { octo: this.octo, number: this.info.number };
  }

  /** A meter's half-hours for `windows`, each piece asked of the account supplying it (one account
   *  for a meter not switched), and, for import, its missing costs recovered from that same account,
   *  from its own supply start. */
  async _askMeter(kind, windows, ask, recover = null) {
    const meter = this.info[kind];
    const spans = supplySpans(meter);
    const pieces = piecesBySupplier(windows, spans);
    const bySrc = new Map();
    for (const p of pieces) bySrc.set(p.src, [...(bySrc.get(p.src) || []), p]);
    const parts = await Promise.all([...bySrc].map(async ([src, ps]) => {
      const via = this.via(kind, src);
      const got = (await Promise.all(ps.map((w) => ask(via, w)))).flat();
      if (recover) {
        const from = spans.length > 1 ? spans.find((sp) => sp.src === src)?.from ?? meter.from : meter.from;
        await recover(via, got, from);
      }
      return got;
    }));
    return parts.flat();
  }

  /** A month's gas half-hours, in the same 10-day windows as electricity, or [] without gas. */
  async _fetchGas(month) {
    const g = this.info.gas;
    if (!g) return [];
    const windows = dayWindows(month.start, month.end, WINDOW_DAYS);
    return this._askMeter('gas', windows, ({ octo, number }, w) => octo.gasMeasurements(number, g.mprn, w.start, w.end));
  }

  /** A meter's Agile agreements in a month, each with the days of the month it covers. */
  _agileIn(kind, month) {
    return (this.info[kind]?.agreements || []).filter((a) => isAgile(a.tariff) && a.tariff.productCode)
      .map((ag) => ({ ag,
        start: ag.validFrom && dateKey(ag.validFrom) > month.start ? dateKey(ag.validFrom) : month.start,
        end: ag.validTo && dateKey(ag.validTo) < month.end ? dateKey(ag.validTo) : month.end }))
      .filter((x) => x.start < x.end);
  }

  /** Those agreements' published half-hourly rates. A rate's open end (Infinity) is stored as null:
   *  IndexedDB keeps it, but plainly. */
  async _fetchAgile(kind, month) {
    const got = await Promise.all(this._agileIn(kind, month).map(({ ag, start, end }) => this.via(kind, ag.src ?? undefined).octo
      .publishedRates(ag.tariff.productCode, ag.tariff.tariffCode, start, end)));
    return got.flat().map((r) => ({ ...r, to: Number.isFinite(r.to) ? r.to : null }));
  }

  _add(month, imp, exp, rates, gas = [], expRates = []) {
    this.imp.push(...imp);
    if (this.info.export) this.exp.push(...exp);
    if (this.info.gas) this.gas.push(...gas);
    for (const [list, into] of [[rates, this.published], [expRates || [], this.publishedExp]]) {
      for (const r of list) {
        for (let s = r.from; s < Math.min(r.to ?? Infinity, midnight(month.end)); s += HALF_HOUR) into.set(s, r.exc);
      }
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
    for (const m of [this.published, this.publishedExp]) for (const t of [...m.keys()]) if (t >= lo && t < hi) m.delete(t);
    this.loaded = this.loaded.filter((s) => s !== month.start);
    this._add(month, fresh.imp, fresh.exp, fresh.rates, fresh.gas, fresh.expRates);
  }

  async _fetchMonth(month) {
    const imp = this.info.import;
    const windows = dayWindows(month.start, month.end, WINDOW_DAYS);
    // each meter is asked of the sign-in supplying it (via): import and export may be two
    // suppliers', and a month that holds a switch, two (docs/suppliers-design.md §5.5)
    const measure = (mpan, dir) => ({ octo, number }, w) => octo.measurements(number, mpan, w.start, w.end, dir);
    const importing = imp ? (async () => {
      const got = await this._askMeter('import', windows, measure(imp.mpan, 'CONSUMPTION'),
        ({ octo, number }, part, from) => recoverCosts(octo, number, imp.mpan, part, 'CONSUMPTION', dayKeyOf, Date.now(), from));
      return { got, rates: await this._fetchAgile('import', month) };
    })() : Promise.resolve(null);
    const exporting = this.info.export
      ? this._askMeter('export', windows, measure(this.info.export.mpan, 'GENERATION')) : Promise.resolve(null);
    // Agile Outgoing's prices only name and round the export: without them its amounts stand, and the
    // month is kept without a list, so the next visit asks again
    const [i, e, gas, expRates] = await Promise.all([importing, exporting, this._fetchGas(month), this._fetchAgile('export', month).catch(() => undefined)]);
    // nothing is added until the whole month is in, so a month is never half shown
    return { imp: i?.got || [], exp: e || [], gas, rates: i?.rates || [], expRates };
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

  /** The months of a period not loaded, newest first: [] when it is all here, when Octopus has nothing
   *  older (the floor), or when what is left is before the electricity supply began. The page loads 13
   *  months, so from February the year before starts a month short (Jan 2027). */
  unloadedIn({ start }, today = todayKey()) {
    if (this.floor) return [];
    const froms = [this.info.import, this.info.export].filter(Boolean).map((m) => m.from);
    const supply = froms.length && froms.every(Boolean) ? froms.sort()[0] : null;
    const first = this.shownMonths(today).at(-1)?.start ?? addDays(today, 1), out = [];
    for (let n = 1; ; n++) {
      const m = monthsToLoad(n, today).at(-1);
      if (m.end <= start || (supply && m.end <= supply)) return out;
      if (m.start < first) out.push(m);
    }
  }

  firstDay() {
    return this.shownMonths().at(-1)?.start || todayKey();
  }
}
