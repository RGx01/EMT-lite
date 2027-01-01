import { concealed } from './conceal.js';
import { Kraken } from './kraken.js';
import { supplierOf, rememberedSignIns } from './suppliers.js';
import { AccountData, describeAccount, joinAccounts, monthsToLoad, provisionalMonths, DEFAULT_MONTHS, billingFromDay, chooseBilling } from './data.js';
import { DemoOctopus, demoAccountInfo, DEMO_NUMBER } from './demo.js';
import { parseKey, addMonths } from './time.js';
import { deviceCache, deleteDeviceCache } from './cache.js';
import { BillsView } from './bills.js';
import { csvOf, csvName } from './csv.js';
import { vatFor } from './vat.js';
import { renderHeatmap } from './heatmap.js';
import { isDark, toggleTheme, onThemeChange } from './theme.js';

// The page's header bar stays at the top; the bills' own bar sticks just below it (--top-h).
{
  const top = document.querySelector('.top');
  const setTop = () => document.documentElement.style.setProperty('--top-h', `${top.offsetHeight}px`);
  new ResizeObserver(setTop).observe(top);
  setTop();
}

// The footer's version (vite.config.js), linking to CHANGELOG.md.
document.getElementById('version').textContent = typeof __EMT_LITE_VERSION__ === 'string' ? __EMT_LITE_VERSION__ : '';

// "Remember me" (design §4.4; docs/suppliers-design.md §5.7): each sign-in's supplier, account number
// and refresh token, and billing days the user entered. Never a key or a password. Nothing else is
// written to the browser, but for the light / dark choice made with EMT's logo (src/theme.js).
const STORE = 'emt-lite';
const remembered = () => { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch { return null; } };
const remember = (v) => localStorage.setItem(STORE, JSON.stringify(v));
const forget = () => localStorage.removeItem(STORE);

const $ = (id) => document.getElementById(id);
let octo = null, data = null, bills = null, tab = 'bills', keep = false, monthsWanted = DEFAULT_MONTHS;
// The sign-ins this visit, [{ supplier, number, client, info }]: one per account, two when gas and
// electricity come from different suppliers (docs/suppliers-design.md §5.3). `held`: remembered
// sign-ins that could not be reached this time (not refused, not expired), kept for the next visit.
let accounts = [], held = [], adding = false;

function showError(msg) {
  const e = $('error');
  e.textContent = msg;
  e.hidden = !msg;
}

function status(msg) { $('status').textContent = msg || ''; $('status').title = msg || ''; }   // the title: the whole text where one line cuts it

function setTab(t) {
  tab = t;
  for (const b of document.querySelectorAll('#tabs .tab')) b.classList.toggle('active', b.dataset.tab === t);
  $('view-bills').hidden = t !== 'bills';
  const heat = t === 'heatmap' || t === 'gas';
  $('view-heatmap').hidden = !heat;   // both heatmaps draw in one place
  // on a heatmap the status line rides in the sticky header with the legend
  if (heat) { $('hm-head').prepend($('status-row')); $('status-row').append(exportBtn); } else $('account-pick').before($('status-row'));
  redraw();
}

// Export data (CSV) rides in the bar that stays on screen: the bills' (bills.js puts it there on each
// draw) or a heatmap's. It shows only when nothing is still coming, so a file is never half a load:
// the months, and the credits and prices that load beside them.
const exportBtn = $('export-csv');
let coming = new Set();
function showExport() { exportBtn.classList.toggle('waiting', coming.size > 0 || !data?.loaded.length); }
function awaited(p) {
  const mine = coming;
  const done = () => { mine.delete(p); if (mine === coming) showExport(); };
  mine.add(p);
  showExport();
  p.then(done, done);
  return p;
}

let pending = false;
function redraw() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    if (!data) return;
    if (tab === 'bills') bills.render();
    else {
      if (tab === 'gas' && data.info.gas) {
        // gas: its half-hours only, no export and no bill (design §1)
        renderHeatmap($('heatmap'), {
          months: data.shownMonths().reverse(),
          imp: data.gasDays, impCover: data.gasCover, exp: null, expCover: null,
          unit: data.gasUnit, what: 'gas', legendInto: $('hm-legend'),
          who: data.suppliersOf('gas'),
        });
      } else {
        renderHeatmap($('heatmap'), {
          months: data.shownMonths().reverse(),
          imp: data.impDays, impCover: data.impCover,
          exp: data.info.export ? data.expDays : null, expCover: data.info.export ? data.expCover : null,
          legendInto: $('hm-legend'),
        });
      }
    }
  });
}

/** Open the page on these accounts: text, or nodes (an account number comes hidden, conceal.js). */
function signedIn(...who) {
  $('signin').hidden = true;
  $('app').hidden = false;
  $('tabs').hidden = false;
  $('forget').hidden = false;
  $('who').replaceChildren(...who);
}

/** A line above the page that stays while data loads (status changes as it goes). */
function notice(msg) { $('notice').textContent = msg || ''; $('notice').hidden = !msg; }

/** Forget this device: the remembered token and billing days, and the month cache. */
async function forgetDevice() {
  forget();
  await data?.cache?.close?.();
  await deleteDeviceCache();
}

/** Sign out: forget the device, and back to the sign-in page. */
async function signOut() {
  session++;                      // abandons a sign-in still running
  await forgetDevice();
  resetPage();
}

/** Back to the sign-in page, keeping what this device remembers (after an error). */
function resetPage() {
  $('tab-gas').hidden = true;
  for (const b of document.querySelectorAll('#tabs .tab.elec')) b.hidden = false;
  if (tab !== 'bills') setTab('bills');
  closeAdding();
  for (const a of accounts) a.client?.signOut?.();
  octo?.signOut?.();
  bills?.destroyCharts();
  octo = data = bills = null;
  accounts = []; held = [];
  notice('');
  $('add-supplier').hidden = true;
  coming = new Set();
  showExport();
  $('key').value = '';
  $('app').hidden = true;
  $('tabs').hidden = true;
  $('forget').hidden = true;
  $('who').textContent = '';
  $('signin').hidden = false;
  $('heatmap').replaceChildren();
  $('hm-legend').replaceChildren();
  $('view-bills').replaceChildren();
}

async function pickAccount(numbers, saved = null) {
  if (numbers.length <= 1) return numbers[0] || null;
  if (saved && numbers.includes(saved)) return saved;
  // the question sits on the page proper: show it, over the sign-in form a first sign-in is still on
  $('signin').hidden = true;
  $('app').hidden = false;
  const box = $('account-pick');
  box.replaceChildren();
  const label = document.createElement('label');
  label.textContent = 'Which account? ';
  const sel = document.createElement('select');
  for (const n of numbers) { const o = document.createElement('option'); o.value = o.textContent = n; sel.append(o); }
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = 'Show';
  label.append(sel);
  box.append(label, ok);
  box.hidden = false;
  return new Promise((resolve) => ok.addEventListener('click', () => { box.hidden = true; resolve(sel.value); }, { once: true }));
}

/** Write the sign-ins to the browser (Remember me only): each one's refresh token, never a key or a
 *  password, with those held over from a visit that could not reach them. */
function persist() {
  if (!keep) return;
  const r = remembered() || {};
  const now = accounts.filter((a) => a.client?.refreshToken)
    .map((a) => ({ supplier: a.supplier, account: a.number, rt: a.client.refreshToken, rtExp: a.client.refreshExp }));
  const seen = new Set(now.map((x) => `${x.supplier}|${x.account}`));
  const signIns = [...now, ...held.filter((x) => !seen.has(`${x.supplier}|${x.account}`))];
  remember({ billingDays: r.billingDays, signIns });
}

/** The suppliers signed in to, by name, for the page's messages ("Octopus and EDF"); the demo is
 *  Octopus's. */
const sup = () => (accounts.length
  ? [...new Set(accounts.map((a) => supplierOf(a.supplier).name))].join(' and ') : octo?.supplier?.name || 'Octopus');

async function start(o, info) {
  // the device cache only when the user asked to be remembered, and never for the demo
  const cache = keep && info.number !== DEMO_NUMBER ? deviceCache() : null;
  data = new AccountData(o, info, cache);
  $('tab-gas').hidden = !info.gas;            // Gas Heatmap only for an account with a gas meter
  // gas and no electricity yet (Octopus gas, the electricity elsewhere): the gas heatmap, and a way on
  for (const b of document.querySelectorAll('#tabs .tab.elec')) b.hidden = !info.import;
  if (!info.import) {
    setTab('gas');
    notice(`No electricity on ${sup()}. If another supplier has it, use “Add a supplier” to see your bills.`);
  } else if (!info.gas && tab === 'gas') setTab('bills');
  bills = new BillsView($('view-bills'), data, {
    exportBtn,
    // an older year, quarter or bill opened before all its months are here
    onOlder: (months, picked) => {
      if (loading || goingBack || (stopped && !picked)) return false;
      let count = 1;
      while (monthsToLoad(count).at(-1).start > months.at(-1).start) count++;
      loadBack(count);
      return true;
    },
    // A day the user chooses holds for this visit, and is remembered with the account when the
    // browser is remembering it (design §4.4).
    onBillingDay: (day) => {
      data.info.billing = billingFromDay(day, 'user');
      if (keep && info.number !== DEMO_NUMBER) {
        const r = remembered() || {};
        remember({ ...r, billingDays: { ...(r.billingDays || {}), [info.number]: data.info.billing.day } });
      }
    },
  });
  creditsFrom = null;
  goingBack = false;
  coming = new Set();
  awaited(loadCredits());
  awaited(loadPrices());
  await awaited(loadMonths(monthsToLoad(monthsWanted)));
}

// Months load MONTHS_AT_ONCE at a time, newest first. The calls are the same ones, so the
// account's rate limit is spent no faster; they overlap Octopus's seconds-long answers.
const MONTHS_AT_ONCE = 3;

// When the data was last asked of Octopus, and whether a load is running: coming back to the page
// an hour or more later asks again for the months holding the provisional days (design §6.1).
const REFRESH_AFTER_MS = 3600000;
let fetchedAt = 0, loading = false;
let stopped = false;      // the last load failed: nothing more is asked until the user chooses a period

async function loadMonths(months, more = false) {
  loading = true;
  stopped = false;
  try { return await loadMonthsNow(months, more); } finally {
    loading = false; fetchedAt = Date.now();
    wantOlder();
  }
}

// one load back at a time: two at once could load a month twice
let goingBack = false;
/** What a period opened while others were loading still lacks. */
function wantOlder() { if (data && tab === 'bills') bills.wantOlder(); }

/** Load back to `count` months. The month just older than those shown goes first, alone: when Octopus
 *  has nothing there, it stops without asking for more empty months (trimEmptyTail hides that one). */
async function loadBack(count) {
  const mine = data, next = monthsToLoad(mine.shownMonths().length + 1);
  monthsWanted = Math.max(monthsWanted, count);
  goingBack = true;
  try {
    if (!(await awaited(loadMonths(next, true))) || data !== mine) return;
    awaited(loadCredits()); awaited(loadPrices());
    if (count > next.length) await awaited(loadMonths(monthsToLoad(count), true));
  } finally { if (data === mine) { goingBack = false; wantOlder(); } }
}

async function refreshRecent() {
  const mine = data;
  if (!mine || loading || Date.now() - fetchedAt < REFRESH_AFTER_MS) return;
  const months = provisionalMonths(mine.loaded);
  if (!months.length) return;
  loading = true;
  status(`Updating the last few days from ${sup()}…`);
  try {
    for (const m of months) { await mine.refreshMonth(m); if (data !== mine) return; }
    await loadCredits(true);
    if (data !== mine) return;
    redraw();
    status('Up to date.');
  } catch (e) {
    if (data === mine) status(`Could not update: ${e.message || e}`);
  } finally { loading = false; fetchedAt = Date.now(); wantOlder(); }
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshRecent(); });

// The credits load beside the months and draw when they land: the bills never wait for them. Asked
// from two months before the oldest month shown, as a credit can be posted before its statement.
let creditsFrom = null;
async function loadCredits(again = false) {
  const mine = data;
  if (!mine?.info.import) return;
  const { y, m } = parseKey(monthsToLoad(monthsWanted).at(-1).start);
  const from = addMonths(y, m, 1, -2);
  if (!again && creditsFrom != null && creditsFrom <= from) return;
  creditsFrom = from;
  await mine.loadCredits(from);
  if (data === mine) redraw();
}

/** The published prices for the months wanted, beside them as the credits are: the rates are named, and
 *  the export priced, once they land. */
async function loadPrices() {
  const mine = data;
  await mine.loadPrices(monthsToLoad(monthsWanted).at(-1).start);
  if (data === mine) redraw();
}

/** Load `months`; `more` when the button asked, so an empty batch says Octopus has nothing older. */
async function loadMonthsNow(months, more = false) {
  $('more').hidden = true;
  const todo = months.filter((m) => !data.loaded.includes(m.start));
  let next = 0, done = 0, fromDevice = 0, failed = null;
  const mine = data;
  status(`Loading ${todo.length} month${todo.length === 1 ? '' : 's'} from ${sup()}…`);
  const worker = async () => {
    while (next < todo.length && !failed && data === mine) {
      const m = todo[next++];
      try {
        if ((await mine.loadMonth(m)) === 'device') fromDevice++;
      } catch (e) {
        failed = failed || e;
        return;
      }
      done++;
      status(`Loaded ${done} of ${todo.length} months…`);
      redraw();
    }
  };
  await Promise.all(Array.from({ length: Math.min(MONTHS_AT_ONCE, todo.length) }, worker));
  if (data !== mine) return;                  // signed out meanwhile
  if (failed) { stopped = true; status(`Stopped: ${failed.message}`); return false; }
  const exps = accounts.map((a) => a.client?.refreshExp).filter(Boolean);
  const exp = exps.length ? new Date(Math.min(...exps) * 1000) : null;
  const kept = fromDevice ? ` ${fromDevice} settled month${fromDevice === 1 ? '' : 's'} from this device, ${todo.length - fromDevice} from ${sup()}.` : '';
  const older = mine.olderMayExist(more ? todo : null);
  if (!older && more) { mine.trimEmptyTail(); redraw(); }
  status((keep && exp ? `Up to date. Remembered on this device until ${exp.toLocaleDateString('en-GB')}.` : 'Up to date.') + kept
    + (older ? '' : ` ${sup()} has no older readings.`));
  $('more').hidden = !older;
  return older;
}

// Each sign-in (a key, a remembered token, the demo) is its own session: a later one abandons an
// earlier one still running, which then changes nothing. Before, they shared one client, and a
// click on Try the demo mid-sign-in sent the real sign-in on with the demo's.
let session = 0;
const busy = (on) => { for (const b of [$('demo'), document.querySelector('#key-form [type=submit]')]) b.disabled = on; };

/** Sign in to one supplier and read one of its accounts: { supplier, number, client, info }. Throws
 *  on any failure; returns null when a later sign-in abandoned this one. */
async function connect(supplier, signIn, my, saved = null) {
  const o = new Kraken(supplier);
  await signIn(o);
  if (my !== session) return null;
  const numbers = await o.accountNumbers();
  if (my !== session) return null;
  if (!numbers.length) throw new Error(`This sign-in has no ${o.supplier.name} accounts.`);
  const number = await pickAccount(numbers, saved);
  if (accounts.some((a) => a.supplier === o.supplier.id && a.number === number)) {
    throw new Error(`${o.supplier.name} ${number} is signed in already.`);
  }
  status('Reading your account…');
  const acc = await o.accountInfo(number);
  if (my !== session) return null;
  const info = describeAccount(number, acc);
  if (!info.import && !info.gas) throw new Error(`No electricity or gas meter on ${o.supplier.name} ${number}.`);
  if (info.import) {
    // Kraken's billing trigger, if the account has one, is a source for the billing day (design §5.2)
    const trigger = await o.billingTrigger(number).catch(() => null);
    if (my !== session) return null;
    info.billing = chooseBilling({ userDay: remembered()?.billingDays?.[number] ?? null, info, trigger });
  }
  o.onTokens = () => { if (my === session) persist(); };
  return { supplier: o.supplier.id, number, client: o, info };
}

/** Join the sign-ins (each meter from the account that has it) and load them. */
async function begin() {
  const joined = joinAccounts(accounts.map((a) => ({ supplier: a.supplier, info: a.info })));
  joined.sources.forEach((src, i) => { src.client = accounts[i].client; });
  octo = accounts[joined.import?.src ?? joined.gas?.src ?? 0].client;
  signedIn(...accounts.flatMap((a, i) => [
    `${i ? ' · ' : ''}${supplierOf(a.supplier).name} `,
    concealed(a.number, `${supplierOf(a.supplier).name} account number`),
  ]));
  $('add-supplier').hidden = false;
  closeAdding();
  notice('');
  bills?.destroyCharts();
  await start(octo, joined);
}

/** Sign in from the form: the first supplier, or (adding) another beside those signed in. */
async function signInAndLoad(supplier, signIn, { add = false } = {}) {
  showError('');
  const my = add ? session : ++session;
  busy(true);
  try {
    const entry = await connect(supplier, signIn, my, null);
    if (!entry || my !== session) return;
    accounts = add ? [...accounts, entry] : [entry];
    persist();
    busy(false);
    await begin();
  } catch (e) {
    if (my !== session) return;
    if (!add) resetPage();            // adding: what is signed in stays, the form says what went wrong
    showError(e.message || String(e));
  } finally {
    if (my === session) busy(false);
  }
}

/** A return visit: sign in with each remembered refresh token, then load once. One that has expired
 *  or is refused is dropped and named; one that cannot be reached now is kept for next time. */
async function resume(list) {
  const my = ++session;
  busy(true);
  const got = [], missed = [];
  for (const r of list) {
    const name = supplierOf(r.supplier).name;
    if (r.rtExp && r.rtExp * 1000 <= Date.now()) { missed.push(`${name}: your remembered sign-in has expired.`); continue; }
    try {
      const entry = await connect(r.supplier, (o) => o.signInWithRefreshToken(r.rt), my, r.account);
      if (my !== session) return;
      if (entry) { accounts = [...accounts, entry]; got.push(entry); }
    } catch (e) {
      if (my !== session) return;
      if (e.status != null) held.push(r);            // not reached: try again next visit
      const msg = String(e.message || e);
      missed.push(msg.includes(name) ? msg : `${name}: ${msg}`);   // most say whose they are already
    }
  }
  busy(false);
  if (!got.length) {
    if (!held.length) await forgetDevice();          // nothing left worth remembering
    resetPage();
    showError(missed.join(' '));
    return;
  }
  persist();
  await begin();
  if (missed.length) notice(`${missed.join(' ')} Use “Add a supplier” to sign in again.`);
}

// "Add a supplier" (docs/suppliers-design.md §5.3): the sign-in form again, for a second account;
// what is signed in stays until the new one is in.
let signinTitle = null;
function openAdding() {
  adding = true;
  signinTitle = signinTitle ?? $('signin-title').textContent;
  $('signin-title').textContent = 'Add another supplier';
  for (const el of document.querySelectorAll('.first-only')) el.hidden = true;
  $('cancel-add').hidden = false;
  showError('');
  $('app').hidden = true;
  $('signin').hidden = false;
  window.scrollTo(0, 0);
}
function closeAdding() {
  if (!adding) return;
  adding = false;
  $('signin-title').textContent = signinTitle;
  for (const el of document.querySelectorAll('.first-only')) el.hidden = false;
  $('cancel-add').hidden = true;
  $('signin').hidden = true;
  $('app').hidden = false;
}
$('add-supplier').addEventListener('click', openAdding);
$('cancel-add').addEventListener('click', () => { showError(''); closeAdding(); });

// The sign-in form: a supplier, then its API key, or (EDF) email and password as a fallback
// (docs/suppliers-design.md §3, §5.8). Whatever is typed is cleared before the request goes.
const chosen = () => document.querySelector('#key-form [name=supplier]:checked')?.value || 'octopus';
let byPassword = false, shownFor = null;
const keyLink = $('key-page');       // held here: a supplier with no key page takes it out of the hint
function showSupplier() {
  const s = supplierOf(chosen());
  // a newly chosen supplier opens on its usual way in (EDF: email and password); the link swaps it
  if (shownFor !== s.id) { byPassword = !!(s.password && s.passwordFirst); shownFor = s.id; }
  if (!s.password) byPassword = false;
  for (const el of document.querySelectorAll('#key-form .sup-name')) el.textContent = s.name;
  const link = keyLink;
  if (s.keyPage) {
    link.href = s.keyPage;
    link.textContent = s.keyPageLabel;
    $('key-hint').replaceChildren(`Find it in your ${s.name} account under `, link, '.');
  } else {
    $('key-hint').textContent = `Find it in your ${s.name} online account.`;
  }
  $('by-key').hidden = byPassword;
  $('by-password').hidden = !byPassword;
  $('key').required = !byPassword;
  $('email').required = $('password').required = byPassword;
  $('mode-switch').hidden = !s.password;
  $('use-password').textContent = byPassword ? `Have an ${s.name} API key? Use it instead` : 'Sign in with your email and password instead';
}
for (const r of document.querySelectorAll('#key-form [name=supplier]')) r.addEventListener('change', showSupplier);
$('use-password').addEventListener('click', () => { byPassword = !byPassword; showSupplier(); });
showSupplier();

$('key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const add = adding;
  if (!add) {
    keep = $('remember').checked;
    // not remembering: nothing from an earlier remembered visit stays on this device
    if (!keep) forgetDevice();
  }
  const supplier = chosen();
  if (byPassword) {
    const email = $('email').value;
    let password = $('password').value;
    $('password').value = '';
    // the closure lives as long as the load: it lets go of the password once it is sent
    signInAndLoad(supplier, (o) => { const p = password; password = null; return o.signInWithPassword(email, p); }, { add });
  } else {
    const key = $('key').value;
    $('key').value = '';
    signInAndLoad(supplier, (o) => o.signInWithKey(key), { add });
  }
});

$('demo').addEventListener('click', async () => {
  showError('');
  session++;                      // abandons a sign-in still running
  keep = false;
  closeAdding();
  accounts = []; held = [];
  notice('');
  $('add-supplier').hidden = true;
  const o = new DemoOctopus();
  octo = o;
  signedIn('Demo account (made-up figures)');
  await start(o, demoAccountInfo());
});

// everything held, as a file made here: nothing is sent (src/csv.js)
exportBtn.addEventListener('click', () => {
  if (!data) return;
  const url = URL.createObjectURL(new Blob([csvOf(data, vatFor(data.info.vat))], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = csvName(data);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

$('forget').addEventListener('click', signOut);
$('more').addEventListener('click', async () => {
  await loadBack(monthsWanted + 12);
});
for (const b of document.querySelectorAll('#tabs .tab')) b.addEventListener('click', () => setTab(b.dataset.tab));
// the heatmap fits its width (src/heatmap.js): draw it again when that changes, as a phone turns
{
  let w = 0;
  new ResizeObserver(([e]) => {
    const now = Math.round(e.contentRect.width);
    if (now && now !== w && w && tab !== 'bills') redraw();
    if (now) w = now;
  }).observe($('heatmap'));
}
onThemeChange(redraw);

// EMT's logo switches light / dark, as in EMT (src/theme.js).
{
  const b = $('theme');
  const label = () => { const t = `Switch to ${isDark() ? 'light' : 'dark'} theme`; b.title = t; b.setAttribute('aria-label', t); };
  b.addEventListener('click', () => { toggleTheme(); label(); });
  onThemeChange(label);
  label();
}

// A remembered device signs in with each refresh token it holds.
const saved = rememberedSignIns(remembered());
if (saved.length) {
  keep = true;
  $('remember').checked = true;
  resume(saved);
} else if (remembered()) {
  forgetDevice();                 // nothing left that signs in: forget its cache with it
}
