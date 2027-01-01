// The Bills view (design §1): a period picker (Bill / Month / Quarter / Year), the bill card with
// vs previous and vs last year, and a chart per day: kWh as bars, the charged rate as a stepped line.

import {
  Chart, BarController, BarElement, LineController, LineElement, PointElement,
  LinearScale, CategoryScale, Tooltip, Legend,
} from 'chart.js';
import { calendarPeriods, previousOf, lastYearOf, periodLabel } from './periods.js';
import { summarise, pounds, penny } from './bill.js';
import { vatFor } from './vat.js';
import { rateLine, tableRates, solid, sideRateLine, exportRateLine, offWindowOf, awaitingCost, dayAxes } from './rates.js';
import { daysBetween, slotsOfDay, todayKey, parseKey, addDays } from './time.js';
import { PROVISIONAL_DAYS, agileOn, billsOver } from './data.js';
import { isDark } from './theme.js';
import { shortDay, eventTime } from './credits.js';

export { PROVISIONAL_DAYS };

Chart.register(BarController, BarElement, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend);

// Okabe–Ito: distinguishable with red-green colour blindness. Off-peak is the lighter of each pair.
const PALETTE = {
  houseOff: '#56B4E9', housePeak: '#0072B2',   // sky blue, blue
  evOff: '#E69F00', evPeak: '#D55E00',         // orange, vermillion
  export: '#009E73', exportRate: '#7FD8BE',    // bluish green; its rate line a lighter tint of it
  other: '#F0E442', unsplit: '#999999',        // yellow, grey
  evRate: '#CC79A7',                           // reddish purple; the House / overall rate is the text colour
};

// Legend and tooltip keys (EMT's keyMark): a rate a short line, a bar a block.
const KEY_W = 22, KEY_H = 12;
const keyMarks = new Map();
function keyMark(ds) {
  const rate = !!ds._rate, color = rate ? ds.borderColor : ds.backgroundColor;
  const k = `${rate ? 'r' : 'b'}${color}${rate ? ds.borderWidth : ''}`;
  if (keyMarks.has(k)) return keyMarks.get(k);
  const c = document.createElement('canvas');
  c.width = KEY_W; c.height = KEY_H;
  const x = c.getContext('2d');
  if (rate) {
    x.strokeStyle = color; x.lineWidth = Math.min(4, ds.borderWidth || 2);
    x.beginPath(); x.moveTo(0, KEY_H / 2); x.lineTo(KEY_W, KEY_H / 2); x.stroke();
  } else {
    x.fillStyle = color; x.fillRect((KEY_W - 14) / 2, 1, 14, KEY_H - 2);
  }
  keyMarks.set(k, c);
  return c;
}

// A half-hour whose cost has not arrived: grey stripes, as the heatmap hatches what is missing.
const hatches = new Map();
function hatch(dark) {
  if (hatches.has(dark)) return hatches.get(dark);
  const c = document.createElement('canvas');
  c.width = 6; c.height = 6;
  const x = c.getContext('2d');
  x.fillStyle = dark ? 'rgba(153,153,153,0.25)' : 'rgba(153,153,153,0.2)';
  x.fillRect(0, 0, 6, 6);
  x.strokeStyle = PALETTE.unsplit; x.lineWidth = 1.5;
  x.beginPath(); x.moveTo(-1, 7); x.lineTo(7, -1); x.moveTo(-1, 1); x.lineTo(1, -1); x.moveTo(5, 7); x.lineTo(7, 5); x.stroke();
  const pat = x.createPattern(c, 'repeat');
  hatches.set(dark, pat);
  return pat;
}

/** How long after a day Octopus's costs for it may still be arriving: after that, not coming. */
export const ARRIVING_DAYS = 7;

/** A day with half-hours Octopus has the kWh for but not the cost: the label for their bars, and
 *  the line above the chart. Within ARRIVING_DAYS the costs are still arriving; after that,
 *  Octopus has not costed them and the bill estimates them. */
export function awaitingText(dayKey, slots, kwh, today = todayKey(), who = 'Octopus') {
  if (!slots) return null;
  const hh = `${slots} half-hour${slots === 1 ? '' : 's'} (${kwh.toFixed(2)} kWh)`;
  if (dayKey >= addDays(today, -ARRIVING_DAYS)) {
    return { label: 'Costs still arriving', head: 'costs still arriving',
      note: `Costs still arriving: ${who} has the kWh for ${hh} but not the cost yet. They are hatched,`
        + ' and the chart fills in when the costs come, usually within a day or two.' };
  }
  return { label: `Not costed by ${who}`, head: `${slots} not costed`,
    note: `${who} has not costed ${hh}. They are hatched, and the bill estimates them at their band’s rate.` };
}

/** The line above a day's chart: costs still arriving (or never costed), else provisional for
 *  today and the PROVISIONAL_DAYS before it, else none. `who`: the supplier that day (supplierOn). */
export function dayNote(dayKey, slots, kwh, today = todayKey(), who = 'Octopus') {
  const aw = awaitingText(dayKey, slots, kwh, today, who);
  if (aw) return { head: aw.head, text: aw.note };
  if (dayKey > today || dayKey < addDays(today, -PROVISIONAL_DAYS)) return null;
  // the House / EV split is Octopus's IOG-SMB alone: other suppliers' late changes are dispatches
  const late = who === 'Octopus' ? 'Smart-charge dispatches and the House / EV split' : 'Smart-charge dispatches';
  return { head: 'provisional', text: dayKey === today
    ? `Today so far: ${who} usually sends today’s readings tomorrow, and may re-price them after.`
    : `Provisional: ${who} may still re-price this day. ${late} often land a day or two after the first costs.` };
}

/** The figures beside a day's date: the import's kWh and cost (energy and standing charge, VAT
 *  added, as the bill card's "Total incl. VAT"); on an IOG-SMB day, what that is made of:
 *  Octopus's House and EV buckets, any half-hours not split yet, and the standing charge; and,
 *  where there is an export meter, its kWh and credit, which the import total leaves out. */
export function dayHeadText(s, withExport) {
  const kwh = (v) => `${v.toFixed(2)} kWh`;
  let text = `${kwh(s.kwh)} · ${pounds(s.bill.incTotal)}`;
  if (s.split) {
    const side = (name) => Object.entries(s.split).filter(([key]) => key.startsWith(`${name}:`))
      .reduce((a, [, e]) => ({ kwh: a.kwh + e.kwh, cost: a.cost + e.cost }), { kwh: 0, cost: 0 });
    const house = side('home'), ev = side('ev');
    const rest = { kwh: s.billKwh - house.kwh - ev.kwh, cost: s.energy - house.cost - ev.cost };
    const bits = [`House ${kwh(house.kwh)} ${pounds(house.cost)}`, `EV ${kwh(ev.kwh)} ${pounds(ev.cost)}`];
    if (rest.kwh >= 0.005) bits.push(`not split yet ${kwh(rest.kwh)} ${pounds(rest.cost)}`);
    if (s.standing > 0.004) bits.push(`standing ${pounds(s.standing)}`);
    text += ` (${bits.join(', ')})`;
  }
  if (withExport) text += ` · Export ${kwh(s.exportKwh)} ${s.bill.exportCredit > 0.004 ? '−' : ''}${pounds(s.bill.exportCredit)}`;
  return text;
}

/** A day chart's hover line: a rate as p/kWh; a bar as its kWh, then, where Octopus has costed
 *  the half-hour, what that bar cost in pence (`dataset._cost`: VAT added on import; export is a
 *  credit, without VAT). */
export function hoverLabel(dataset, i, y) {
  if (y == null) return null;
  if (dataset.yAxisID === 'rate') return `${dataset.label}: ${Math.abs(y).toFixed(2)}`;
  const cost = dataset._cost?.[i];
  const p = cost == null ? '' : ` (${Math.abs(cost).toFixed(2)}p${dataset._credit ? ' credit' : ''})`;
  return `${dataset.label}: ${Math.abs(y).toFixed(3)} kWh${p}`;
}

const MODES = [['bill', 'Bill'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtSlot = (s) => `${String(Math.floor(s / 2)).padStart(2, '0')}:${s % 2 ? '30' : '00'}`;

/** The page's own header bar, which stays at the top above the bills' bar. */
const topBarHeight = () => document.querySelector('.top')?.offsetHeight || 0;

/** The bill card's VAT line: how VAT was added to the supplier's ex-VAT costs. */
export function vatNote(vat, who = 'Octopus') {
  if (!vat?.business) return `VAT added to ${who}’s ex-VAT costs by date (domestic rate).`;
  const pct = `${+(vat.rate * 100).toFixed(1)}%`;
  return vat.source === 'tariff'
    ? `VAT at ${pct} added to ${who}’s ex-VAT costs: a business account, at the rate your tariff carries.`
    : `VAT at ${pct} added to ${who}’s ex-VAT costs: a business account, at the standard rate (your tariff does not show its VAT).`;
}

export const ISSUES_URL = 'https://github.com/RGx01/EMT-lite/issues/new/choose';

const hh = (n) => `half-hour${n === 1 ? '' : 's'}`;

/** The bill card's notes on its data, as { cls: 'warn' | 'muted', text }: what is missing,
 *  estimated or not in yet. The VAT note and the caveat follow them. */
export function cardNotes(s, who = 'Octopus') {
  const out = [];
  const warn = (text) => out.push({ cls: 'warn', text }), muted = (text) => out.push({ cls: 'muted', text });
  if (s.missing) warn(`${s.missing} ${hh(s.missing)} with no reading from ${who}: this bill will look short. See the heatmap.`);
  if (s.exportMissing) warn(`${s.exportMissing} export ${hh(s.exportMissing)} with no reading from ${who}: the export credit will look short. See the heatmap.`);
  if (s.estimatedSlots) warn(`${s.estimatedKwh.toFixed(2)} kWh in ${s.estimatedSlots} ${hh(s.estimatedSlots)} ${who} has not costed: estimated at that band’s rate.`);
  if (s.uncostedSlots) warn(`${s.uncostedKwh.toFixed(2)} kWh in ${s.uncostedSlots} ${hh(s.uncostedSlots)} not costed by ${who} yet.`);
  // the House / EV split is Octopus's alone (IOG-SMB)
  if (s.unsplitSlots) warn(`${s.unsplitSlots} costed ${hh(s.unsplitSlots)} without Octopus’s House/EV split yet: the split rows add up to less than the energy.`);
  if (s.split) muted('Octopus can revise its House/EV split for some days after it first appears.');
  if (s.pending) muted(`${s.pending} ${hh(s.pending)} not in from ${who} yet.`);
  if (s.agileSlots) {
    const d = (a, b) => Math.abs(a - b) >= 0.005;
    const moved = d(s.billKwh, s.kwh) || d(s.billExportKwh, s.exportKwh)
      ? ` (the meter read ${s.kwh.toFixed(2)} kWh${s.exportKwh ? ` imported, ${s.exportKwh.toFixed(2)} kWh exported` : ''})` : '';
    muted(`Agile: as on Octopus’s statement, each half-hour is priced at its kWh rounded to 0.01${moved}.`
      + ' The heatmap and day charts show the meter’s kWh.');
  }
  return out;
}

/** What a period is short of while some of its months are not loaded ([{ start }], newest first). Pure. */
export function notLoadedText(months) {
  const name = (m) => periodLabel(m, 'month'), n = months.length;
  return n === 1 ? `${name(months[0])} is not loaded yet, so this total is without it.`
    : `${name(months[n - 1])} to ${name(months[0])} are not loaded yet, so this total is without them.`;
}

/** What a bill comes to once its credits are off it, in pence: the one figure the headline, the header
 *  bar, the comparisons and the card's last line all show. Pure. */
export const afterCredits = (total, cr) => (cr?.pence ? penny(total) - cr.pence : total);

/** What the headline figure is, in words: 'total', 'after export and credits', … Pure. */
export function totalLabel(hasExport, cr) {
  const off = [hasExport && 'export', cr?.pence && 'credits'].filter(Boolean);
  return off.length ? `after ${off.join(' and ')}` : 'total';
}

/** The bill card's rows for its credits (AccountData.creditsIn): { head } or { text, mid, value, cls }.
 *  A credit comes off the bill, so it is printed with a minus, as export is; a correction is listed
 *  and not counted. `total` is the bill before credits, in pence; `afterExport`, whether export is
 *  off it already, which the last row then says. Pure. */
export function creditRows(cr, total, afterExport = false) {
  const out = [];
  // an event's own time where it is known; else the day of the credit, said to be that
  const when = (c) => (c.event ? `${eventTime(c.event)}${c.event.kwh != null ? ` · ${c.event.kwh.toFixed(1)} kWh` : ''}` : `credited ${shortDay(c.posted)}`);
  const line = (c, cls) => ({ text: c.title, mid: when(c), value: pounds(-c.pence), cls });
  for (const g of cr.groups) {
    if (g.credits.length) out.push({ head: g.heading }, ...g.credits.map((c) => line(c, null)));
    if (g.corrections.length) {
      out.push({ head: `${g.credits.length ? 'Corrections' : g.heading.replace(/^Credits/, 'Corrections')}, not counted` },
        ...g.corrections.map((c) => line(c, 'not-counted')));
    }
  }
  if (cr.pence) {
    out.push({ text: 'Credits', mid: '', value: pounds(-cr.pence), cls: 'total' },
      { text: `${cr.gas ? 'Electricity bill' : 'Bill'} ${totalLabel(afterExport, cr)}`, mid: '', value: pounds(afterCredits(total, cr)), cls: 'total' });
  }
  const n = (v) => v.toLocaleString('en-GB');
  if (cr.events?.length || cr.points) out.push({ head: 'Octoplus' });
  for (const e of cr.events || []) {
    const pts = `${n(e.points)} points`;
    out.push({ text: e.label, mid: `${e.joined} joined`, cls: null,
      value: e.due === e.joined ? 'points to come' : e.due ? `${pts}, ${e.due} to come` : pts });
  }
  if (cr.points) {
    const p = cr.points;
    out.push({ text: 'Octopoints held now', mid: n(p.points), value: p.pence != null ? `worth ${pounds(p.pence)}` : '', cls: null });
  }
  return out;
}

/** The notes that go with them. Pure. */
export function creditNotes(cr) {
  const out = [];
  if (cr.failed) out.push({ cls: 'warn', text: `Your credits could not be read from ${cr.failed} just now, so some may not be shown.` });
  if (cr.eventsMissing) out.push({ cls: 'muted', text: 'Octopus did not give the times of your Weekend Happy Hours just now: the day each was credited is shown instead.' });
  if (cr.pence && cr.gas) out.push({ cls: 'muted', text: `Credits are for your whole ${cr.gas} account, gas included; this bill is the electricity only.` });
  return out;
}

/** The bill card's last note: these figures are worked out, not the supplier's bill. */
function caveat(who = 'Octopus') {
  const li = el('li', 'caveat', `Worked out from ${who}’s half-hourly data: not your bill, and it may contain mistakes. Your ${who} statement is the one that counts. Something wrong? `);
  const a = el('a', null, 'Raise an issue');
  a.href = ISSUES_URL; a.target = '_blank'; a.rel = 'noopener noreferrer';
  li.append(a, '.');
  return li;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export class BillsView {
  constructor(root, data, { onBillingDay, onOlder = null, exportBtn = null }) {
    this.root = root;
    this.data = data;
    this.vat = vatFor(data.info.vat);   // dayKey → VAT rate: the calendar, or a business account's rate
    // what the bill takes from the tariff: its daily standing charge, and its fixed off-peak window
    this.billOpts = {
      standingRates: (k) => data.standingRates(k),
      offWindowOn: (k) => offWindowOf(data.tariffOn(k)),
      // an Agile statement prices each half-hour at its kWh to 0.01, half to even (design §5.3)
      agileImport: agileOn(data.info.import?.agreements),
      agileExport: agileOn(data.info.export?.agreements),
    };
    this.onBillingDay = onBillingDay;
    this.onOlder = onOlder;      // (months, picked) => whether they will be loaded now: false while others are
    this.picked = false;         // the period on screen was chosen by the user, not just redrawn
    this.asked = new Set();      // periods whose missing months were asked for, until chosen again
    this.exportBtn = exportBtn;  // Export data (CSV), the page's one button: main.js shows it
    this.mode = data.info.billing ? 'bill' : 'month';
    this.sel = null;
    this.prompt = null;          // the billing-day form, while open: { value, focus }
    this.showData = false;       // every day's data table open (the header's Show Data)
    this.charts = [];
    this.observer = null;
  }

  /** The part of a period that is loaded: what its figures are worked out from. */
  held(p) {
    const first = this.data.firstDay();
    return p.start < first && this.data.unloadedIn(p).length ? { ...p, start: first } : p;
  }

  /** Load the months the period on screen is short of, once each time it is chosen: after a failure the
   *  card still says what it lacks, and choosing it again asks again. */
  wantOlder() {
    const p = this.periods().find((q) => q.start === this.sel), key = `${this.mode}|${this.sel}`;
    const lacks = p ? this.data.unloadedIn(p) : [];
    if (lacks.length && !this.asked.has(key) && this.onOlder?.(lacks, this.picked)) { this.asked.add(key); this.picked = false; }
  }

  /** Show a period the user chose. */
  choose(start) { this.sel = start; this.picked = true; this.asked.delete(`${this.mode}|${start}`); this.render(); }

  periods() {
    const first = this.data.firstDay(), last = todayKey();
    if (this.mode === 'bill') {
      return billsOver(this.data.info, first, last);
    }
    return calendarPeriods(this.mode, first, last);
  }

  render() {
    this.destroyCharts();
    this.root.replaceChildren();
    const list = this.periods();

    // The header bar (EMT's period-nav): sticks to the top of the page while the days scroll.
    const head = el('div', 'bills-head');
    const row = el('div', 'bills-head-row');
    const modes = el('div', 'bills-modes');
    for (const [m, lab] of MODES) {
      const b = el('button', `mode${m === this.mode ? ' active' : ''}`, lab);
      b.type = 'button';
      b.addEventListener('click', () => { this.mode = m; this.picked = true; this.asked.clear(); this.sel = null; this.render(); });
      modes.append(b);
    }
    row.append(modes);
    head.append(row);
    this.root.append(head);
    if (!list.length) { this.root.append(el('p', 'muted', 'No data loaded yet.')); return; }

    let idx = list.findIndex((p) => p.start === this.sel);
    if (idx < 0) idx = list.length - 1;
    const p = list[idx];
    this.sel = p.start;

    const stepper = el('div', 'bills-stepper');
    const prev = el('button', null, '‹'), next = el('button', null, '›');
    prev.type = next.type = 'button';
    prev.disabled = idx === 0;
    next.disabled = idx === list.length - 1;
    prev.setAttribute('aria-label', 'Previous period');
    next.setAttribute('aria-label', 'Next period');
    prev.addEventListener('click', () => this.choose(list[idx - 1].start));
    next.addEventListener('click', () => this.choose(list[idx + 1].start));
    const select = el('select');
    select.setAttribute('aria-label', 'Period');
    list.forEach((q, i) => {
      const o = el('option', null, periodLabel(q, this.mode));
      o.value = q.start;
      if (i === idx) o.selected = true;
      select.append(o);
    });
    select.addEventListener('change', () => this.choose(select.value));
    stepper.append(prev, select, next);
    row.append(stepper);

    // Show / Hide Data: every day's half-hour table at once (each day has its own button too)
    const dataBtn = el('button', `mode${this.showData ? ' active' : ''}`, this.showData ? 'Hide Data' : 'Show Data');
    dataBtn.type = 'button';
    dataBtn.title = 'Show or hide every day’s data table';
    dataBtn.addEventListener('click', () => {
      this.showData = !this.showData;
      dataBtn.textContent = this.showData ? 'Hide Data' : 'Show Data';
      dataBtn.classList.toggle('active', this.showData);
      for (const box of this.root.querySelectorAll('.day')) this.toggleTable(box, this.showData);
    });
    const tools = el('div', 'bills-tools');
    tools.append(dataBtn, ...(this.exportBtn ? [this.exportBtn] : []));
    row.append(tools);

    // The bill strip: once the bill has scrolled away, one line in the header with Show Bill
    const strip = el('div', 'bill-strip');
    strip.hidden = true;
    const stripLabel = el('span', 'bill-strip-label');
    const showBill = el('button', null, '↑ Show Bill');
    showBill.type = 'button';
    strip.append(stripLabel, showBill);
    head.append(strip);

    const where = el('div', 'bills-where');
    if (this.mode === 'bill') {
      const src = this.data.info.billing.source;
      const nth = ordinal(this.data.info.billing.day);
      const who = this.billingSupplier();
      const why = src === 'octopus' ? `Billing day ${nth}, from ${who}` : src === 'trigger' ? `Billing day ${nth}, from ${who}’s billing trigger`
        : src === 'demo' ? `Demo billing day ${nth}` : src === 'user' ? `Billing day ${nth}, your choice`
        : `Billing day ${nth}: ${who} does not say, so the 1st`;
      // a button, not a muted link: testers missed the link (Dec 2026)
      const change = el('button', 'billing-change', 'Change billing day');
      change.type = 'button';
      change.addEventListener('click', () => {
        this.prompt = { value: String(this.data.info.billing?.day ?? 1), focus: true };
        where.after(this.billingDayPrompt());
      });
      where.append(el('span', src === 'default' ? 'warn' : 'muted', why), ' ', change);
      // the supplier gives no billing day: ask, once a visit, rather than wait to be found
      if (src === 'default' && !this.askedDefault && !this.prompt) {
        this.askedDefault = true;
        this.prompt = { value: '1', focus: false, unknown: true };
      }
    }
    this.root.append(where);
    // a redraw (each month that loads) keeps an open form and fold-out as they were
    if (this.mode === 'bill' && this.prompt) where.after(this.billingDayPrompt());

    const d = this.data;
    const sum = (q) => q && summarise(q, d.impDays, d.impCover, d.expDays, d.expCover, this.vat, this.billOpts);
    // a period with months not loaded is never one to compare with
    const whole = (q) => (q && !d.unloadedIn(q).length ? q : null);
    const here = this.held(p), prev1 = whole(previousOf(list, p)), year1 = whole(lastYearOf(list, p));
    const s = sum(here), sp = sum(prev1), sy = sum(year1);
    // each bill with its credits off, so the figures compared are the ones each bill's own card shows
    const net = (q, x) => x && { ...x, net: afterCredits(x.bill.total, d.creditsIn?.(q.start, q.end)) };
    const now = net(here, s);
    const card = this.card(p, now, net(prev1, sp), net(year1, sy));
    this.root.append(card);
    this.root.append(this.days(here));

    stripLabel.textContent = `Bill — ${periodLabel(p, this.mode)} | ${pounds(now.net)}${s.finished ? '' : ' so far'}`;
    showBill.addEventListener('click', () => card.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    this.stripObserver?.disconnect();
    this.stripObserver = new IntersectionObserver(([e]) => {
      strip.hidden = e.isIntersecting || e.boundingClientRect.top > 0;
    }, { rootMargin: `-${topBarHeight() + head.offsetHeight}px 0px 0px 0px` });
    this.stripObserver.observe(card);
    this.wantOlder();
  }

  /** The supplier whose billing rule the bills use: the electricity supplier now. */
  billingSupplier() {
    return this.data.supplierOn?.(todayKey()) || 'Octopus';
  }

  /** Open or close one day's data table, building it the first time. */
  toggleTable(box, force) {
    const tbl = box.querySelector('.day-table'), btn = box.querySelector('.day-table-btn');
    const open = force !== undefined ? force : tbl.hidden;
    if (open && !tbl.dataset.built) { tbl.append(this.dayTable(box.dataset.day)); tbl.dataset.built = '1'; }
    tbl.hidden = !open;
    btn.classList.toggle('active', open);
  }

  /** A day's half-hours as a table: import (and Octopus's House / EV split), export, the rate. */
  dayTable(k) {
    const slots = [...slotsOfDay(k)].sort((a, b) => a - b);
    const day = this.data.impDays.get(k), eday = this.data.expDays?.get(k);
    const v = 1 + this.vat(k);
    const split = slots.some((s) => day?.get(s)?.split);
    const t = el('table', 'day-data');
    const head = ['Time', 'Import kWh', 'Rate p/kWh', 'Import £'];
    if (split) head.push('House kWh', 'House £', 'EV kWh', 'EV £');
    if (eday) head.push('Export kWh', 'Export p/kWh', 'Export £');
    const thead = el('thead'), hr = el('tr');
    for (const h of head) hr.append(el('th', null, h));
    thead.append(hr);
    t.append(thead);
    const tb = el('tbody');
    const tot = new Array(head.length).fill(0);
    const side = (iv, sd) => {
      if (!iv?.split) return [null, null];
      let k2 = 0, c = 0;
      for (const [key, e] of Object.entries(iv.split)) if (key.startsWith(`${sd}:`)) { k2 += e.kwh; c += e.cost; }
      return [k2, c * v];
    };
    const f = (x, dp) => (x == null ? '—' : x.toFixed(dp));
    const rates = tableRates(k, day, eday, slots, { known: this.data.publishedFor(k), knownExp: eday ? this.data.publishedFor(k, 'export') : null,
      offWindow: offWindowOf(this.data.tariffOn(k)), vat: this.vat });
    for (const s of slots) {
      const iv = day?.get(s), ev = eday?.get(s);
      const cost = iv?.costExc != null ? iv.costExc * v : null;
      const cells = [fmtSlot(s), iv ? iv.kwh : null, rates.imp.get(s), cost != null ? cost / 100 : null];
      if (split) { const [hk, hc] = side(iv, 'home'), [ek, ec] = side(iv, 'ev'); cells.push(hk, hc != null ? hc / 100 : null, ek, ec != null ? ec / 100 : null); }
      if (eday) {
        const pay = ev?.costExc != null ? Math.abs(ev.costExc) : null;
        cells.push(ev ? ev.kwh : null, rates.exp.get(s), pay != null ? pay / 100 : null);
      }
      const tr = el('tr');
      cells.forEach((c, i) => {
        if (i === 0) { tr.append(el('td', null, c)); return; }
        const isRate = head[i].includes('p/kWh'), isMoney = head[i].endsWith('£');
        tr.append(el('td', 'num', f(c, isRate ? 2 : isMoney ? 4 : 3)));
        if (!isRate && c != null) tot[i] += c;
      });
      tb.append(tr);
    }
    t.append(tb);
    const tf = el('tfoot'), fr = el('tr');
    head.forEach((h, i) => {
      if (i === 0) { fr.append(el('td', null, 'Total')); return; }
      fr.append(el('td', 'num', h.includes('p/kWh') ? '' : f(tot[i], h.endsWith('£') ? 2 : 3)));
    });
    tf.append(fr);
    t.append(tf);
    const wrap = el('div', 'day-data-wrap');
    wrap.append(t);
    // the day header's £ is energy and standing charge together: say so under the table
    const sd = summarise({ start: k, end: addDays(k, 1) }, this.data.impDays, this.data.impCover, this.data.expDays, this.data.expCover, this.vat, this.billOpts);
    const b = sd.bill;
    wrap.append(el('p', 'day-data-note', `Standing charge ${pounds(b.standingExc)} exc VAT · ${b.vatLabel} ${pounds(b.vat)}`
      + ` · day total incl. VAT ${pounds(b.incTotal)}${b.exportCredit ? ` · after export ${pounds(b.total)}` : ''}`
      + ' · the rows’ £ include VAT on import, none on export; the totals are rounded once, as on a bill.'));
    return wrap;
  }

  billingDayPrompt() {
    this.root.querySelector('.billing-day')?.remove();
    const box = el('form', 'billing-day');
    const lead = this.prompt?.unknown
      ? `${this.billingSupplier()} does not tell EMT-Lite your billing day, so bills run from the 1st. Which day of the month does your bill start? It is on your bill or statement. `
      : 'Which day of the month does your bill start? ';
    box.append(el('p', null, `${lead}Bill periods run from that day to the day before it next month.`));
    const input = el('input');
    input.type = 'number'; input.min = '1'; input.max = '31'; input.required = true;
    input.value = this.prompt?.value ?? String(this.data.info.billing?.day ?? 1);
    input.setAttribute('aria-label', 'Billing day of the month');
    input.addEventListener('input', () => { if (this.prompt) this.prompt.value = input.value; });
    input.addEventListener('focus', () => { if (this.prompt) this.prompt.focus = true; });
    input.addEventListener('blur', () => { if (this.prompt) this.prompt.focus = false; });
    if (this.prompt?.focus) requestAnimationFrame(() => input.focus());
    const ok = el('button', 'primary', 'Use this day');
    ok.type = 'submit';
    const cancel = el('button', null, this.prompt?.unknown ? 'Keep the 1st' : 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      // keeping the 1st is a choice too: remembered, so it is not asked again
      if (this.prompt?.unknown) { this.prompt = null; this.onBillingDay(1); this.render(); return; }
      this.prompt = null; box.remove();
    });
    box.append(input, ok, cancel);
    box.addEventListener('submit', (e) => {
      e.preventDefault();
      this.prompt = null;
      this.onBillingDay(Number(input.value));
      this.mode = 'bill';
      this.sel = null;
      this.render();
    });
    return box;
  }

  card(p, s, sp, sy) {
    const card = el('section', 'bill-card');
    card.append(el('h2', null, periodLabel(p, this.mode)));
    const big = el('div', 'bill-total');
    const lacks = this.data.unloadedIn(p), here = this.held(p);
    const cr = this.data.creditsIn?.(here.start, here.end);
    big.append(el('span', 'amount', pounds(s.net)), el('span', 'muted', ` ${totalLabel(Boolean(s.exportKwh), cr)}`));
    card.append(big);
    const cmp = el('div', 'bill-cmp');
    const delta = (o, lab) => {
      if (!o || o.kwh === 0) return;
      const dv = s.net - o.net;
      cmp.append(el('span', dv > 0 ? 'up' : 'down', `${dv > 0 ? '▲' : '▼'} ${pounds(Math.abs(dv))} vs ${lab}`));
    };
    if (lacks.length) cmp.append(el('span', 'warn', notLoadedText(lacks)));
    else if (s.finished) {
      delta(sp, 'previous');
      delta(sy, 'last year');
    } else {
      cmp.append(el('span', 'muted', 'So far: compared with other periods once this one ends.'));
    }
    card.append(cmp);

    const t = el('table', 'bill-rows');
    const row = (a, b, c = '', cls = null) => {
      const tr = el('tr', cls);
      const th = el('th', null, a);
      // a label with nothing beside it runs on over the middle column, so a long one squeezes nothing
      if (b === '') { th.colSpan = 2; tr.append(th, el('td', 'num', c)); } else tr.append(th, el('td', null, b), el('td', 'num', c));
      t.append(tr);
    };
    // The bill's lines, ex VAT, as Octopus prints them (EMT's Bill Rounding, bill.js billMethod):
    // each half-hour summed unrounded, each line rounded once.
    const b = s.bill;
    const kwh = (v) => `${v.toFixed(1)} kWh`;
    const rate = (e) => (e.kwh > 0 ? ` @ ${(e.exc / e.kwh).toFixed(2)}p` : '');
    const exc = (e) => pounds(penny(e.exc));
    const sub = (text) => {
      const head = el('tr', 'sub-head');
      const th = el('th', null, text);
      th.colSpan = 3;
      head.append(th);
      t.append(head);
    };
    sub('Energy, exc VAT');
    if (s.offPeak.kwh) row('Off-peak', kwh(s.offPeak.kwh) + rate(s.offPeak), exc(s.offPeak));
    if (s.peak.kwh) row('Peak', kwh(s.peak.kwh) + rate(s.peak), exc(s.peak));
    if (s.unbanded.kwh) row('Energy', kwh(s.unbanded.kwh) + rate(s.unbanded), exc(s.unbanded));
    if (s.split) {
      sub('Octopus’s House / EV split, exc VAT');
      const NAMES = { ev: 'EV', home: 'House' }, BANDS = { off: 'off-peak', peak: 'peak', other: '' };
      for (const band of ['off', 'peak', 'other']) {
        for (const side of ['ev', 'home']) {
          const e = s.split[`${side}:${band}`];
          if (!e || (e.kwh < 0.0005 && Math.abs(e.exc) < 0.005)) continue;
          row(`${NAMES[side]} ${BANDS[band]}`.trim(), kwh(e.kwh) + rate(e), exc(e));
        }
      }
    }
    row('Energy total', kwh(s.billKwh), pounds(b.energyExc), 'total');
    const soFar = s.finished ? '' : ' so far';
    if (b.standing.length) {
      for (const g of b.standing) row('Standing charge', `${g.days} day${g.days === 1 ? '' : 's'} @ ${g.rateExc.toFixed(2)}p${soFar}`, pounds(g.exc));
    } else {
      row('Standing charge', `${s.days} day${s.days === 1 ? '' : 's'}${soFar}`, pounds(0));
    }
    row(b.vatLabel, '', pounds(b.vat));
    row('Total incl. VAT', '', pounds(b.incTotal), 'total');
    if (s.exportKwh) row('Export', kwh(s.billExportKwh), `−${pounds(b.exportCredit)}`);
    if (s.exportKwh) row('Bill after export', '', pounds(b.total), 'total');
    if (cr) for (const r of creditRows(cr, b.total, Boolean(s.exportKwh))) { if (r.head) sub(r.head); else row(r.text, r.mid, r.value, r.cls); }
    card.append(t);

    const notes = el('ul', 'bill-notes');
    const who = this.data.supplierIn?.(here.start, here.end) || 'Octopus';
    for (const n of cardNotes(s, who)) notes.append(el('li', n.cls, n.text));
    if (cr) for (const n of creditNotes(cr)) notes.append(el('li', n.cls, n.text));
    notes.append(el('li', 'muted', vatNote(this.data.info.vat, who)));
    notes.append(caveat(who));
    card.append(notes);
    return card;
  }

  days(p) {
    const wrap = el('section', 'bill-days');
    const ks = daysBetween(p.start, p.end).filter((k) => k <= todayKey()).reverse();
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting && !e.target.dataset.drawn) {
          e.target.dataset.drawn = '1';
          this.drawDay(e.target, e.target.dataset.day);
        }
      }
    }, { rootMargin: '600px 0px' });
    for (const k of ks) {
      const box = el('div', 'day');
      box.dataset.day = k;
      const { m, d } = parseKey(k);
      const s = summarise({ start: k, end: addDays(k, 1) },
        this.data.impDays, this.data.impCover, this.data.expDays, this.data.expCover, this.vat, this.billOpts);
      const iday = this.data.impDays.get(k);
      const late = [...awaitingCost(iday, slotsOfDay(k))];
      const lateKwh = late.reduce((a, sl) => a + iday.get(sl).kwh, 0);
      const dn = dayNote(k, late.length, lateKwh, undefined, this.data.supplierOn?.(k) || 'Octopus');
      const head = el('div', 'day-head');
      head.append(
        el('strong', null, `${DOW[new Date(`${k}T12:00:00Z`).getUTCDay()]} ${d} ${MON[m - 1]}`),
        el('span', 'muted', ` ${dayHeadText(s, Boolean(this.data.expDays))}${s.missing ? ` · ${s.missing} missing` : ''}`
          + `${dn ? ` · ${dn.head}` : ''}`),
      );
      const holder = el('div', 'day-chart');
      holder.append(el('canvas'));
      const tbl = el('div', 'day-table');
      tbl.hidden = true;
      const bar = el('div', 'day-toolbar');
      const btn = el('button', 'day-table-btn', '☰ Data');
      btn.type = 'button';
      btn.title = 'Show or hide this day’s half-hours';
      btn.addEventListener('click', () => this.toggleTable(box));
      bar.append(btn);
      box.append(head);
      if (dn) box.append(el('p', 'day-note', dn.text));
      box.append(holder, tbl, bar);
      if (this.showData) this.toggleTable(box, true);
      wrap.append(box);
      this.observer.observe(box);
    }
    return wrap;
  }

  drawDay(box, k) {
    const slots = [...slotsOfDay(k)].sort((a, b) => a - b);
    const day = this.data.impDays.get(k);
    const eday = this.data.expDays?.get(k);
    const dark = isDark();
    const grid = dark ? '#2a2d3a' : '#e5e7eb', text = dark ? '#c9ccd6' : '#444';
    const late = awaitingCost(day, slots);
    const iv = (s) => (late.has(s) ? null : day?.get(s));   // a costed half-hour, for the banded bars
    const v = 1 + this.vat(k);
    // each bar's cost, pence with VAT, for the hover: `cost(slot)` is ex VAT, or null
    const bar = (label, color, value, cost = null) => ({ type: 'bar', label, yAxisID: 'kwh', order: 2, stack: 'kwh',
      backgroundColor: color, data: slots.map(value),
      _cost: cost && slots.map((s) => { const c = cost(s); return c == null ? null : c * v; }) });
    const line = (label, color, rates) => ({ type: 'line', label, yAxisID: 'rate', order: 1, _rate: true,
      data: slots.map((s) => rates.get(s)), stepped: 'middle', borderColor: color, borderWidth: 2,
      pointRadius: 0, spanGaps: true, borderDash: [] });
    const datasets = [];
    const split = slots.some((s) => iv(s)?.split);
    if (split) {
      // Octopus's IOG-SMB House/EV split, each bucket a bar; a half-hour not split yet is one bar
      const part = (key) => (s) => { const e = iv(s)?.split?.[key]; return e && e.kwh > 0 ? e.kwh : null; };
      const partCost = (key) => (s) => { const e = iv(s)?.split?.[key]; return e && e.kwh > 0 ? e.cost : null; };
      const sp = (key) => [part(key), partCost(key)];
      datasets.push(
        bar('House off-peak', PALETTE.houseOff, ...sp('home:off')),
        bar('House peak', PALETTE.housePeak, ...sp('home:peak')),
        bar('EV off-peak', PALETTE.evOff, ...sp('ev:off')),
        bar('EV peak', PALETTE.evPeak, ...sp('ev:peak')),
      );
      const other = (s, f) => (iv(s)?.split?.['ev:other']?.[f] || 0) + (iv(s)?.split?.['home:other']?.[f] || 0);
      if (slots.some((s) => other(s, 'kwh') > 0)) {
        datasets.push(bar('Other bucket', PALETTE.other, (s) => other(s, 'kwh') || null,
          (s) => (other(s, 'kwh') > 0 ? other(s, 'cost') : null)));
      }
      if (slots.some((s) => iv(s) && !iv(s).split)) {
        datasets.push(bar('Not split yet', PALETTE.unsplit, (s) => (iv(s) && !iv(s).split ? iv(s).kwh : null),
          (s) => (iv(s) && !iv(s).split ? iv(s).costExc : null)));
      }
      datasets.push(line('House rate p/kWh', text, sideRateLine(k, day, slots, 'home', this.vat)));
      if (slots.some((s) => (iv(s)?.split?.['ev:off']?.kwh || 0) + (iv(s)?.split?.['ev:peak']?.kwh || 0) > 0)) {
        // wider and beneath the House line: where the two rates are the same, it shows as an edge
        datasets.push({ ...line('EV rate p/kWh', PALETTE.evRate, sideRateLine(k, day, slots, 'ev', this.vat)), order: 1.5, borderWidth: 6 });
      }
    } else {
      datasets.push(
        bar('Import off-peak', PALETTE.houseOff, (s) => (iv(s)?.offPeak === true ? iv(s).kwh : null),
          (s) => (iv(s)?.offPeak === true ? iv(s).costExc : null)),
        bar('Import peak', PALETTE.housePeak, (s) => (iv(s) && iv(s).offPeak !== true ? iv(s).kwh : null),
          (s) => (iv(s) && iv(s).offPeak !== true ? iv(s).costExc : null)),
        line('Rate p/kWh', text, solid(rateLine(k, day, slots, this.data.publishedFor(k), this.vat, offWindowOf(this.data.tariffOn(k))), slots)),
      );
    }
    if (late.size) {
      datasets.push(bar(awaitingText(k, late.size, 0, undefined, this.data.supplierOn?.(k) || 'Octopus').label, hatch(dark), (s) => (late.has(s) ? day.get(s).kwh : null)));
    }
    if (eday) {
      // export is credited without VAT
      const credit = (s) => (eday.get(s)?.costExc == null ? null : Math.abs(eday.get(s).costExc));
      datasets.push({ ...bar('Export', PALETTE.export, (s) => (eday.get(s) ? -eday.get(s).kwh : null)), stack: 'kwh',
        _cost: slots.map(credit), _credit: true });
      const er = exportRateLine(eday, slots, this.data.publishedFor(k, 'export'));
      if (slots.some((s) => er.get(s) != null)) datasets.push(line('Export rate p/kWh', dark ? PALETTE.exportRate : '#00684C', er));
    }
    for (const d of datasets) if (d.type === 'bar' && d.data.every((v) => v == null)) d.hidden = true;
    let kLow = 0, kHigh = 0;
    slots.forEach((_, i) => {
      let pos = 0, neg = 0;
      for (const d of datasets) if (d.type === 'bar' && !d.hidden) { const v = d.data[i] || 0; if (v > 0) pos += v; else neg += v; }
      kHigh = Math.max(kHigh, pos); kLow = Math.min(kLow, neg);
    });
    const { kMin, kMax, rMin, rMax, rLow, rStep } = dayAxes(kLow, kHigh, datasets.filter((d) => d.type === 'line').flatMap((d) => d.data));

    const chart = new Chart(box.querySelector('canvas'), {
      data: { labels: slots.map(fmtSlot), datasets: datasets.filter((d) => !(d.type === 'bar' && d.hidden)) },
      options: {
        animation: false, responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { stacked: true, ticks: { color: text, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 }, grid: { color: grid } },
          kwh: { position: 'left', stacked: true, min: kMin, max: kMax,
            title: { display: true, text: 'kWh', color: text }, ticks: { color: text, stepSize: 0.5 }, grid: { color: grid } },
          rate: { position: 'right', min: rMin, max: rMax, title: { display: true, text: 'p/kWh', color: text },
            ticks: { color: text, stepSize: rStep, autoSkip: false, callback: (v) => (v < rLow - 1e-6 || Math.abs(v % rStep) > 1e-6 ? '' : v) }, grid: { display: false } },
        },
        plugins: {
          // A rate's key is a line and a bar's a block, the same in the legend and the hover
          // (EMT's keyMark): Chart.js would draw a line's key as a box.
          legend: { labels: { color: text, usePointStyle: true, pointStyleWidth: KEY_W,
            generateLabels: (ch) => Chart.defaults.plugins.legend.labels.generateLabels(ch).map((it) => (
              { ...it, pointStyle: keyMark(ch.data.datasets[it.datasetIndex]) })) } },
          tooltip: { usePointStyle: true, boxWidth: KEY_W, boxHeight: KEY_H, callbacks: {
            labelPointStyle: (c) => ({ pointStyle: keyMark(c.dataset), rotation: 0 }),
            label: (c) => hoverLabel(c.dataset, c.dataIndex, c.parsed.y) } },
        },
      },
    });
    this.charts.push(chart);
  }

  destroyCharts() {
    for (const c of this.charts) c.destroy();
    this.charts = [];
    this.observer?.disconnect();
    this.stripObserver?.disconnect();
  }
}


function ordinal(n) {
  const v = n % 100;
  const suf = v >= 11 && v <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${suf}`;
}
