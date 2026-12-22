// What a half-hour's rate really is (design §5.5): the price published for its tariff, or the one in its
// agreement, rather than Octopus's amount ÷ kWh, which is noise on a small half-hour (export amounts
// come in hundredths of a penny). Neither source is enough alone:
//   - a VARIABLE tariff's agreement gives today's price only. Outgoing Octopus fell from 15p to 12p on
//     1 March 2026, so the agreement's 12p is wrong for February; the published prices are dated.
//   - a FIXED tariff's published prices are what new customers get; its agreement has the one agreed.
// So both are candidates, and Octopus's own amounts say which one it charged.
//
// Export is PRICED at the rate (its amounts are rounded). Import keeps Octopus's amounts, which are the
// bill, and only its rate is named. Pence, ex VAT. Pure: no page, no network.

import { dayKeyOf, midnight, addDays, slotOf } from './time.js';
import { offWindowOf, inIogWindow } from './rates.js';

export const isAgile = (tariff) => /AGILE/i.test(`${tariff?.productCode || ''} ${tariff?.tariffCode || ''}`);

const num = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
const msOf = (iso, open) => (iso ? Date.parse(iso) : open);
const inForce = (a, ms) => { const f = msOf(a.validFrom, -Infinity), t = msOf(a.validTo, Infinity); return t > f && f <= ms && ms < t; };

/** The published price lists a tariff has, by the kind of tariff Kraken says it is. */
export function priceKinds(tariff) {
  switch (tariff?.__typename) {
    case 'DayNightTariff': case 'ThreeRateTariff': return ['day-unit-rates', 'night-unit-rates'];
    case 'FourRateEvTariff': return ['day-unit-rates', 'night-unit-rates', 'ev-device-peak-unit-rates', 'ev-device-off-peak-unit-rates'];
    default: return ['standard-unit-rates'];
  }
}

/** The rates an agreement itself gives, ex VAT. Export pays no VAT, so its `unitRate` is the rate. */
export function agreementRates(tariff, isExport = false) {
  if (!tariff || isAgile(tariff)) return [];
  const t = tariff;
  const own = isExport ? [t.unitRate]
    : [t.preVatUnitRate, t.preVatDayRate, t.preVatNightRate, t.preVatOffPeakRate, t.preVatEvDevicePeakRate, t.preVatEvDeviceOffPeakRate];
  const listed = Array.isArray(t.unitRates) ? t.unitRates.map((r) => (isExport ? r.value : r.preVatValue)) : [];
  return [...new Set([...own, ...listed].map(num).filter((r) => r != null))];
}

/** Half-hours by local day and agreement, in order: [{ ag, day, ivs }]. */
function groups(ivs, agreements) {
  const out = new Map();
  for (const iv of ivs) {
    const i = (agreements || []).findIndex((a) => inForce(a, iv.start));
    const day = dayKeyOf(iv.start), k = `${i}|${day}`;
    if (!out.has(k)) out.set(k, { ag: i < 0 ? null : agreements[i], day, ivs: [] });
    out.get(k).ivs.push(iv);
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// A day's payments must come within this of a candidate for it to be the rate: Outgoing's 15p and 12p
// are 20% apart, and the furthest a real fixed 12p was seen to stray was 10% (#85).
const FITS = 0.15;
const ENOUGH = 0.5;       // pence paid in a day, below which rounding says nothing about the rate

/**
 * Export half-hours priced at their rate: { …, costExc: kWh × rate, rate }. `records(ag)`: the published
 * prices of an agreement's tariff, [{ from, to, exc }]; `agileAt(ms)`: Agile Outgoing's. For each day the
 * candidate nearest to what Octopus paid; on a day too small to tell, the choice of the last day that
 * could; where none comes near, Octopus's amounts stay as they are.
 */
export function priceExport(ivs, agreements, records = () => [], agileAt = () => null) {
  const priced = new Map();
  const all = groups(ivs, agreements).map((g) => {
    if (!g.ag) return { ...g, options: [] };
    const list = isAgile(g.ag.tariff) ? null : records(g.ag);
    const published = (ms) => (list ? list.find((r) => r.from <= ms && ms < r.to)?.exc ?? null : agileAt(ms));
    const own = agreementRates(g.ag.tariff, true);
    const options = [{ name: 'published', at: published }];
    if (own.length === 1) options.push({ name: 'agreed', at: () => own[0] });
    const used = g.ivs.filter((iv) => iv.kwh > 0);
    return { ...g, options: options.filter((o) => used.every((iv) => o.at(iv.start) != null) && g.ivs.some((iv) => o.at(iv.start) != null)) };
  });
  const pick = (g) => {
    const paid = g.ivs.filter((iv) => iv.costExc != null);
    const pay = paid.reduce((t, iv) => t + Math.abs(iv.costExc), 0);
    if (pay < ENOUGH || !g.options.length) return undefined;                 // cannot tell
    const off = (o) => Math.abs(paid.reduce((t, iv) => t + iv.kwh * o.at(iv.start), 0) - pay) / pay;
    const best = [...g.options].sort((a, b) => off(a) - off(b));
    if (off(best[0]) > FITS) return null;                                    // neither: keep Octopus's
    return { option: best[0], told: best.length > 1 && Math.abs(off(best[0]) - off(best[1])) > 0.02 ? best[0].name : null };
  };
  const last = new Map(), waiting = new Map();
  const settle = (g, o) => { for (const iv of g.ivs) { const r = o?.at(iv.start); if (r != null) priced.set(iv, r); } };
  const named = (g, name) => g.options.find((o) => o.name === name) || g.options[0];
  for (const g of all) {
    const p = pick(g);
    if (p === undefined) {
      if (last.has(g.ag)) settle(g, named(g, last.get(g.ag))); else waiting.set(g.ag, [...(waiting.get(g.ag) || []), g]);
      continue;
    }
    if (!p) continue;
    settle(g, p.option);
    if (p.told) {
      last.set(g.ag, p.told);
      for (const w of waiting.get(g.ag) || []) settle(w, named(w, p.told));
      waiting.delete(g.ag);
    }
  }
  for (const ws of waiting.values()) for (const w of ws) settle(w, w.options[0]);
  return ivs.map((iv) => (priced.has(iv) ? { ...iv, costExc: iv.kwh * priced.get(iv), rate: priced.get(iv) } : iv));
}

/** Of `rates`, those a charge of `cost` for `kwh` can be: within its rounding, or half a percent. */
const fitting = (rates, kwh, cost) => rates.filter((r) => Math.abs(cost - r * kwh) <= Math.max(0.011, 0.005 * Math.abs(cost)));

/**
 * Import half-hours with the `rate` each was charged at, and each House / EV bucket's; every amount as
 * Octopus gave it. The candidates are all the day's rates, not the one the clock gives, as a dispatch is
 * charged off-peak in the afternoon. Two that both fit a tiny half-hour are told apart by what the
 * day's larger ones in the same Octopus band were charged. None fits: no `rate`, and the page shows
 * cost ÷ kWh, never a price that was not charged.
 */
export function rateImport(ivs, agreements, records = () => [], agileAt = () => null) {
  const done = new Map();
  for (const g of groups(ivs, agreements)) {
    if (!g.ag) continue;
    const lo = midnight(g.day), hi = midnight(addDays(g.day, 1));
    const agile = isAgile(g.ag.tariff);
    const daily = agile ? [] : [...new Set([...records(g.ag).filter((r) => r.from < hi && r.to > lo).map((r) => r.exc), ...agreementRates(g.ag.tariff)])];
    const ratesAt = (ms) => (agile ? [agileAt(ms)].filter((r) => r != null) : daily);
    const seen = new Map();                       // band → Map(rate → kWh charged at it, beyond doubt)
    const open = [];
    const name = (ms, band, kwh, cost, set) => {
      if (cost == null || !(kwh > 0.0005)) return;
      const fit = fitting(ratesAt(ms), kwh, cost);
      if (fit.length === 1) {
        set(fit[0]);
        if (!seen.has(band)) seen.set(band, new Map());
        seen.get(band).set(fit[0], (seen.get(band).get(fit[0]) || 0) + kwh);
      } else if (fit.length) open.push({ band, kwh, cost, fit, set });
    };
    for (const iv of g.ivs) {
      const c = { ...iv, split: iv.split ? structuredClone(iv.split) : iv.split };
      done.set(iv, c);
      name(iv.start, iv.offPeak === true ? 'off' : iv.offPeak === false ? 'peak' : 'other', iv.kwh, iv.costExc, (r) => { c.rate = r; });
      for (const [key, e] of Object.entries(c.split || {})) name(iv.start, key.split(':')[1], e.kwh, e.cost, (r) => { e.rate = r; });
    }
    for (const o of open) {
      const usual = seen.get(o.band);
      const near = (r) => Math.abs(o.cost - r * o.kwh);
      o.set([...o.fit].sort((a, b) => (usual?.get(b) || 0) - (usual?.get(a) || 0) || near(a) - near(b))[0]);
    }
  }
  return ivs.map((iv) => done.get(iv) || iv);
}

/** The fixed off-peak hours of a tariff that also gives off-peak dispatches at any hour, or null. IOG-SMB is
 *  the four-rate kind, its code without INTELLI (offWindowOf's test, which also estimates bills). */
const dispatchWindow = (tariff) => offWindowOf(tariff)
  ?? (tariff?.__typename === 'FourRateEvTariff' || /(^|-)IOG-/i.test(tariff?.productCode || '') ? inIogWindow : null);

const HALF = 1800000, DAY = 86400000;
const same = (a, b) => Math.abs(a - b) < 1e-4;
const middle = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const distinct = (xs) => [...new Set(xs)].sort((a, b) => a - b);

/**
 * The import rate at any time, whether or not anything was used: (ms) → p/kWh ex VAT, or null where it is
 * not known. `rated` is rateImport's half-hours. In order:
 *   1. Agile: the published price.
 *   2. A tariff whose prices are published with their hours (Go, Cosy, Flux): the one in force. On a fixed
 *      tariff those are new customers' prices, so the account's own charges say whether to take the
 *      agreement's instead: the same place in order, cheapest to dearest.
 *   3. Intelligent and GoElectric: their fixed off-peak hours, at that band's price on the nearest day. Never
 *      learned as 4 is: a car often charged at 21:30 would make 21:30 look like off-peak hours.
 *   4. Day and night prices published without their hours (Economy 7, whose hours differ by region and
 *      meter, and mostly stay on GMT all year): the hours are read from the agreement's own half-hours,
 *      by GMT or by local time, whichever they keep to; the price is that band's on the nearest day.
 */
export function clockRates(rated, agreements, records = () => [], agileAt = () => null) {
  const byAg = new Map();
  for (const g of groups(rated, agreements)) {
    if (!g.ag) continue;
    if (!byAg.has(g.ag)) byAg.set(g.ag, []);
    byAg.get(g.ag).push(g);
  }
  const nearest = (list, ms) => list.reduce((b, x) => (!b || Math.abs(x.at - ms) < Math.abs(b.at - ms) ? x : b), null);
  const charged = (iv) => (iv.costExc != null && iv.kwh > 0.0005 ? iv.rate ?? (iv.kwh > 0.05 ? Math.abs(iv.costExc) / iv.kwh : null) : null);
  const dayRates = (list, lo, hi) => distinct(list.filter((r) => r.from < hi && r.to > lo).map((r) => r.exc));

  const about = new Map();
  const learn = (ag) => {
    if (about.has(ag)) return about.get(ag);
    const list = records(ag), own = distinct(agreementRates(ag.tariff));
    const told = [], bands = { true: [], false: [] };
    const clocks = { gmt: new Map(), local: new Map() };
    for (const g of byAg.get(ag) || []) {
      const at = midnight(g.day), pub = dayRates(list, at, midnight(addDays(g.day, 1)));
      const paid = { true: [], false: [] };
      let p = 0, a = 0;
      for (const iv of g.ivs) {
        const r = charged(iv);
        if (r == null) continue;
        const inPub = pub.some((x) => same(x, r)), inOwn = own.some((x) => same(x, r));
        if (inPub && !inOwn) p++; else if (inOwn && !inPub) a++;
        if (iv.offPeak !== true && iv.offPeak !== false) continue;
        paid[iv.offPeak].push(r);
        for (const [name, slot] of [['gmt', (iv.start % DAY) / HALF], ['local', slotOf(iv.start)]]) {
          const n = clocks[name].get(slot) || { true: 0, false: 0 };
          n[iv.offPeak]++;
          clocks[name].set(slot, n);
        }
      }
      if (p !== a) told.push({ at, agreed: a > p });
      for (const b of [true, false]) if (paid[b].length) bands[b].push({ at, rate: middle(paid[b]) });
    }
    const against = (m) => [...m.values()].reduce((t, n) => t + Math.min(n.true, n.false), 0);
    const clock = against(clocks.gmt) < against(clocks.local) ? 'gmt' : 'local';
    const out = { list, own, told, bands, clock, seen: clocks[clock] };
    about.set(ag, out);
    return out;
  };

  /** Off-peak at this slot of the learned clock? It takes nine half-hours in ten to say so: a slot that is
   *  sometimes one and sometimes the other, or never seen, takes its neighbours' band if they agree. */
  const bandAt = (seen, slot) => {
    const of = (s) => { const n = seen.get(s); return !n || Math.max(n.true, n.false) < 0.9 * (n.true + n.false) ? null : n.true > n.false; };
    const look = (step) => { for (let i = 1; i < 48; i++) { const b = of((slot + step * i + 48 * 48) % 48); if (b != null) return b; } return null; };
    const here = of(slot);
    if (here != null) return here;
    const before = look(-1);
    return before === look(1) ? before : null;
  };

  return (ms) => {
    const ag = (agreements || []).find((a) => inForce(a, ms));
    if (!ag) return null;
    if (isAgile(ag.tariff)) return agileAt(ms);
    const { list, own, told, bands, clock, seen } = learn(ag);
    const now = distinct(list.filter((r) => r.from <= ms && ms < r.to).map((r) => r.exc));
    if (now.length === 1 && priceKinds(ag.tariff).length === 1) {            // a day price alone is not the night's
      const agreed = nearest(told, ms)?.agreed;
      if (!agreed) return now[0];
      const day = dayKeyOf(ms), pub = dayRates(list, midnight(day), midnight(addDays(day, 1)));
      if (pub.length === own.length) return own[pub.indexOf(now[0])];
    }
    if (ag.tariff?.__typename === 'ThreeRateTariff') return null;             // two bands cannot tell three
    const win = dispatchWindow(ag.tariff);
    if (!win && (!bands.true.length || !bands.false.length)) return null;    // one band seen says nothing of the hours
    const off = win ? win(slotOf(ms)) : bandAt(seen, clock === 'gmt' ? (ms % DAY) / HALF : slotOf(ms));
    return off == null ? null : nearest(bands[off], ms)?.rate ?? null;
  };
}
