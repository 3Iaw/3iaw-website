// robloxservice.com: each tool's settings, history and Roblox key are kept with the visitor's Google account
// (/api/me/data in worker/index.js), so signing in on another device, or after clearing the browser, brings them back.
// Plans and orders already belong to the account on the server; this is everything else the tools remember:
//   each tool's Roblox API key when "Remember" is ticked (ac.key, rs.key.<tool>; the server keeps them encrypted) and
//   the account or group it's for (ac.cfg, rs.cfg.<tool>), the game picked in each tool (rs.game.<tool>), the Audio
//   Converter's conversions (ac.jobs), the voice lines and image uploads made (tts.done, bi.done) and a few choices
//   (tts.prefs, sc.topic). A key kept for "this tab only" (sessionStorage) is never sent.
// Signing out takes the keys off this browser (signedOut); they come back with the next sign-in.
// rs-kit.js and assets/audio.js call touched() after saving one of these, and startSync() once the visitor is signed in:
//   - a change made here is sent to the account a moment later
//   - on each page load the account's copy comes in, unless this browser changed the same thing since (then this one wins)
//   - the first time an account signs in here, what this browser already has is kept for it; history lists are merged
//   - signed in as a different account than last time here: that account's copy replaces this browser's
const NAMES = /^(ac\.cfg|ac\.jobs|tts\.done|tts\.prefs|bi\.done|sc\.topic|rs\.cfg\.[a-z]+|rs\.game\.[a-z]+|ac\.key|rs\.key\.[a-z]+)$/;
const KEYS = /^(ac\.key|rs\.key\.[a-z]+)$/;
const META = 'rs.sync';   // { owner: which account this browser's copy belongs to, seen: { name: account's time }, dirty: { name: 1 } }
const LISTS = { 'ac.jobs': 100, 'tts.done': 100, 'bi.done': 300 };   // history lists and how long each may get

const get = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const del = (k) => { try { localStorage.removeItem(k); } catch {} };
function load() {
  const m = get(META, null);
  return m && typeof m === 'object' ? { owner: m.owner || '', seen: m.seen || {}, dirty: m.dirty || {} } : { owner: '', seen: {}, dirty: {} };
}
const save = (m) => set(META, m);
function localNames() {
  const out = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (NAMES.test(k)) out.push(k); } } catch {}
  return out;
}
// two copies of a history list as one: each entry once (by its id), newest first
function mergeList(name, a, b) {
  const seen = new Set(), out = [];
  for (const e of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    const k = e && typeof e === 'object' ? String(e.id ?? JSON.stringify(e)) : JSON.stringify(e);
    if (seen.has(k)) continue;
    seen.add(k); out.push(e);
  }
  const t = (e) => Number((e && (e.createdAt || e.at)) || 0);
  return out.sort((x, y) => t(y) - t(x)).slice(0, LISTS[name]);
}

let on = false, timer = 0, started = null;
const subs = new Set();
// fn(names) runs after the account's copy changed some of these in this browser, so the page can show them
export const onSynced = (fn) => { subs.add(fn); return fn; };

// after saving or removing one of NAMES in localStorage
export function touched(name) {
  if (!NAMES.test(name)) return;
  const m = load();
  m.dirty[name] = 1;
  save(m);
  if (on) { clearTimeout(timer); timer = setTimeout(push, 1200); }
}

async function push() {
  const names = Object.keys(load().dirty).filter((n) => NAMES.test(n));
  if (!on || !names.length) return;
  const data = {};
  names.forEach((n) => { data[n] = get(n, null); });
  try {
    const r = await fetch('/api/me/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) });
    if (!r.ok) return;
    const d = await r.json();
    const m = load();
    for (const [n, t] of Object.entries(d.at || {})) {
      m.seen[n] = t;
      // still the same as what was sent (not changed again meanwhile): nothing left to send
      if (JSON.stringify(get(n, null)) === JSON.stringify(data[n])) delete m.dirty[n];
    }
    save(m);
  } catch { /* offline: it goes with the next change or page load */ }
}

// once the page knows the visitor is signed in with Google
export function startSync() {
  if (started) return started;
  started = (async () => {
    let d;
    try {
      const r = await fetch('/api/me/data', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      d = await r.json();
    } catch { started = null; return []; }
    on = true;
    let m = load();
    const got = [];
    if (m.owner !== d.owner) {
      if (m.owner) {
        // this browser's copy is another account's: start again from this account's
        localNames().forEach((n) => { del(n); got.push(n); });
        m = { owner: d.owner, seen: {}, dirty: {} };
      } else {
        // what this browser had before signing in here: keep it for this account
        m.owner = d.owner;
        localNames().forEach((n) => { m.dirty[n] = 1; });
      }
    }
    for (const [n, e] of Object.entries(d.data || {})) {
      if (!NAMES.test(n) || !e || typeof e.at !== 'number') continue;
      if ((m.seen[n] || 0) >= e.at) continue;   // nothing new there
      if (m.dirty[n]) {
        // changed here too. Never sent from here before: put a history list together; anything else, this browser wins
        if (!m.seen[n] && LISTS[n] && Array.isArray(e.v)) { set(n, mergeList(n, get(n, []), e.v)); got.push(n); }
        continue;
      }
      if (e.v === null) del(n); else set(n, e.v);
      m.seen[n] = e.at;
      got.push(n);
    }
    // here but never sent, and the account doesn't have it (saved before the account kept this kind of thing): send it
    localNames().forEach((n) => { if (!m.seen[n] && !(d.data && d.data[n])) m.dirty[n] = 1; });
    save(m);
    push();
    const names = [...new Set(got)];
    if (names.length) subs.forEach((fn) => { try { fn(names); } catch (err) { console.error(err); } });
    return names;
  })();
  return started;
}

// signed out: stop sending, and take the Roblox keys off this browser (the account has them, and they come back with
// the next sign-in; one not sent yet stays). The rest stays, and goes to the same account when it signs in again.
export function signedOut() {
  on = false; started = null; clearTimeout(timer);
  const m = load();
  localNames().filter((n) => KEYS.test(n) && !m.dirty[n]).forEach((n) => { del(n); delete m.seen[n]; });
  save(m);
}
