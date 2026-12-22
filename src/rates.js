// The day chart's rate line (design §5.5): what Octopus charged each half-hour, p/kWh with VAT.

import { vatRate } from './vat.js';

const MIN_KWH = 0.0005;   // below this, cost ÷ kWh is noise

/** A half-hour's rate, p/kWh ex VAT: the one prices.js found for it, else its amount ÷ its kWh; null
 *  where it has neither. */
export function rateOf(iv) {
  if (iv?.rate != null) return iv.rate;
  return iv && iv.costExc != null && iv.kwh > MIN_KWH ? Math.abs(iv.costExc) / iv.kwh : null;
}

/** Used, with no cost yet. */
export const awaiting = (iv) => Boolean(iv && iv.costExc == null && iv.kwh > MIN_KWH);

/** As rateOf, for import: a negative cost is a negative price (Agile), where export's sign says nothing. */
export function importRateOf(iv) {
  const r = rateOf(iv);
  return r != null && iv.rate == null && iv.costExc < 0 ? -r : r;
}

function median(xs) {
  const a = [...xs].sort((p, q) => p - q);
  return a.length ? a[Math.floor(a.length / 2)] : null;
}

/**
 * `day`: Map<slot, interval> for one local day. `slots`: that day's slots in order.
 * `published`: Map<slot, p/kWh exc VAT>, the rates known without a charge (prices.js clockRates), or null.
 * Returns Map<slot, p/kWh inc VAT | null>.
 *
 *  1. kWh and a cost: the rate it was charged at (prices.js), or costExc ÷ kWh where none is known.
 *  2. Otherwise the known rate for the slot, `published`.
 *  3. Otherwise the day's charged rate for the same Octopus band. A half-hour with no band (no
 *     import, so nothing carried a charge) takes:
 *       - on a tariff with a fixed off-peak window (`offWindow`, slot → bool: Intelligent's
 *         23:30–05:30), that day's off-peak rate inside the window and its peak rate outside.
 *         After a dispatch ends, a half-hour that drew nothing is back at peak, not the
 *         off-peak rate carried on (the IOG-SMB House line's rule, sideRateLine).
 *       - otherwise the day's rate only when the day charged a single rate (a flat tariff).
 *  4. Otherwise null: a gap in the line (solid() carries the rate before it on).
 */
export function rateLine(dayKey, day, slots, published = null, vat = vatRate, offWindow = null) {
  const v = 1 + vat(dayKey);
  const out = new Map();
  const byBand = { true: [], false: [], all: [] };
  for (const slot of slots) {
    const iv = day?.get(slot);
    if (iv && iv.costExc != null && iv.kwh > MIN_KWH) {
      const r = importRateOf(iv);
      out.set(slot, r * v);
      byBand.all.push(r);
      if (iv.offPeak === true || iv.offPeak === false) byBand[iv.offPeak].push(r);
    }
  }
  const distinct = new Set(byBand.all.map((r) => r.toFixed(2)));
  for (const slot of slots) {
    if (out.has(slot)) continue;
    const pub = published?.get(slot);
    if (pub != null) { out.set(slot, pub * v); continue; }
    const iv = day?.get(slot);
    let r = null;
    if (iv && (iv.offPeak === true || iv.offPeak === false)) r = median(byBand[iv.offPeak]);
    else if (offWindow) r = median(byBand[offWindow(slot) ? true : false]) ?? (distinct.size === 1 ? byBand.all[0] : null);
    else if (distinct.size === 1) r = byBand.all[0];
    out.set(slot, r == null ? null : r * v);
  }
  return out;
}

/**
 * The day chart's two axes, from the bars' lowest and highest kWh (`kLow` ≤ 0, export) and the rates drawn:
 * { kMin, kMax, rMin, rMax, rLow, rStep }, `rLow` the lowest rate worth a label, `rStep` p between labels:
 * few enough that none is skipped, so 0 always has one.
 *   - No negative rate: the rate axis has its own zero, at the bottom, so export does not squeeze it.
 *   - A negative rate (Agile): one zero for both, with room below it for the export and the rate alike, as a
 *     rate below zero must not sit level with a bar above it.
 */
export function dayAxes(kLow, kHigh, rates) {
  const up = (v, step) => Math.max(step, Math.ceil((v - 1e-9) / step) * step);
  const known = rates.filter((r) => r != null);
  const low = Math.min(0, ...known);
  const stepOf = (span) => [5, 10, 20, 50, 100].find((s) => span / s <= 7) ?? 200;
  const kMax = up(kHigh * 1.05, 0.5), rMax = up(Math.max(1, ...known) * 1.05, 5);
  let kMin = kLow < 0 ? -up(-kLow * 1.05, 0.5) : 0;
  if (!(low < -1e-6)) return { kMin, kMax, rMin: 0, rMax, rLow: 0, rStep: stepOf(rMax) };
  const rLow = -up(-low * 1.05, 5);
  kMin = Math.min(kMin, -up((-rLow / rMax) * kMax, 0.5));
  const rMin = rMax * (kMin / kMax);
  return { kMin, kMax, rMin, rMax, rLow, rStep: stepOf(rMax - rMin) };
}

/** The half-hours of a day Octopus has the kWh for but not the cost yet: costs still arriving. */
export function awaitingCost(day, slots) {
  const out = new Set();
  for (const s of slots) {
    const iv = day?.get(s);
    if (awaiting(iv)) out.add(s);
  }
  return out;
}

/** Fill a rate map's gaps so the line is continuous: each gap takes the rate before it, and a
 *  leading gap the first rate after it. A day with no rate at all stays empty. */
export function solid(rates, slots) {
  const out = new Map();
  let last = null;
  for (const s of slots) {
    const r = rates.get(s);
    if (r != null) last = r;
    out.set(s, last);
  }
  const first = slots.map((s) => out.get(s)).find((r) => r != null) ?? null;
  for (const s of slots) if (out.get(s) == null) out.set(s, first);
  return out;
}

// Intelligent Octopus's fixed off-peak window, 23:30–05:30 local: slots 47 and 0–10.
export const inIogWindow = (slot) => slot >= 47 || slot <= 10;

// EDF GoElectric's off-peak window, 23:00–05:00 local: slots 46–47 and 0–9. GoElectric is EDF's
// Intelligent (EMT's tester, Dec 2026: pre-SMB, no cap; EMT's `_is_intelligent_code` takes GOELEC).
export const inGoElectricWindow = (slot) => slot >= 46 || slot <= 9;

/** A tariff's fixed off-peak window as slot → bool, or null when it has none EMT-Lite knows.
 *  Intelligent Octopus (product codes with INTELLI, IOG and IOG-SMB alike): 23:30–05:30.
 *  EDF GoElectric (GOELEC, as in E-1R-EDF_EV_FIX_GOELEC_18M_HH-N): 23:00–05:00. */
export function offWindowOf(tariff) {
  const code = `${tariff?.productCode || ''} ${tariff?.tariffCode || ''}`;
  if (/INTELLI/i.test(String(tariff?.productCode || ''))) return inIogWindow;
  if (/GOELEC/i.test(code)) return inGoElectricWindow;
  return null;
}

/**
 * The rate one side of Octopus's IOG-SMB split was charged (design §5.5), p/kWh with VAT:
 * that side's bucket cost ÷ its kWh. Where the side drew nothing, the half-hour's band decides:
 * off-peak if any bucket in it carries off-peak (a dispatch), else off-peak inside IOG's
 * 23:30–05:30 window, else peak. The rate is then the side's own rate for that band that day, or
 * the other side's. Not carried on from the half-hour before: after a dispatch ends, a house that
 * draws nothing is back at peak.
 */
export function sideRateLine(dayKey, day, slots, side, vat = vatRate) {
  const v = 1 + vat(dayKey);
  const other = side === 'ev' ? 'home' : 'ev';
  const raw = new Map();
  const byBand = { ev: { off: [], peak: [], other: [] }, home: { off: [], peak: [], other: [] } };
  const offInSlot = new Set();
  for (const s of slots) {
    const sp = day?.get(s)?.split;
    if (!sp) continue;
    for (const sd of ['ev', 'home']) {
      let k = 0, c = 0;
      for (const band of ['off', 'peak', 'other']) {
        const e = sp[`${sd}:${band}`];
        if (e && e.kwh > MIN_KWH) {
          const r = e.rate ?? e.cost / e.kwh;
          byBand[sd][band].push(r);
          k += e.kwh; c += r * e.kwh;
          if (band === 'off') offInSlot.add(s);
        }
      }
      if (sd === side && k > MIN_KWH) raw.set(s, c / k);
    }
  }
  const out = new Map();
  for (const s of slots) {
    let r = raw.get(s) ?? null;
    if (r == null) {
      const b = offInSlot.has(s) || inIogWindow(s) ? 'off' : 'peak';
      r = median(byBand[side][b]) ?? median(byBand[other][b]);
    }
    out.set(s, r == null ? null : r * v);
  }
  return solid(out, slots);
}

/** The export rate each half-hour, p/kWh (export payments carry no VAT): the rate it was priced at
 *  (prices.js), and for a half-hour that exported nothing Agile Outgoing's `published` one. With no rate
 *  known, payment ÷ kWh, where a day paid at one rate (each payment within 0.5p of it) is that rate. A
 *  half-hour still without one takes the one before it. */
export function exportRateLine(day, slots, published = null) {
  const raw = new Map();
  let known = false;
  for (const s of slots) {
    const iv = day?.get(s);
    const r = iv?.rate ?? published?.get(s) ?? rateOf(iv);
    if (r != null) raw.set(s, r);
    if (iv?.rate != null) known = true;
  }
  if (known) return solid(raw, slots);
  const paid = slots.map((s) => day?.get(s)).filter((iv) => iv && iv.costExc != null && iv.kwh > MIN_KWH);
  const kwh = paid.reduce((t, iv) => t + iv.kwh, 0);
  if (kwh > MIN_KWH) {
    const r = paid.reduce((t, iv) => t + Math.abs(iv.costExc), 0) / kwh;
    if (paid.every((iv) => Math.abs(Math.abs(iv.costExc) - r * iv.kwh) <= 0.5)) return new Map(slots.map((s) => [s, r]));
  }
  return solid(raw, slots);
}

/** Each half-hour's rates for the day's table, as { imp, exp }: Map<slot, p/kWh as shown | null>. What it
 *  was charged at; where nothing was used, or the cost is still to come, the tariff's rate for that time (a
 *  dispatch can still make it off-peak once costed). Null only where the rate is not known: unlike the
 *  chart's line, a gap is not filled from the half-hour before. */
export function tableRates(dayKey, day, eday, slots, { known = null, knownExp = null, offWindow = null, vat = vatRate } = {}) {
  const v = 1 + vat(dayKey);
  const split = slots.some((s) => day?.get(s)?.split);
  const line = split ? sideRateLine(dayKey, day, slots, 'home', vat) : rateLine(dayKey, day, slots, known, vat, offWindow);
  const imp = new Map(), exp = new Map();
  for (const s of slots) {
    const iv = day?.get(s);
    const charged = iv && iv.costExc != null && iv.kwh > MIN_KWH ? importRateOf(iv) : null;
    imp.set(s, charged != null ? charged * v : line.get(s) ?? null);
    exp.set(s, awaiting(eday?.get(s)) ? null : rateOf(eday?.get(s)) ?? knownExp?.get(s) ?? null);
  }
  const one = new Set([...exp.values()].filter((r) => r != null).map((r) => r.toFixed(4)));
  if (one.size === 1) for (const s of slots) if (exp.get(s) == null && !awaiting(eday?.get(s))) exp.set(s, Number([...one][0]));
  return { imp, exp };
}
