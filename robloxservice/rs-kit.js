// robloxservice.com: what the tools share. The home page and each tool load it as a module.
//   - the Roblox connections: each tool has its own Open Cloud API key + account or group (TOOLS below), so every key
//     only carries the permissions its tool needs. Each tool asks for its own key on its own page (#key), and only
//     once the visitor is signed in with Google (accountBar, keyForm).
//     The Audio Converter's stays where it always was (localStorage ac.key / ac.cfg); the others are rs.key.<tool> /
//     rs.cfg.<tool>. With "Remember" off, the key lives in sessionStorage (this tab only) instead. Remembered keys are
//     also saved, encrypted, with the Google account (rs-sync.js) and leave this browser when the visitor signs out.
//   - the Google sign-in (/api/auth/*): the tools that use a Roblox key need it, and plans (robloxservice.com/plans/) belong to it
//   - Roblox calls through the Worker (/api/roblox/*), because browsers can't call apis.roblox.com directly
//   - the three cards at the top of each of those tools (Google, its Roblox key, the plan), the key form, and the game picker
// The key is sent with /api/roblox calls, which the Worker passes on to Roblox without logging it.
// Everything else the tools remember (accounts, games, history) is also kept with the Google account: rs-sync.js.

import { touched, startSync, signedOut, onSynced } from '/rs-sync.js';
export { onSynced };

export const $ = (s, root = document) => root.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// every storage access can throw (private mode, blocked storage)
const box = (area) => ({
  get(k, d) { try { const v = area().getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { area().setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { area().removeItem(k); } catch {} },
});
const local = box(() => localStorage);
// what's saved here also goes to the signed-in Google account, except the Roblox keys (rs-sync.js decides)
export const store = {
  get: local.get,
  set(k, v) { local.set(k, v); touched(k); },
  del(k) { local.del(k); touched(k); },
};
const tab = box(() => sessionStorage);

// ---------- changes: the page re-renders when the login or the connection changes (also from another tab) ----------
const subs = new Set();
export const onChange = (fn) => { subs.add(fn); return fn; };
function changed() {
  subs.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  dispatchEvent(new Event('rs-account'));   // the header's Account dot (rs-nav.js)
}
addEventListener('storage', (e) => { if (e.key && /^(ac\.key|ac\.cfg|rs\.key\.|rs\.cfg\.)/.test(e.key)) changed(); });
onSynced(() => changed());   // an account or key slot from another device: re-render

// ---------- the tools, each with its own key ----------
// needs: the API key permissions, shown next to the tool's key form
const forGame = (what) => `<p style="margin:0 0 .6rem">${what} for the game you pick.</p>`;
export const TOOLS = [
  { id: 'audio', name: 'Audio Converter', short: 'Audio', path: '/roblox-audio-converter/',
    needs: '<ul><li><code>asset</code> &rarr; Read, Write</li></ul>' },
  { id: 'images', name: 'Bulk Image Uploader', short: 'Images', path: '/roblox-bulk-image-uploader/',
    needs: '<ul><li><code>asset</code> &rarr; Read, Write</li></ul>' },
  { id: 'clothing', name: 'Clothing Previewer', short: 'Clothing', path: '/roblox-clothing-previewer/',
    needs: '<ul><li><code>asset</code> &rarr; Read, Write</li></ul>' },
  { id: 'speech', name: 'Text to Speech', short: 'Speech', path: '/roblox-text-to-speech/', game: true,
    needs: '<ul><li><code>universe</code> &rarr; Write</li><li><code>asset</code> &rarr; Read, Write</li></ul>' + forGame('<code>universe</code>') },
  { id: 'passes', name: 'Game Pass Creator', short: 'Game passes', path: '/roblox-game-pass-creator/', game: true,
    needs: '<ul><li><code>game-pass</code> &rarr; Read, Write (for game passes)</li><li><code>developer-product</code> &rarr; Read, Write (for developer products)</li></ul>' + forGame('Both') },
  { id: 'datastore', name: 'Data Store Editor', short: 'Data stores', path: '/roblox-datastore-editor/', game: true,
    needs: '<ul><li><code>universe-datastores.control</code> &rarr; List</li><li><code>universe-datastores.objects</code> &rarr; List, Read, Update, Delete</li><li><code>universe-datastores.versions</code> &rarr; List, Read (for Versions)</li></ul>' + forGame('All') },
  { id: 'servers', name: 'Server Control', short: 'Servers', path: '/roblox-server-control/', game: true,
    needs: '<ul><li><code>universe-messaging-service</code> &rarr; Publish (for announcements)</li><li><code>universe</code> &rarr; Write (for restarts)</li></ul>' + forGame('Both') },
];
export const toolInfo = (id) => TOOLS.find((t) => t.id === id) || null;
// the tool this page is ('' on the home page and the free tools)
export const currentTool = (TOOLS.find((t) => location.pathname.startsWith(t.path.slice(0, -1))) || {}).id || '';
// where a tool's key is added: the cards at the top of its own page
export const keyLink = (tool = currentTool) => (toolInfo(tool) || TOOLS[0]).path + '#key';

// ---------- Roblox connection, per tool ----------
const slot = (tool) => tool === 'audio'
  ? { key: 'ac.key', cfg: 'ac.cfg', tab: 'rs.key' }
  : { key: 'rs.key.' + tool, cfg: 'rs.cfg.' + tool, tab: 'rs.key.' + tool };
export const apiKey = (tool = currentTool) => (tool ? store.get(slot(tool).key, '') || tab.get(slot(tool).tab, '') : '');
export const account = (tool = currentTool) => (tool && store.get(slot(tool).cfg, null)) || { creatorType: 'user', creatorId: '' };
export const connected = (tool = currentTool) => Boolean(apiKey(tool) && account(tool).creatorId);
export const remembered = (tool = currentTool) => Boolean(tool && store.get(slot(tool).key, ''));
export function saveConnection({ tool = currentTool, key, creatorType, creatorId, remember }) {
  const s = slot(tool), k = key || apiKey(tool);
  store.set(s.cfg, { creatorType, creatorId });
  if (remember) { store.set(s.key, k); tab.del(s.tab); } else { store.del(s.key); tab.set(s.tab, k); }
  changed();
}
export function forgetKey(tool = currentTool) { const s = slot(tool); store.del(s.key); tab.del(s.tab); changed(); }

// ---------- Roblox through the Worker ----------
export async function roblox(path, { method = 'GET', body, headers = {}, key = true } = {}) {
  const h = { ...headers };
  if (key) {
    const k = apiKey();
    if (!k) throw new Error("Add this tool's Roblox key first (top of the page).");
    h['X-Roblox-Key'] = k;
  }
  let r;
  try { r = await fetch('/api/roblox/' + path, { method, body, headers: h }); }
  catch { throw new Error("Couldn't reach robloxservice.com. Check your internet and try again."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error || 'Roblox error ' + r.status);
    Object.assign(e, { status: r.status, needLogin: Boolean(data.needLogin), needPlan: Boolean(data.needPlan) });
    if (e.needLogin || e.needPlan) refreshMe();
    throw e;
  }
  // something was made: the free uses left may have changed
  if (method !== 'GET') refreshMeSoon();
  return data;
}
let meTimer = 0;
const refreshMeSoon = () => { clearTimeout(meTimer); meTimer = setTimeout(refreshMe, 1200); };
export const sendJson = (path, method, data) =>
  roblox(path, { method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } });

// "username", a user / group ID, or a profile / group link -> the ID
export async function resolveCreator(text, type) {
  const kind = type === 'group' ? 'group' : 'user';
  text = String(text || '').trim();
  if (!text) throw new Error(kind === 'group' ? 'Enter the group ID.' : 'Enter your username or user ID.');
  if (/^\d+$/.test(text)) return text;
  const m = text.match(/\/(?:users|groups|communities)\/(\d+)/);
  if (m) return m[1];
  if (kind === 'user' && /^@?\w{3,20}$/.test(text)) {
    // a public lookup: no key needed (the key may not be saved yet)
    const r = await roblox('user', {
      key: false, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: text.replace(/^@/, '') }),
    });
    return String(r.id);
  }
  throw new Error(kind === 'group' ? 'Use the number from the group page link.' : "That doesn't look like a username or user ID.");
}

// the connected account's name and headshot (public data), kept for a day; shared with the Audio Converter
const profiles = store.get('ac.profiles', {});
const profileLoading = new Set();
export function robloxProfile(tool = currentTool) {
  const a = account(tool);
  if (!a.creatorId) return null;
  const k = a.creatorType + ':' + a.creatorId, p = profiles[k];
  if (p && Date.now() - p.at < 86400000) return p;
  if (!profileLoading.has(k)) {
    profileLoading.add(k);
    roblox(`profile?type=${encodeURIComponent(a.creatorType)}&id=${encodeURIComponent(a.creatorId)}`, { key: false })
      .then((d) => { if (d.name) { profiles[k] = { ...d, at: Date.now() }; store.set('ac.profiles', profiles); changed(); } })
      .catch(() => {})
      .finally(() => profileLoading.delete(k));
  }
  return p || null;
}
export function robloxName(tool = currentTool) {
  const a = account(tool), p = robloxProfile(tool);
  return (p && p.name) || (a.creatorType === 'group' ? 'Group ' : 'User ') + a.creatorId;
}

// ---------- Google sign-in ----------
let me = { user: null, plan: null, ready: true, loaded: false };
let mePromise = null;
export const currentMe = () => me;
export function refreshMe() {
  mePromise = fetch('/api/auth/me', { cache: 'no-store' })
    .then((r) => r.json())
    .catch(() => ({ user: null, ready: true }))
    .then((d) => { me = { plan: null, ...d, loaded: true }; changed(); if (me.user) startSync(); return me; });
  return mePromise;
}
export const loadMe = () => mePromise || refreshMe();
// Google sends the visitor back to this page (see safeNext in worker/index.js)
export const login = () => { location.href = '/api/auth/google?next=' + encodeURIComponent(location.pathname); };
export async function logout() {
  try { await fetch('/api/auth/logout', { method: 'POST' }); } catch {}
  signedOut();   // the Roblox keys leave this browser; the next sign-in brings them back
  TOOLS.forEach((t) => tab.del(slot(t).tab));
  me = { user: null, plan: null, ready: me.ready, loaded: true };
  changed();
  toast('Signed out');
}
// the Google account's picture, or a letter on a grey square when it has none
export const avatarOf = (u) => (u && u.picture) || 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' fill='#2a2a31'/><text x='32' y='42' font-family='Arial,sans-serif' font-size='30' font-weight='700' fill='#e9e9ee' text-anchor='middle'>${String((u && u.name) || '?').trim().charAt(0).toUpperCase().replace(/[<&>'"]/g, '')}</text></svg>`);

// ---------- plans ----------
// A plan (robloxservice.com/plans/: a week, a month or a year) unlocks every tool with no limits. Without one, these tools are limited;
// the server checks it (FREE and PLAN_ONLY in worker/index.js), this only says so on the page.
export const PLAN_LINK = '/plans/';
export const PLAN_RULES = {
  audio: { short: '2 free uploads' },
  images: { free: 'images', short: '1 free bulk upload a week' },
  speech: { free: 'speech', noun: 'voice lines', short: '2 free a day' },
  passes: { free: 'passes', noun: 'passes or products', short: '2 free a day' },
  datastore: { planOnly: true, short: 'Subscribers only' },
  servers: { planOnly: true, short: 'Subscribers only' },
};
export const hasPlan = () => Boolean(me.plan && me.plan.active);
const planDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const resetTime = (iso, per) => new Date(iso).toLocaleString(undefined, per === 'week'
  ? { weekday: 'long', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' });
// one line about this tool's plan or free uses (HTML), or '' when there's nothing to say
export function planLine(tool = currentTool) {
  const rule = PLAN_RULES[tool], p = me.plan;
  if (!rule || !me.user || !p) return '';
  if (p.active) return `<b class="rt-plan-on">Plan active</b> No limits on any tool until ${esc(planDate(p.until))}.`;
  const get = `<a href="${PLAN_LINK}">Get a plan</a> for unlimited.`;
  const u = rule.free && p.tools && p.tools[rule.free];
  if (!u) return '';
  if (rule.free === 'images') {
    if (u.open) return `<b>Your free bulk upload is open</b> until ${esc(resetTime(u.open))}. Upload everything before then. ${get}`;
    if (u.left) return `<b>1 free bulk upload a week.</b> Once the first image goes up, you have ${u.minutes} minutes to upload the rest. ${get}`;
    return `<b>You've used this week's free bulk upload.</b> The next one opens ${esc(resetTime(u.resetAt, 'week'))}. ${get}`;
  }
  return `<b>${u.left} of ${u.limit} free ${esc(rule.noun)} left today.</b> ${u.left ? 'Resets' : 'More'} at ${esc(resetTime(u.resetAt))}. ${get}`;
}

// why a tool can't run yet: 'login' (Google), 'plan' (a subscribers-only tool), 'roblox' (no key / account), or '' when it can
export function blocker() {
  if (me.loaded && me.ready && !me.user) return 'login';
  if (me.loaded && me.ready && me.user && (PLAN_RULES[currentTool] || {}).planOnly && !hasPlan()) return 'plan';
  if (!connected()) return 'roblox';
  return '';
}
export const blockerText = (b) => b === 'login' ? 'Sign in with Google first (top of the page).'
  : b === 'plan' ? 'This tool is for subscribers. Get a plan first (top of the page).'
  : b === 'roblox' ? "Add this tool's Roblox key first (top of the page)." : '';
// under the cards: a note when a subscribers-only tool has no plan, and the Bulk Image Uploader's weekly upload window.
// Signing in and the Roblox key are on the cards themselves (accountBar).
export function blockedNotice(el) {
  const line = document.createElement('p');
  line.className = 'rt-planline';
  el.after(line);
  const render = () => {
    const b = blocker();
    el.hidden = b !== 'plan';
    el.innerHTML = b === 'plan' ? `<span>The ${esc((toolInfo(currentTool) || {}).name || 'tool')} is for subscribers. A plan unlocks every tool with no limits.</span><a class="rt-pill" href="${PLAN_LINK}">Get a plan</a>` : '';
    const text = b === 'login' || b === 'plan' || currentTool !== 'images' || hasPlan() ? '' : planLine();
    line.hidden = !text;
    line.innerHTML = text;
  };
  onChange(render);
  render();
}
// a thrown error as a sentence for the page
export const explain = (e) => (e && e.needLogin ? 'Sign in with Google first (top of the page).' : (e && e.message) || 'Something went wrong.');

// ---------- small things ----------
// Google Analytics (through the page's Google Tag Manager container): something worth counting happened, e.g.
// track('audio_upload'). Only the event's name and small numbers go: never a key, an email, a name or an ID.
// The page's head defines gtag; without it (blocked by the browser) nothing is sent.
export function track(name, params = {}) {
  try { if (typeof window.gtag === 'function') window.gtag('event', name, params); } catch { /* never break the page over it */ }
}
export function toast(msg) {
  let t = document.getElementById('rsToast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'rsToast'; t.className = 'rt-toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite');
    document.body.append(t);
  }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3200);
}
export async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(what); } catch { toast("Couldn't copy. Select it and copy by hand."); }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// back from Google: say how it went and tidy the address bar
{
  const q = new URLSearchParams(location.search).get('login');
  if (q) {
    toast(q === 'ok' ? 'Signed in with Google' : q === 'cancelled' ? 'Sign-in cancelled' : "Google sign-in didn't work. Try again.");
    if (q === 'ok') track('login', { method: 'Google' });   // Google Analytics' own name for a sign-in
    history.replaceState(null, '', location.pathname + location.hash);
  }
}

// ---------- uploads and Roblox's background jobs ----------
// Roblox answers uploads and generated speech with an Operation; ask until it's done (up to `seconds`)
export async function waitFor(op, seconds = 120) {
  for (let i = 0; i < seconds / 2 && !op.done; i++) {
    await sleep(2000);
    const id = op.operationId || String(op.path || '').split('/').pop();
    op = await roblox('operation?id=' + encodeURIComponent(id));
  }
  if (!op.done) throw new Error('Roblox is still working on it. Check your Creator Dashboard in a minute.');
  if (op.error) throw new Error('Roblox turned it down: ' + (op.error.message || JSON.stringify(op.error)));
  return op.response || {};
}
// a picture -> an Image (or Decal) asset on the connected account; returns its asset ID
export async function uploadImage(blob, { name = 'Image', type = 'Image', description = 'Uploaded with robloxservice.com' } = {}) {
  const a = account();
  const creator = a.creatorType === 'group' ? { groupId: a.creatorId } : { userId: a.creatorId };
  const fd = new FormData();
  fd.append('request', JSON.stringify({
    assetType: type, displayName: String(name).slice(0, 50) || 'Image', description, creationContext: { creator },
  }));
  fd.append('fileContent', blob, 'image');
  return assetIdOf(await waitFor(await roblox('upload', { method: 'POST', body: fd })));
}
// a finished Operation's asset: { assetId } or { path: "assets/123" }
export function assetIdOf(res) {
  const id = (res && res.assetId) || (String((res && res.path) || '').match(/assets\/(\d+)/) || [])[1];
  if (!id) throw new Error('Roblox finished without an asset ID. Check your Creator Dashboard.');
  return String(id);
}

// ---------- the cards at the top of each tool that uses a Roblox key ----------
// Google (sign in / out), this tool's own Roblox key, and the plan. The key form opens under them, and only once the
// visitor is signed in: by itself while this tool has no key, or from the Roblox card's button.
const G_LOGO = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const RBX_LOGO = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.2 2.5l15.3 3.7-3.7 15.3L2.5 17.8 6.2 2.5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><rect x="10" y="10" width="4" height="4" transform="rotate(14 12 12)" fill="currentColor"/></svg>';
const CROWN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8l4.5 3.5L12 5l4.5 6.5L21 8l-2 10H5L3 8z"/><path d="M5 21h14"/></svg>';
const tile = (k, cls, ico, btn) => `<div class="rs-tile ${cls}"><span class="rs-tile-ico ${cls}">${ico}</span>
  <span class="rs-tile-txt"><span class="rs-tile-k">${k}</span><b class="rs-tile-v">&hellip;</b><span class="rs-tile-s"></span></span>${btn}</div>`;

// what's left of this tool's free uses, in a few words (the Plan card)
function freeWords(rule, p) {
  // the Audio Converter's free uploads are counted on the plan itself
  if (rule === PLAN_RULES.audio && p && typeof p.left === 'number') return p.left > 0 ? `${p.left} free upload${p.left === 1 ? '' : 's'} left` : 'Free uploads used';
  const u = rule.free && p && p.tools && p.tools[rule.free];
  if (!u) return rule.short || '';
  if (rule.free === 'images') return u.open ? 'Free bulk upload open now' : u.left ? '1 free bulk upload this week' : "This week's free upload is used";
  return `${u.left} of ${u.limit} free left today`;
}

export function accountBar(el) {
  const t = toolInfo(currentTool), rule = PLAN_RULES[currentTool] || {};
  el.className = 'rt-acct';
  el.innerHTML = `<div class="rs-tiles" id="key">
      ${tile('Google', 'google', '<img alt="" referrerpolicy="no-referrer" hidden>' + G_LOGO, '<button type="button" class="rt-pill" hidden></button>')}
      ${tile('Roblox key', 'roblox', '<img alt="" hidden>' + RBX_LOGO, '<button type="button" class="rt-pill" hidden></button>')}
      ${tile('Plan', 'plan', CROWN, `<a class="rt-pill" href="${PLAN_LINK}">Get a plan</a>`)}
    </div>
    <div class="rs-keycard" hidden></div>`;
  const [g, r, pl] = el.querySelectorAll('.rs-tile');
  const card = $('.rs-keycard', el), form = keyForm(card, { onSaved: () => { open = false; paint(); } });
  let open = false, closed = false;   // closed: the visitor closed the form that opened by itself (until they open it again)
  const set = (tileEl, v, s) => { $('.rs-tile-v', tileEl).textContent = v; $('.rs-tile-s', tileEl).textContent = s; };
  const showing = () => Boolean(me.user) && (open || (blocker() === 'roblox' && !closed));
  function paint() {
    const u = me.user, p = me.plan, active = Boolean(u && p && p.active), on = Boolean(u) && connected();
    // Google
    set(g, u ? u.name : !me.loaded ? '…' : me.ready ? 'Not signed in' : 'Coming soon', u ? u.email : `Needed for the ${t.name}`);
    const gb = $('button', g), gi = $('img', g);
    gb.hidden = !me.loaded || (!u && !me.ready);
    gb.textContent = u ? 'Sign out' : 'Sign in';
    gi.hidden = !u;
    if (u && gi.getAttribute('src') !== avatarOf(u)) gi.src = avatarOf(u);
    g.classList.toggle('on', Boolean(u));
    // this tool's Roblox key: only asked for once signed in
    const prof = on ? robloxProfile() : null;
    set(r, !me.loaded ? '…' : !u ? 'Sign in first' : on ? robloxName() : 'No key yet',
      !u ? 'Added here once signed in' : on ? (remembered() ? 'Saved to your account' : 'This tab only') : `Only used by the ${t.name}`);
    const rb = $('button', r), ri = $('img', r);
    rb.hidden = !u;
    rb.textContent = showing() ? 'Close' : on ? 'Change' : 'Add key';
    ri.hidden = !(prof && prof.avatar);
    if (prof && prof.avatar && ri.getAttribute('src') !== prof.avatar) ri.src = prof.avatar;
    r.classList.toggle('on', on);
    // the plan
    set(pl, !me.loaded ? '…' : active ? 'Active' : rule.planOnly ? 'Subscribers only' : 'Free',
      active ? 'Every tool, until ' + planDate(p.until) : rule.planOnly ? 'A plan unlocks this tool' : freeWords(rule, u && p));
    $('a', pl).textContent = active ? 'Extend' : 'Get a plan';
    pl.classList.toggle('on', active);
    // the key form
    const was = !card.hidden;
    card.hidden = !showing();
    if (!card.hidden && !was) form.fill();
  }
  $('button', g).onclick = () => (me.user ? logout() : login());
  // open the key form (the Roblox key card's button, and the page's own "Connect Roblox" links)
  const openKey = () => {
    if (!me.user) return;
    open = true; closed = false; paint();
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    form.focus();
  };
  $('button', r).onclick = () => {
    if (showing()) { open = false; closed = true; paint(); return; }
    openKey();
  };
  // the cards light up where the pointer is (like the home page's tool cards)
  el.querySelectorAll('.rs-tile').forEach((x) => x.addEventListener('pointermove', (e) => {
    const b = x.getBoundingClientRect();
    x.style.setProperty('--mx', (e.clientX - b.left) + 'px');
    x.style.setProperty('--my', (e.clientY - b.top) + 'px');
  }));
  onChange(paint);
  paint();
  loadMe();
  return { openKey };
}

// one tool's Roblox key: account or group, the API key, and how to make it. Used under the cards above, and by the
// Clothing Previewer when its Upload to Roblox button needs a key (compact: one column).
export function keyForm(host, { compact = false, onSaved = null } = {}) {
  const tool = currentTool, t = toolInfo(tool);
  host.classList.add('rt-card', 'rs-keys');
  host.innerHTML = `<form class="rs-keypanel${compact ? ' one' : ''}" novalidate autocomplete="off">
      <div class="rs-keyform">
        <div class="rs-keytitle"><b>Roblox key for the ${esc(t.name)}</b></div>
        <p class="rs-keystate"></p>
        <span class="rt-label">Account <em>(${t.game ? 'whose games to list' : 'where uploads go'})</em></span>
        <div class="rt-seg" role="radiogroup" aria-label="Account type">
          <button type="button" data-v="user" role="radio">Personal account</button>
          <button type="button" data-v="group" role="radio">Group</button>
        </div>
        <label class="rt-field"><span data-lbl>Username or user ID</span><input type="text" name="creator" autocomplete="off" spellcheck="false"></label>
        <label class="rt-field"><span>API key <em data-hint></em></span><input type="password" name="key" placeholder="paste to set or replace" autocomplete="off"></label>
        <label class="rt-check"><input type="checkbox" name="remember"> Remember (saved to my Google account)</label>
        <p class="rt-msg" role="status"></p>
        <div class="rt-actions">
          <button type="button" class="rt-btn" data-forget hidden>Forget key</button>
          <span class="rt-spacer"></span>
          <button type="submit" class="rt-btn solid">Save key</button>
        </div>
      </div>
      <div class="rs-keyhelp">
        <h3>Making this key</h3>
        <ol class="rs-guide">
          <li>Open <a href="https://create.roblox.com/dashboard/credentials" target="_blank" rel="noopener">Creator Hub &rarr; Credentials</a> and press Create API key. Name it after this tool so you can tell them apart.</li>
          <li>Add just these API systems:<div class="rt-needs-list">${t.needs}</div></li>
          <li>Under Accepted IP Addresses, add <code>0.0.0.0/0</code>. The requests come from robloxservice.com's server, not your PC, so this part is needed.</li>
          <li>Save it, copy the key and paste it here.</li>
        </ol>
        <p class="rt-small">For a group, make the key from the group's page in Creator Hub. You need permission to upload or edit games there.</p>
      </div>
    </form>`;
  const form = $('form', host), msg = $('.rt-msg', form), creator = $('[name=creator]', form);
  const keyIn = $('[name=key]', form), remember = $('[name=remember]', form), save = $('[type=submit]', form);
  let type = 'user';
  const say = (text, kind = '') => { msg.textContent = text; msg.className = 'rt-msg' + (kind ? ' ' + kind : ''); };
  function syncType() {
    const grp = type === 'group';
    $('[data-lbl]', form).textContent = grp ? 'Group ID' : 'Username or user ID';
    creator.placeholder = grp ? 'group ID or group link' : 'username, ID or profile link';
    form.querySelectorAll('.rt-seg button').forEach((b) => {
      const on = b.dataset.v === type;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }
  form.querySelectorAll('.rt-seg button').forEach((b) => { b.onclick = () => { type = b.dataset.v; syncType(); }; });
  // "Connected as ..." (the name shows up once Roblox answers)
  function state() {
    const st = $('.rs-keystate', form), on = connected(tool);
    st.classList.toggle('on', on);
    st.textContent = on ? 'Connected as ' + robloxName(tool) + (remembered(tool) ? ' · remembered on this device' : ' · this tab only') : 'No key yet';
  }
  function fill() {
    const k = apiKey(tool), a = account(tool);
    type = a.creatorType === 'group' ? 'group' : 'user';
    keyIn.value = '';
    $('[data-hint]', form).textContent = k ? '(saved, ends in ' + k.slice(-4) + ')' : '';
    creator.value = a.creatorId || '';
    remember.checked = remembered(tool) || !k;
    $('[data-forget]', form).hidden = !k;
    syncType();
    state();
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    say('');
    const key = keyIn.value.trim();
    if (!key && !apiKey(tool)) { say('Paste the API key for this tool.', 'err'); keyIn.focus(); return; }
    save.disabled = true;
    try {
      const id = await resolveCreator(creator.value, type);
      saveConnection({ tool, key, creatorType: type, creatorId: id, remember: remember.checked });
      fill();
      say(`Saved. The ${t.name} will use this key.`, 'ok');
      toast(t.short + ' key saved');
      track('roblox_key_added', { tool });
      if (onSaved) onSaved();
    } catch (ex) {
      say(ex.message, 'err');
    } finally { save.disabled = false; }
  };
  $('[data-forget]', form).onclick = () => { forgetKey(tool); fill(); say('Key removed.'); };
  onChange(state);
  // the account or group from the Google account (saved on another device) arrived after the form opened: put it in,
  // unless something is already typed
  onSynced((names) => { if ((names.includes(slot(tool).cfg) || names.includes(slot(tool).key)) && !keyIn.value) fill(); });
  fill();
  return { fill, focus: () => (creator.value ? keyIn : creator).focus({ preventScroll: true }) };
}

// ---------- game picker: which game (universe) a tool works on ----------
// Roblox's game APIs (speech, passes, data stores, servers) are per game, so the tools need one. The public games of the
// account or group connected for this tool are listed to click (one game is picked by itself); a link or place ID covers
// private games. Each tool remembers its own last game (rs.game.<tool>), since each tool's key can be for a different game.
export async function lookupGame(text) {
  const t = String(text || '').trim();
  const m = t.match(/games\/(\d{1,20})/) || t.match(/^(\d{1,20})$/);
  if (!m) throw new Error('Paste the game link (roblox.com/games/...) or its place ID.');
  let r;
  try { r = await fetch('/api/experience?placeId=' + m[1]); } catch { throw new Error("Couldn't reach robloxservice.com."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.universeId) throw new Error(d.error || "Couldn't find that game.");
  return { placeId: String(d.placeId || m[1]), universeId: String(d.universeId), name: d.name || 'Place ' + m[1], icon: d.icon || '' };
}
const gameLists = {};   // "user:123" -> Promise of that creator's public games
export function creatorGames() {
  const a = account();
  if (!a.creatorId) return Promise.resolve([]);
  const k = a.creatorType + ':' + a.creatorId;
  gameLists[k] = gameLists[k] || roblox(`games?type=${encodeURIComponent(a.creatorType)}&id=${encodeURIComponent(a.creatorId)}`, { key: false })
    .then((d) => d.games || [])
    .catch((e) => { delete gameLists[k]; throw e; });
  return gameLists[k];
}
export function gamePicker(el, onPick) {
  el.classList.add('rt-picker');
  el.innerHTML = `
    <div class="rt-chooser">
      <span class="rt-label">Your game</span>
      <div class="rt-games"></div>
      <form class="rt-game-form" novalidate>
        <div class="rt-row">
          <input type="text" inputmode="url" autocomplete="off" spellcheck="false" aria-label="Game link or place ID" placeholder="Not listed? Paste the game link or place ID">
          <button type="submit" class="rt-btn">Use this game</button>
        </div>
        <p class="rt-msg" role="status"></p>
      </form>
    </div>
    <div class="rt-game" hidden>
      <img alt="" width="56" height="56">
      <div><em>Game</em><b></b><span></span></div>
      <button type="button" class="rt-btn">Change</button>
    </div>`;
  const chooser = $('.rt-chooser', el), list = $('.rt-games', el), form = $('form', el), card = $('.rt-game', el);
  const msg = $('.rt-msg', el), input = $('input', el);
  let current = null, games = [];
  const gameKey = 'rs.game.' + currentTool;
  const pick = (g) => { store.set(gameKey, g); show(g); };
  const show = (g) => {
    current = g;
    chooser.hidden = Boolean(g); card.hidden = !g;
    if (g) {
      const img = $('img', card);
      img.hidden = !g.icon; if (g.icon) img.src = g.icon;
      $('b', card).textContent = g.name;
      $('span', card).textContent = 'Place ' + g.placeId + ' · Universe ' + g.universeId;
    } else loadList();
    onPick(g);
  };
  async function loadList(auto = false) {
    if (!connected()) {
      list.innerHTML = me.user
        ? `<p class="rt-small"><a href="#key">Add this tool's Roblox key</a> at the top of the page, and your games show up here.</p>`
        : `<p class="rt-small">Sign in and <a href="#key">add this tool's Roblox key</a> at the top of the page, and your games show up here.</p>`;
      return;
    }
    list.innerHTML = '<p class="rt-small">Loading your games…</p>';
    try { games = await creatorGames(); }
    catch { list.innerHTML = '<p class="rt-small">Couldn\'t load your games. Paste the link below instead.</p>'; return; }
    if (current) return;
    if (auto && games.length === 1) { pick(games[0]); return; }   // only one game: no need to ask
    list.innerHTML = games.length
      ? games.map((g, i) => `<button type="button" data-i="${i}">${g.icon ? `<img src="${esc(g.icon)}" alt="">` : '<i></i>'}<span>${esc(g.name)}</span></button>`).join('')
      : '<p class="rt-small">No public games on this account yet. Paste your game\'s link or place ID below.</p>';
  }
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b && games[b.dataset.i]) pick(games[b.dataset.i]);
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    msg.textContent = ''; msg.className = 'rt-msg';
    const btn = $('button', form); btn.disabled = true;
    try { pick(await lookupGame(input.value)); input.value = ''; }
    catch (ex) { msg.textContent = ex.message; msg.classList.add('err'); }
    finally { btn.disabled = false; }
  };
  $('button', card).onclick = () => show(null);
  // a different account connected (here or in another tab): offer its games
  let who = account().creatorType + ':' + account().creatorId;
  onChange(() => {
    const now = account().creatorType + ':' + account().creatorId;
    if (now !== who) { who = now; if (!current) loadList(true); }
  });
  // the game picked on another device, once the account's copy is in
  onSynced((names) => { if (names.includes(gameKey)) { const g = store.get(gameKey, null); if (g || current) show(g); } });
  const saved = store.get(gameKey, null);
  if (saved) show(saved);
  else { current = null; chooser.hidden = false; card.hidden = true; onPick(null); loadList(true); }
  return { get: () => current };
}
