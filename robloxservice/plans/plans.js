// robloxservice.com/plans/: pick a plan, pay with bKash / Nagad, and order it for the signed-in Google account.
// The server prices the order from the plan's name and keeps it waiting until the owner has checked the payment
// (planOrder / orders in worker/index.js), so nothing here can unlock a tool. This page shows where things stand:
// the account and its plan, the order form, the account's orders (they refresh until a payment is confirmed), and
// moving a plan bought with the old Discord login (POST /api/plan-claim).
import { $, esc, currentMe, loadMe, refreshMe, login, logout, avatarOf, onChange, toast, copy, track } from '/rs-kit.js';

// the same names and prices as SALE_PLANS / PLAN_PRICES in worker/index.js
const PLANS = {
  week: { name: 'Weekly Access', short: 'Weekly', bdt: 500, len: '7 days', add: '7 days' },
  month: { name: 'Monthly Access', short: 'Monthly', bdt: 2000, len: '30 days', add: '30 days' },
  year: { name: '1 Year Access', short: '1 Year', bdt: 10000, len: '365 days', add: '365 days' },
};
const PLAN_OF_ITEM = { 'All Tools: 1 Week': 'Weekly', 'All Tools: 1 Month': 'Monthly', 'All Tools: 1 Year': '1 Year', 'All Tools: 1 Day': 'Daily' };
const G_LOGO = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const TXN_RE = /^[A-Z0-9]{8,20}$/;
const PICK_KEY = 'rs.plan.pick';   // the plan picked before signing in, so it's still picked after Google sends you back

const taka = (n) => '৳' + n.toLocaleString('en-US');
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const normTxn = (v) => String(v || '').replace(/[\s-]+/g, '').toUpperCase();
const session = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
};

// old links to /plans/#day go to the weekly plan that replaced it
let pick = [location.hash.slice(1).replace(/^day$/, 'week'), session.get(PICK_KEY)].find((p) => PLANS[p]) || 'month';
let pay = 'bKash';
let orders = null;   // the signed-in account's orders, once loaded
session.set(PICK_KEY, null);

// ---------- the account, next to the heading ----------
function renderAcct() {
  const me = currentMe(), u = me.user, p = me.plan, box = $('#acct');
  if (!me.loaded) return;
  if (!u) {
    box.innerHTML = `<div class="pl-who"><span class="pl-gico">${G_LOGO.replace('<svg', '<svg width="22" height="22"')}</span>
        <div><b>${me.ready ? 'Sign in to order' : 'Google sign-in is coming soon'}</b>
        <span>${me.ready ? "Your plan is saved to your Google account, so it's there on every device." : 'Plans can be ordered as soon as it is ready.'}</span></div></div>
      <div class="pl-acct-actions"><button type="button" class="pl-gbtn" id="acctLogin"${me.ready ? '' : ' disabled'}>${G_LOGO}Sign in with Google</button></div>`;
    $('#acctLogin').onclick = () => { session.set(PICK_KEY, pick); login(); };
    return;
  }
  const active = Boolean(p && p.active);
  box.innerHTML = `<div class="pl-who"><img src="${esc(avatarOf(u))}" alt="" referrerpolicy="no-referrer">
      <div><b>${esc(u.name)}</b><span class="one">${esc(u.email)}</span></div></div>
    <div class="pl-state${active ? ' on' : ''}"><span class="pl-k">Plan</span><b>${active ? 'Active until ' + esc(day(p.until)) : 'Free'}</b></div>
    <div class="pl-acct-actions"><button type="button" class="rt-btn small" id="acctOut">Sign out</button></div>`;
  $('#acctOut').onclick = async () => { await logout(); orders = null; renderOrders(); };
}

// ---------- picking a plan and a payment method ----------
function renderPick() {
  const plan = PLANS[pick], me = currentMe(), u = me.user, p = me.plan;
  document.querySelectorAll('.pl-plan').forEach((c) => c.classList.toggle('on', c.dataset.plan === pick));
  document.querySelectorAll('#planSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === pick)));
  document.querySelectorAll('#paySeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === pay)));
  $('#payApp').textContent = pay;
  $('#payAmt').textContent = taka(plan.bdt);
  $('#txnHint').textContent = `from your ${pay} receipt`;
  $('#sumPlan').textContent = plan.name;
  $('#sumLen').textContent = plan.len;
  $('#sumPay').textContent = pay;
  $('#sumTotal').textContent = taka(plan.bdt);
  $('#sumAcct').textContent = u ? u.email : me.loaded && !me.ready ? 'Google sign-in coming soon' : 'Sign in with Google';
  $('#sumNote').textContent = p && p.active
    ? `You have a plan until ${day(p.until)}. This adds ${plan.add} after it ends.`
    : 'Your plan starts as soon as we confirm the payment.';
  $('#buyBtn').textContent = u ? `Place order · ${taka(plan.bdt)}` : me.loaded && !me.ready ? 'Google sign-in coming soon' : 'Sign in with Google to order';
  $('#buyBtn').disabled = me.loaded && !me.ready && !u;
}
function setPick(v) { if (PLANS[v]) { pick = v; renderPick(); } }
document.querySelectorAll('#planSeg button').forEach((b) => { b.onclick = () => setPick(b.dataset.v); });
document.querySelectorAll('#paySeg button').forEach((b) => { b.onclick = () => { pay = b.dataset.v; renderPick(); }; });
// arrow keys move between the options of a radio group
document.querySelectorAll('.pl-seg').forEach((seg) => seg.addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const btns = [...seg.querySelectorAll('button')], i = btns.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const next = btns[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length];
  next.focus(); next.click();
}));
// "Choose" on a plan card: pick it and go to the form
document.querySelectorAll('[data-pick]').forEach((b) => {
  b.onclick = () => {
    setPick(b.dataset.pick);
    $('#checkout').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    if (currentMe().user) setTimeout(() => $('#txn').focus({ preventScroll: true }), 450);
  };
});
$('#copyNum').onclick = () => copy($('#payNumber').textContent.trim(), pay + ' number copied');

// cards light up where the pointer is
document.querySelectorAll('.pl-plan').forEach((el) => {
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    el.style.setProperty('--my', (e.clientY - r.top) + 'px');
  });
});

// ---------- ordering ----------
const say = (el, text, kind = '') => { el.textContent = text; el.className = 'rt-msg' + (kind ? ' ' + kind : ''); };
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (d.needLogin) refreshMe();
    throw new Error(d.error || "That didn't work. Try again.");
  }
  return d;
}
$('#buyForm').onsubmit = async (e) => {
  e.preventDefault();
  const me = currentMe(), msg = $('#buyMsg');
  if (!me.user) {
    if (me.ready) { session.set(PICK_KEY, pick); login(); } else say(msg, 'Google sign-in is being set up. Try again soon.', 'err');
    return;
  }
  const txn = normTxn($('#txn').value);
  if (!TXN_RE.test(txn)) { say(msg, `Enter the transaction ID from your ${pay} receipt (8 to 20 letters and numbers).`, 'err'); $('#txn').focus(); return; }
  const btn = $('#buyBtn');
  btn.disabled = true;
  say(msg, 'Placing your order…');
  try {
    const d = await post('/api/plan-order', { plan: pick, payment: pay, transactionId: txn, notes: $('#notes').value.trim() });
    $('#txn').value = ''; $('#notes').value = '';
    say(msg, `Order ${d.orderId} placed. We'll check the payment, and your plan starts as soon as it's confirmed.`, 'ok');
    toast('Order placed');
    // Google Analytics (/rs-kit.js): the price, in taka. Paid only once the payment is confirmed.
    track('plan_order', { plan: pick, value: PLANS[pick].bdt, currency: 'BDT' });
    await loadOrders();
  } catch (ex) {
    say(msg, ex.message, 'err');
  } finally {
    btn.disabled = false;
    renderPick();
  }
};

// ---------- your orders ----------
function renderOrders() {
  const sec = $('#orders'), u = currentMe().user;
  sec.hidden = !u || !orders;
  if (sec.hidden) return;
  $('#orderRows').innerHTML = orders.length ? orders.map((o) => {
    const plan = PLAN_OF_ITEM[o.item] || o.item.replace(/^Audio Converter: /, '') + ' (Audio Converter)';
    const status = o.paid
      ? `<span class="pl-st ok">Confirmed ${esc(day(o.paidAt))}</span>`
      : '<span class="pl-st wait">Waiting for confirmation</span>';
    return `<tr${o.paid ? ' class="done"' : ''}>
      <td><span class="rt-mono">${esc(o.orderId)}</span></td>
      <td>${esc(plan)}<br><small class="rt-state">${esc(o.price || '')}</small></td>
      <td>${status}${o.moved ? '<br><small class="rt-state">Moved from Discord</small>' : ''}</td>
      <td>${esc(o.payment || '')}<br><small class="rt-state rt-mono">${esc(o.transactionId || '')}</small></td>
      <td class="num">${esc(when(o.date))}</td></tr>`;
  }).join('') : '<tr><td colspan="5"><div class="rt-empty">No orders yet. Pick a plan above to place your first one.</div></td></tr>';
}
async function loadOrders() {
  if (!currentMe().user) { orders = null; renderOrders(); return; }
  try {
    const r = await fetch('/api/plan-order', { cache: 'no-store' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'orders');
    const before = orders;
    orders = d.orders || [];
    // a payment confirmed while the page was open: say so, and pick up the plan
    if (before && orders.some((o) => o.paid && before.some((b) => b.orderId === o.orderId && !b.paid))) {
      toast('Payment confirmed. Every tool is unlocked.');
      refreshMe();
    }
  } catch { /* keep what was shown */ }
  renderOrders();
}
// while an order is waiting, look again every 45 seconds (only while the tab is in view)
setInterval(() => {
  if (document.visibilityState === 'visible' && orders && orders.some((o) => !o.paid)) loadOrders();
}, 45000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && orders && orders.some((o) => !o.paid)) loadOrders();
});

// ---------- a plan bought with the old Discord login ----------
$('#claimForm').onsubmit = async (e) => {
  e.preventDefault();
  const msg = $('#claimMsg');
  const orderId = $('#claimOrder').value.trim().toUpperCase(), txn = normTxn($('#claimTxn').value);
  if (!/^3I-[A-Z0-9]{4,10}$/.test(orderId)) { say(msg, 'Enter the order ID, like 3I-AB12CD.', 'err'); $('#claimOrder').focus(); return; }
  if (!txn) { say(msg, 'Enter the transaction ID you paid with.', 'err'); $('#claimTxn').focus(); return; }
  const btn = $('#claimBtn');
  btn.disabled = true;
  try {
    const d = await post('/api/plan-claim', { orderId, transactionId: txn });
    $('#claimOrder').value = ''; $('#claimTxn').value = '';
    say(msg, `Done. ${d.orderId} is on this Google account${d.until ? ', every tool until ' + day(d.until) : ''}.`, 'ok');
    toast('Plan moved to your Google account');
    refreshMe();
    loadOrders();
  } catch (ex) {
    say(msg, ex.message, 'err');
  } finally {
    btn.disabled = false;
  }
};

// ---------- start ----------
let lastUser;
onChange(() => {
  renderAcct();
  renderPick();
  const who = (currentMe().user || {}).email || null;
  if (who !== lastUser) { lastUser = who; loadOrders(); }
});
renderPick();
loadMe();
