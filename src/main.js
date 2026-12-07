import { Kraken } from './kraken.js';
import { supplierOf } from './suppliers.js';
import { AccountData, describeAccount, monthsToLoad, provisionalMonths, DEFAULT_MONTHS, billingFromDay, chooseBilling } from './data.js';
import { DemoOctopus, demoAccountInfo, DEMO_NUMBER } from './demo.js';
import { deviceCache, deleteDeviceCache } from './cache.js';
import { BillsView } from './bills.js';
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

// "Remember me" (design §4.4): the supplier and its refresh token, the account number and a billing day the
// user entered. Never the key. Nothing else is written to the browser, but for the light / dark
// choice made with EMT's logo (src/theme.js).
const STORE = 'emt-lite';
const remembered = () => { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch { return null; } };
const remember = (v) => localStorage.setItem(STORE, JSON.stringify(v));
const forget = () => localStorage.removeItem(STORE);

const $ = (id) => document.getElementById(id);
let octo = null, data = null, bills = null, tab = 'bills', keep = false, monthsWanted = DEFAULT_MONTHS;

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
  if (heat) $('hm-head').prepend($('status')); else $('account-pick').before($('status'));
  redraw();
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

function signedIn(who) {
  $('signin').hidden = true;
  $('app').hidden = false;
  $('tabs').hidden = false;
  $('forget').hidden = false;
  $('who').textContent = who;
}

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
  if (tab === 'gas') setTab('bills');
  octo?.signOut?.();
  bills?.destroyCharts();
  octo = data = bills = null;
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

async function pickAccount(numbers) {
  if (numbers.length <= 1) return numbers[0] || null;
  const saved = remembered()?.account;
  if (saved && numbers.includes(saved)) return saved;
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

function persist(extra = {}) {
  if (!keep || !octo?.refreshToken) return;
  remember({ ...(remembered() || {}), supplier: octo.supplier.id, rt: octo.refreshToken, rtExp: octo.refreshExp, ...extra });
}

/** The supplier signed in to, by name, for the page's messages; the demo is Octopus's. */
const sup = () => octo?.supplier?.name || 'Octopus';

async function start(o, info) {
  // the device cache only when the user asked to be remembered, and never for the demo
  const cache = keep && info.number !== DEMO_NUMBER ? deviceCache() : null;
  data = new AccountData(o, info, cache);
  $('tab-gas').hidden = !info.gas;            // Gas Heatmap only for an account with a gas meter
  bills = new BillsView($('view-bills'), data, {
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
  await loadMonths(monthsToLoad(monthsWanted));
}

// Months load MONTHS_AT_ONCE at a time, newest first. The calls are the same ones, so the
// account's rate limit is spent no faster; they overlap Octopus's seconds-long answers.
const MONTHS_AT_ONCE = 3;

// When the data was last asked of Octopus, and whether a load is running: coming back to the page
// an hour or more later asks again for the months holding the provisional days (design §6.1).
const REFRESH_AFTER_MS = 3600000;
let fetchedAt = 0, loading = false;

async function loadMonths(months, more = false) {
  loading = true;
  try { return await loadMonthsNow(months, more); } finally { loading = false; fetchedAt = Date.now(); }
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
    redraw();
    status('Up to date.');
  } catch (e) {
    if (data === mine) status(`Could not update: ${e.message || e}`);
  } finally { loading = false; fetchedAt = Date.now(); }
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshRecent(); });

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
  if (failed) { status(`Stopped: ${failed.message}`); return false; }
  const exp = octo?.refreshExp ? new Date(octo.refreshExp * 1000) : null;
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

async function signInAndLoad(supplier, signIn) {
  showError('');
  const my = ++session;
  const o = new Kraken(supplier);
  o.onTokens = () => { if (my === session) persist(); };
  octo = o;
  busy(true);
  try {
    await signIn(o);
    if (my !== session) return;
    const numbers = await o.accountNumbers();
    if (my !== session) return;
    if (!numbers.length) throw new Error(`This sign-in has no ${o.supplier.name} accounts.`);
    signedIn('');
    const number = await pickAccount(numbers);
    persist({ account: number });
    status('Reading your account…');
    const acc = await o.accountInfo(number);
    if (my !== session) return;
    const info = { ...describeAccount(number, acc), supplier: o.supplier.id };
    if (!info.import) throw new Error('No electricity import meter on this account.');
    // Kraken's billing trigger, if the account has one, is a source for the billing day (design §5.2).
    const trigger = await o.billingTrigger(number).catch(() => null);
    if (my !== session) return;
    info.billing = chooseBilling({ userDay: remembered()?.billingDays?.[number] ?? null, info, trigger });
    $('who').textContent = `${o.supplier.name} ${number}`;
    busy(false);
    await start(o, info);
  } catch (e) {
    if (my !== session) return;
    resetPage();
    showError(e.message || String(e));
  } finally {
    if (my === session) busy(false);
  }
}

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
  keep = $('remember').checked;
  // not remembering: nothing from an earlier remembered visit stays on this device
  if (!keep) forgetDevice();
  const supplier = chosen();
  if (byPassword) {
    const email = $('email').value;
    let password = $('password').value;
    $('password').value = '';
    // the closure lives as long as the load: it lets go of the password once it is sent
    signInAndLoad(supplier, (o) => { const p = password; password = null; return o.signInWithPassword(email, p); });
  } else {
    const key = $('key').value;
    $('key').value = '';
    signInAndLoad(supplier, (o) => o.signInWithKey(key));
  }
});

$('demo').addEventListener('click', async () => {
  showError('');
  session++;                      // abandons a sign-in still running
  keep = false;
  const o = new DemoOctopus();
  octo = o;
  signedIn('Demo account (made-up figures)');
  await start(o, demoAccountInfo());
});

$('forget').addEventListener('click', signOut);
$('more').addEventListener('click', async () => {
  // the month just older than those shown, alone first: when Octopus has nothing there, it stops
  // without asking for eleven more empty months (and trimEmptyTail hides the one it asked)
  const next = monthsToLoad(monthsWanted + 1);
  monthsWanted += 12;
  if (await loadMonths(next, true)) await loadMonths(monthsToLoad(monthsWanted), true);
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

// A remembered device signs in with its refresh token.
const saved = remembered();
if (saved?.rt && (!saved.rtExp || saved.rtExp * 1000 > Date.now())) {
  keep = true;
  $('remember').checked = true;
  // a sign-in remembered before EDF has no supplier: it was Octopus's
  signInAndLoad(supplierOf(saved.supplier).id, (o) => o.signInWithRefreshToken(saved.rt));
} else if (saved) {
  forgetDevice();                 // the remembered sign-in has expired: forget its cache with it
}

