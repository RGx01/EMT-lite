// The credits on an account, and the statement each belongs to (design §5.6). EMT's rules
// (EMT's account_credits.py, checked there against real statements). Pure: no page, no network.
//
//   - a credit is on the statement it names; else on the first one issued on or after the day it was
//     made, as its posted date is often back-dated;
//   - a statement's own days run from the last statement to this one, a few days into the next bill,
//     so its bill is the one holding a fortnight before its last day (chargedDay);
//   - it counts on its own posted date, kept inside that bill (creditDay): so a month or a year has
//     the credits dated in it, whatever the day the page is opened;
//   - a reversed or negative credit, or a re-billed charge, corrects an earlier statement: listed as
//     the statement lists it, and not counted.
//
//   - a Weekend Happy Hour credit does not say which hour it pays, so it is paired with the events
//     joined (matchHappyHours), and left unpaired rather than guessed.
//
// Amounts are whole pence, VAT included.

import { addDays, dayKeyOf, localParts, midnight } from './time.js';

const REBILLED = 'REVERSED_ACCOUNT_CHARGE';
// titles as the statement prints them, where the API's differ
const TITLES = { REFERRAL_REWARD: 'Referral reward', [REBILLED]: 'Reversed account charge' };

/** Text with any account number masked: a referral credit's title names another customer's. */
export const withoutAccountNumbers = (text) => String(text ?? '').replace(/\bA-[0-9A-F]{8}\b/gi, 'A-…');

const day = (v) => (v ? String(v).slice(0, 10) : null);

/** A transaction as a credit, or null for a charge or a payment. The supplier's note on it (free text,
 *  which can be personal) is not asked for. */
export function parseCredit(n) {
  const pence = Number(n?.amounts?.grossDetails?.amountAsMinorUnits ?? NaN);
  if (n?.__typename !== 'Credit' || !n.id || !n.postedDate || !Number.isFinite(pence)) return null;
  return {
    id: String(n.id),
    posted: day(n.postedDate),
    made: n.createdAt ? dayKeyOf(Date.parse(n.createdAt)) : day(n.postedDate),
    title: TITLES[n.reasonCode] || withoutAccountNumbers(n.title).trim() || 'Credit',
    madeAt: n.createdAt ? Date.parse(n.createdAt) : null,
    reason: n.reasonCode || null,
    reversed: Boolean(n.isReversed),
    pence,
    statement: n.billingDocumentIdentifier != null ? String(n.billingDocumentIdentifier) : null,
  };
}

/** A bill as a statement, or null for anything else (an invoice, one not issued). */
export function parseStatement(n) {
  if (n?.billType !== 'STATEMENT' || !n.id || !n.issuedDate) return null;
  return { id: String(n.id), issued: day(n.issuedDate), from: day(n.fromDate), to: day(n.toDate),
    chargedFrom: day(n.consumptionStartDate), chargedTo: day(n.consumptionEndDate) };
}

/** The Octopoints held, { points, pence }, or null for an account without them. */
export function parsePoints(b) {
  if (b?.loyaltyPoints == null || !Number.isFinite(Number(b.loyaltyPoints))) return null;
  const worth = b.totalMonetaryAmountDetails?.amountAsMinorUnits;
  return { points: Number(b.loyaltyPoints), pence: worth != null && Number.isFinite(Number(worth)) ? Number(worth) : null };
}

// an event's time as the API gives it; one without an offset is UTC
const instant = (s) => (s ? Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`) : NaN);

/** An Octoplus event joined, or null for one that cannot be read. */
export function parseEvent(e) {
  const start = instant(e?.startAt);
  if (e?.eventId == null || !e.eventType || !Number.isFinite(start)) return null;
  const end = instant(e.endAt);
  return { id: Number(e.eventId), type: e.eventType, start, end: Number.isFinite(end) ? end : null,
    pence: e.rewardGivenInPence ?? null, points: e.rewardGivenInOctoPoints ?? null, kwh: e.energyUsedInKwh ?? null };
}

export const HAPPY_HOUR = 'WEEKEND_HAPPY_HOUR';
// The longest a credit is looked back from for its event: they are paid within about a fortnight. EMT
// holds every credit, so can take the oldest unpaid event; the page has only the months it shows and two
// before (main.js), and without a limit the first credit here would take an event paid long ago.
export const PAID_WITHIN_DAYS = 45;

/**
 * { credit id: event } for the Weekend Happy Hour credits that pay a joined event: each credit, oldest
 * first, takes the oldest event not yet paid with the same reward that ended before it was made.
 * Octopus pays them in order. Two events with the same reward could be swapped; no total moves.
 */
export function matchHappyHours(credits, events) {
  const evs = (events || []).filter((e) => e.type === HAPPY_HOUR && e.pence != null).sort((a, b) => a.start - b.start || a.id - b.id);
  const madeAt = (c) => c.madeAt ?? midnight(addDays(c.made, 1));
  const used = new Set(), out = new Map();
  for (const c of (credits || []).filter((x) => x.reason === HAPPY_HOUR && counted(x))
    .sort((a, b) => madeAt(a) - madeAt(b) || a.posted.localeCompare(b.posted) || a.id.localeCompare(b.id))) {
    const made = madeAt(c), since = made - PAID_WITHIN_DAYS * 86400000;
    const e = evs.find((x) => !used.has(x.id) && x.pence === c.pence && (x.end ?? x.start) <= made && x.start >= since);
    if (e) { used.add(e.id); out.set(c.id, e); }
  }
  return out;
}

const EVENT_LABELS = { TURN_DOWN: 'Saving Sessions', TURN_UP: 'Power Ups' };

/** The events that pay in Octopoints, taken part in over [start, end) days: { label, joined, points,
 *  due }, `due` those whose points are not worked out yet. */
export function eventsFor(events, start, end, suppliedOn = () => true) {
  const inside = (e) => { const k = dayKeyOf(e.start); return k >= start && k < end && suppliedOn(k); };
  return Object.entries(EVENT_LABELS).map(([type, label]) => {
    const took = (events || []).filter((e) => e.type === type && inside(e));
    return { label, joined: took.length, points: took.reduce((t, e) => t + (e.points || 0), 0), due: took.filter((e) => e.points == null).length };
  }).filter((x) => x.joined);
}

export const counted = (c) => c.pence > 0 && !c.reversed && c.reason !== REBILLED;

/** The day that says which bill a statement is for. What it charged for is given on few of them;
 *  its own days stand in. */
export function chargedDay(st) {
  const [first, last] = st.chargedTo ? [st.chargedFrom, st.chargedTo] : [st.from, st.to || st.issued];
  const k = addDays(last, -14);
  return first && first > k ? first : k;
}

const byIssue = (a, b) => a.issued.localeCompare(b.issued) || a.id.localeCompare(b.id);

/** Where a credit belongs: { statement }, or { early: true } (made before the oldest statement held),
 *  or {} (not on a statement yet). `statements` in order of issue. */
function placeOf(c, statements) {
  const named = c.statement && statements.find((s) => s.id === c.statement);
  if (named) return { statement: named };
  const oldest = statements.map((s) => s.from || s.issued).sort()[0];
  if (c.made < oldest) return { early: true };
  const next = statements.find((s) => s.issued >= c.made);
  return next ? { statement: next } : {};
}

/**
 * The one day a credit counts on, in every view (EMT's credit_day, 1 Jan 2027): its posted date, moved
 * to the nearest day of the bill that lists it where that date is outside it. One not on a statement
 * yet stays in the bill it is dated in until a statement issued after that bill ended is held without
 * it, and only then is it the bill holding `today`: placed by today alone, a December credit counted in
 * the new year from 1 January, and in the next bill until December's statement came. `statements` in
 * order of issue; `bills`: the bill periods, [{ start, end }]; with none, the statement's own day.
 */
export function creditDay(c, statements, bills, today) {
  const { statement, early } = statements.length ? placeOf(c, statements) : { early: true };
  const at = statement ? chargedDay(statement) : early ? c.posted : today;
  if (!bills?.length) return at;
  const holding = (k) => bills.find((b) => b.start <= k && k < b.end);
  if (!statement && !early) {
    const own = holding(c.posted);
    if (own && !statements.some((s) => s.issued >= own.end)) return c.posted;
  }
  const bill = holding(at);
  if (!bill || (c.posted >= bill.start && c.posted < bill.end)) return c.posted;
  return c.posted < bill.start ? bill.start : addDays(bill.end, -1);
}

/**
 * The credits for the period [start, end) (day keys), a bill, a month or a year: { groups: [{ heading,
 * credits, corrections }], pence }, `pence` the total counted, each credit on its creditDay. With no
 * statement read, each is placed by its posted date, and the heading says so. `suppliedOn(day)`:
 * whether this account supplied the electricity that day; after a switch its credits are not the new
 * supplier's bill's. `bills`: creditDay's.
 */
export function creditsFor({ credits, statements }, start, end, today, suppliedOn = () => true, bills = null) {
  const inside = (k) => k >= start && k < end && suppliedOn(k);
  const sts = [...(statements || [])].sort(byIssue);
  const groups = new Map();       // key → { heading, order, credits, corrections }
  const put = (key, order, heading, c) => {
    if (!groups.has(key)) groups.set(key, { heading, order, credits: [], corrections: [] });
    groups.get(key)[counted(c) ? 'credits' : 'corrections'].push(c);
  };
  for (const c of credits || []) {
    if (!c.pence) continue;
    if (!inside(creditDay(c, sts, bills, today))) continue;
    if (!sts.length) {
      put('dated', '0', 'Credits dated in this period (statements not read)', c);
      continue;
    }
    const { statement: st, early } = placeOf(c, sts);
    if (st) put(st.id, `1${st.issued}${st.id}`, `Credits on your statement of ${shortDay(st.issued)}`, c);
    else if (early) put('early', '0', 'Credits dated in this period', c);
    else put('waiting', '2', 'Credits not on a statement yet', c);
  }
  const order = (a, b) => a.posted.localeCompare(b.posted) || a.id.localeCompare(b.id);
  const out = [...groups.values()].sort((a, b) => a.order.localeCompare(b.order))
    .map((g) => ({ heading: g.heading, credits: g.credits.sort(order), corrections: g.corrections.sort(order) }));
  return { groups: out, pence: out.flatMap((g) => g.credits).reduce((t, c) => t + c.pence, 0) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '7 Dec'. */
export const shortDay = (k) => `${Number(k.slice(8, 10))} ${MONTHS[Number(k.slice(5, 7)) - 1]}`;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (ms) => { const p = localParts(ms); return `${String(p.hh).padStart(2, '0')}:${String(p.mm).padStart(2, '0')}`; };
/** 'Sun 1 Nov, 11:00–12:00', UK local time. */
export function eventTime(e) {
  const k = dayKeyOf(e.start);
  const weekday = DAYS[new Date(`${k}T12:00:00Z`).getUTCDay()];
  return `${weekday} ${shortDay(k)}, ${clock(e.start)}${e.end ? `–${clock(e.end)}` : ''}`;
}
