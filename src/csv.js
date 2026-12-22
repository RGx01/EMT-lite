// "Export data (CSV)" (design §5.7): everything the page holds, as one table. Built in the browser from
// what is loaded; nothing is asked for and nothing is sent. Pure.
//
// One header, and a `record` column saying what each row is, so a spreadsheet can filter: a row per
// half-hour (electricity in and out, and gas, by instant, so the clocks-back hour is two), then the
// agreements, credits, statements, Octoplus events and Octopoints. Account and meter numbers are left
// out: a file gets passed around.

import { dayKeyOf, isoLocal, HALF_HOUR } from './time.js';
import { rateOf, importRateOf, awaiting } from './rates.js';
import { supplierOf } from './suppliers.js';

export const COLUMNS = ['record', 'date', 'start_local', 'end_local', 'start_utc',
  'import_supplier', 'import_tariff', 'import_kwh', 'import_band', 'import_rate_p_per_kwh_exc_vat', 'vat_percent', 'import_rate_p_per_kwh_inc_vat',
  'import_cost_gbp_exc_vat', 'import_cost_gbp_inc_vat', 'standing_charge_gbp_exc_vat', 'house_kwh', 'house_cost_gbp_exc_vat', 'ev_kwh', 'ev_cost_gbp_exc_vat',
  'export_supplier', 'export_tariff', 'export_kwh', 'export_rate_p_per_kwh', 'export_credit_gbp', 'export_credit_gbp_as_supplied',
  'gas_reading', 'gas_unit', 'meter', 'description', 'amount_gbp', 'points', 'counted', 'statement_issued'];

/** One CSV cell. Text that a spreadsheet would run as a formula is made plain: a credit's title is
 *  the supplier's text, not ours. */
export function cell(v) {
  if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return '';
  if (typeof v === 'number') return String(+v.toFixed(6));
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const utc = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
// 'YYYY-MM-DD HH:MM', which a spreadsheet reads as a time; start_utc tells the clocks-back pair apart
const local = (ms) => isoLocal(ms).slice(0, 16).replace('T', ' ');
const gbp = (pence) => (pence == null ? null : pence / 100);

/** The rows, each an object of COLUMNS. `data` is the page's AccountData; `vat` (dayKey) → rate. */
export function rowsOf(data, vat) {
  const at = new Map();
  const put = (kind, ivs) => { for (const iv of ivs || []) { if (!at.has(iv.start)) at.set(iv.start, {}); at.get(iv.start)[kind] = iv; } };
  put('imp', data.impRated); put('exp', data.expPriced); put('raw', data.info.export ? data.exp : []); put('gas', data.info.gas ? data.gas : []);
  const agreement = (kind, ms) => (data.info[kind]?.agreements || []).find((a) => {
    const f = a.validFrom ? Date.parse(a.validFrom) : -Infinity, t = a.validTo ? Date.parse(a.validTo) : Infinity;
    return t > f && f <= ms && ms < t;
  });
  const supplier = (src) => supplierOf((src != null ? data.info.sources?.[src]?.supplier : null) ?? data.info.supplier).name;
  const side = (iv, sd, what) => {
    const es = Object.entries(iv?.split || {}).filter(([k]) => k.startsWith(`${sd}:`));
    return es.length ? es.reduce((t, [, e]) => t + e[what], 0) : null;
  };
  // the one export rate of each day that had just one, for a half-hour of it with none (as in the day's table)
  const paidAt = new Map();
  for (const iv of data.info.export ? data.expPriced : []) {
    const r = rateOf(iv), day = dayKeyOf(iv.start);
    if (r != null) paidAt.set(day, paidAt.has(day) && Math.abs(paidAt.get(day) - r) > 1e-4 ? NaN : r);
  }
  const usual = (day) => (Number.isFinite(paidAt.get(day)) ? paidAt.get(day) : null);
  const rows = [];
  for (const ms of [...at.keys()].sort((a, b) => a - b)) {
    const { imp, exp, raw, gas } = at.get(ms), day = dayKeyOf(ms), v = vat(day);
    const row = { record: 'half-hour', date: day, start_local: local(ms), end_local: local(ms + HALF_HOUR), start_utc: utc(ms) };
    if (imp) {
      const ag = agreement('import', ms), r = importRateOf(imp) ?? data.published.get(ms) ?? data.impRateAt?.(ms) ?? null;
      Object.assign(row, { import_supplier: supplier(ag?.src ?? data.info.import?.src), import_tariff: ag?.tariff?.tariffCode, import_kwh: imp.kwh,
        import_band: imp.offPeak === true ? 'off-peak' : imp.offPeak === false ? 'peak' : null,
        import_rate_p_per_kwh_exc_vat: r, vat_percent: v * 100, import_rate_p_per_kwh_inc_vat: r == null ? null : r * (1 + v),
        import_cost_gbp_exc_vat: gbp(imp.costExc), import_cost_gbp_inc_vat: imp.costExc == null ? null : gbp(imp.costExc * (1 + v)),
        standing_charge_gbp_exc_vat: gbp(imp.standingExc), house_kwh: side(imp, 'home', 'kwh'), house_cost_gbp_exc_vat: gbp(side(imp, 'home', 'cost')),
        ev_kwh: side(imp, 'ev', 'kwh'), ev_cost_gbp_exc_vat: gbp(side(imp, 'ev', 'cost')) });
    }
    if (exp) {
      const ag = agreement('export', ms), pos = (x) => (x == null ? null : Math.abs(x));
      Object.assign(row, { export_supplier: supplier(ag?.src ?? data.info.export?.src), export_tariff: ag?.tariff?.tariffCode, export_kwh: exp.kwh,
        export_rate_p_per_kwh: rateOf(exp) ?? data.publishedExp.get(ms) ?? (awaiting(exp) ? null : usual(day)), export_credit_gbp: gbp(pos(exp.costExc)), export_credit_gbp_as_supplied: gbp(pos(raw?.costExc)) });
    }
    // a reading that is missing still has its rate
    const impAg = imp ? null : agreement('import', ms);
    if (impAg) {
      const r = data.impRateAt?.(ms) ?? null;
      Object.assign(row, { import_supplier: supplier(impAg.src ?? data.info.import?.src), import_tariff: impAg.tariff?.tariffCode,
        import_rate_p_per_kwh_exc_vat: r, vat_percent: v * 100, import_rate_p_per_kwh_inc_vat: r == null ? null : r * (1 + v) });
    }
    const expAg = exp ? null : agreement('export', ms);
    if (expAg) {
      Object.assign(row, { export_supplier: supplier(expAg.src ?? data.info.export?.src), export_tariff: expAg.tariff?.tariffCode,
        export_rate_p_per_kwh: data.publishedExp.get(ms) ?? usual(day) });
    }
    if (gas) Object.assign(row, { gas_reading: gas.kwh, gas_unit: gas.unit });
    rows.push(row);
  }
  for (const meter of ['import', 'export', 'gas']) {
    for (const a of data.info[meter]?.agreements || []) {
      const f = a.validFrom ? Date.parse(a.validFrom) : null, t = a.validTo ? Date.parse(a.validTo) : null;
      rows.push({ record: 'agreement', date: f == null ? null : dayKeyOf(f), start_local: f == null ? null : local(f), end_local: t == null ? null : local(t), start_utc: f == null ? null : utc(f),
        meter, description: [supplier(a.src ?? data.info[meter].src), a.tariff?.displayName, a.tariff?.tariffCode].filter(Boolean).join(' · '),
        ...(meter === 'import' ? { standing_charge_gbp_exc_vat: gbp(a.tariff?.preVatStandingCharge != null ? Number(a.tariff.preVatStandingCharge) : null) } : {}) });
    }
  }
  for (const acc of data.credits || []) {
    const issued = new Map((acc.statements || []).map((s) => [s.id, s.issued]));
    for (const c of acc.credits || []) {
      rows.push({ record: 'credit', date: c.posted, description: c.title, amount_gbp: gbp(c.pence), counted: c.pence > 0 && !c.reversed && c.reason !== 'REVERSED_ACCOUNT_CHARGE' ? 'yes' : 'no', statement_issued: issued.get(c.statement) });
    }
    for (const s of acc.statements || []) rows.push({ record: 'statement', date: s.issued, start_local: s.from, end_local: s.to, statement_issued: s.issued });
    for (const e of acc.events || []) {
      rows.push({ record: 'event', date: dayKeyOf(e.start), start_local: local(e.start), end_local: e.end ? local(e.end) : null, start_utc: utc(e.start),
        description: { TURN_DOWN: 'Saving Session', TURN_UP: 'Power Up', WEEKEND_HAPPY_HOUR: 'Weekend Happy Hour' }[e.type] || e.type,
        import_kwh: e.kwh, amount_gbp: gbp(e.pence), points: e.points });
    }
    if (acc.points) rows.push({ record: 'octopoints', description: 'Octopoints held now', points: acc.points.points, amount_gbp: gbp(acc.points.pence) });
  }
  return rows;
}

/** The file's text: UTF-8 with a byte-order mark, so Excel reads names and dashes right. */
export function csvOf(data, vat) {
  return `\ufeff${[COLUMNS.join(','), ...rowsOf(data, vat).map((r) => COLUMNS.map((c) => cell(r[c])).join(','))].join('\r\n')}\r\n`;
}

/** 'emt-lite-2025-12-01-to-2026-12-22.csv': the days the half-hours span. */
export function csvName(data) {
  const starts = [data.imp, data.exp, data.gas].flatMap((l) => (l || []).map((iv) => iv.start));
  if (!starts.length) return 'emt-lite.csv';
  const lo = starts.reduce((a, b) => Math.min(a, b)), hi = starts.reduce((a, b) => Math.max(a, b));
  return `emt-lite-${dayKeyOf(lo)}-to-${dayKeyOf(hi)}.csv`;
}
