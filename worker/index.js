// Server side of 3iaw.com on Cloudflare Workers. Everything that isn't /api/* is a static file from the repo.
// robloxservice.com's /api/* calls (roblox, auth, plan-order, plan-claim, youtube) are answered only on robloxservice.com.
//
//   GET    /api/roblox-stats        live names, icons, thumbnails, visits and favorites of the games
//   GET    /api/reviews             all reviews, newest first
//   POST   /api/reviews             post a review; only works after a purchase is confirmed
//   DELETE /api/reviews?id=<id>     remove a review (admin)
//   POST   /api/order               place an order from the order form; emails the owner
//   POST   /api/contact             send a message from the contact form; emails the owner
//   GET    /api/orders              orders and messages (admin)
//   POST   /api/orders              {orderId, paid} mark an order paid or undo it (admin)
//   POST   /api/roblox/user         Audio Converter: username -> Roblox user ID
//   POST   /api/roblox/upload       upload with the visitor's own Open Cloud key: an MP3 (Audio Converter)
//                                   or an image / decal (Bulk Image Uploader, Clothing Previewer)
//   GET    /api/roblox/operation    is the upload (or generated speech) done, and its asset ID
//   GET    /api/roblox/games        the connected account's or group's public games (no key needed)
//   GET    /api/roblox/asset        moderation status of an uploaded asset
//   POST   /api/roblox/speech       Text to Speech: English text -> an audio asset (an Operation)
//   GET/POST /api/roblox/passes     Game Pass Creator: a game's passes / create one
//   GET/POST /api/roblox/products   Game Pass Creator: a game's developer products / create one
//   GET    /api/roblox/datastores   Data Store Editor: a game's data stores
//   GET    /api/roblox/entries      Data Store Editor: the keys in a data store
//   GET/PATCH/DELETE /api/roblox/entry  Data Store Editor: one entry (or an earlier version of it with &revision=)
//   GET    /api/roblox/revisions    Data Store Editor: an entry's earlier versions
//   POST   /api/roblox/message      Server Control: send a MessagingService message to every live server
//   POST   /api/roblox/restart      Server Control: restart the game's servers
//            (the tools from speech down take ?universeId= and need a Google sign-in once it's set up)
//   GET    /api/auth/google         sign in with Google (redirects to Google); ?next=/page/ comes back there
//   GET    /api/auth/google/callback  Google sends the visitor back here; starts a 30-day session
//   GET    /api/auth/me             who is signed in, their plan, and the free uses left without one
//   POST   /api/auth/logout         end the session
//   GET    /api/plan-order          the signed-in account's plan orders (pending and confirmed), newest first
//   POST   /api/plan-order          order a plan (robloxservice.com/plans/) for the signed-in Google account
//   POST   /api/plan-claim          move a plan bought with the old Discord login to the signed-in Google account
//   GET/POST /api/me/data          the tools' settings, history and Roblox keys kept with the signed-in Google account (rs-sync.js)
//   POST   /api/youtube             Audio Converter: the audio of a YouTube link as a file (from the owner's PC)
//
// Sign-in: only what uses the visitor's Roblox key (uploading, creating, editing in their game) and ordering a plan need
// a Google sign-in. Previewing clothing, game images, converting audio and the public lookups never ask for it.
// Plans: a plan (robloxservice.com/plans/, paid with bKash / Nagad) unlocks all
// of them with no limits for 7 days, 30 days or 365 days. A plan only starts when the owner presses "Confirm payment"
// in robloxservice.com/admin/ (or 3iaw.com/reviews-admin.html) after checking the payment; that adds the plan's days to the Google account that ordered it
// (Undo takes them back). Plans belong to the Google account's ID (its `sub`), not to a browser, so signing in again
// on any device brings them back. Each bKash / Nagad transaction ID can be used for one order only.
// Without a plan (see FREE below): the Audio Converter has FREE_UPLOADS uploads in all, the Bulk Image Uploader one
// bulk upload a week, Text to Speech and the Game Pass Creator 2 a day, and the Data Store Editor and Server Control
// don't work at all. The Clothing Previewer and Game Images stay free.
// How a purchase is confirmed for a review: the order ID and email must match an order placed here, and
// the owner must have pressed "Confirm payment" for it in reviews-admin.html. That covers Robux buyers too:
// Roblox blocks Cloudflare's shared servers, so the site can't ask Roblox who owns a game pass.
//
// The Roblox numbers come from .github/workflows/stats.yml, which publishes stats.json to the `data` branch.
//
// Bindings (wrangler.jsonc): DATA (KV), MAILER (send_email), ASSETS. Secret: REVIEWS_ADMIN_KEY.
// KV keys: review:<id>, order:<orderId>, paid:<orderId>, message:<time>-<rand>,
//          session:<sid> (Google sign-in, 30 days), oauth:<state> (a sign-in in progress, 10 minutes),
//          account:google:<sub> (name, email, picture and order IDs; kept), sub:google:<sub> ({grants}; kept),
//          uses:google:<sub> (Audio Converter uploads made), grant:<orderId> (which account a plan order unlocked),
//          txn:<bKash|Nagad>:<transaction ID> (the order that used it),
//          free:<tool>:google:<sub>:<day or week> (free uses without a plan; gone after 8 days),
//          data:google:<sub> (the tools' settings, history and Roblox API keys, { name: { v, at } } or { sealed, at } for
//          an encrypted key; kept).
//          Plans from before Google sign-in are under sub:discord:<id>; nothing reads them any more.
// Secret GOOGLE_CLIENT_SECRET and var GOOGLE_CLIENT_ID: the Google OAuth client used for signing in.
// Secret YOUTUBE_HELPER_TOKEN: the token /api/youtube shows the helper on the owner's PC (youtube-helper/setup.py sets it).

import { EmailMessage } from 'cloudflare:email';

// plans -> days of every tool with no limits. The ones on sale are SALE_PLANS (robloxservice.com/plans/ shows the same
// names and prices); the Audio Converter ones were sold before and stay here so their orders can still be confirmed
// and reviewed (index.html #shopData "plans" lists them).
const PLANS = {
  'All Tools: 1 Week': 7, 'All Tools: 1 Month': 30, 'All Tools: 1 Year': 365,
  'All Tools: 1 Day': 1,   // sold before the weekly plan replaced it
  'Audio Converter: 1 Month': 30, 'Audio Converter: 3 Months': 90, 'Audio Converter: 1 Year': 365,
};
const PLAN_PRICES = { // ৳
  'All Tools: 1 Week': 500, 'All Tools: 1 Month': 2000, 'All Tools: 1 Year': 10000, 'All Tools: 1 Day': 150,
  'Audio Converter: 1 Month': 2000, 'Audio Converter: 3 Months': 5000, 'Audio Converter: 1 Year': 10000,
};
// what the plans page sends (plan: 'week' | 'month' | 'year') -> the plan's name
const SALE_PLANS = { week: 'All Tools: 1 Week', month: 'All Tools: 1 Month', year: 'All Tools: 1 Year' };
const PAY_NUMBER = '01978664169'; // bKash / Nagad Send Money, the same number as the 3iaw.com order form
const FREE_UPLOADS = 2;
const DAY = 86400000;
// what the other tools allow without a plan. Days and weeks are in UTC, and weeks start on Monday.
// A "bulk upload" is every image uploaded within BATCH_MINUTES of the week's first one.
const FREE = {
  images: { limit: 1, per: 'week', used: "You've used this week's free bulk upload. You get another one on Monday, or get a plan for unlimited uploads." },
  speech: { limit: 2, per: 'day', used: "You've used today's 2 free voice lines. You get 2 more tomorrow, or get a plan for unlimited." },
  passes: { limit: 2, per: 'day', used: "You've made today's 2 free game passes or products. You get 2 more tomorrow, or get a plan for unlimited." },
};
const BATCH_MINUTES = 30;
// these need a plan for every call
const PLAN_ONLY = {
  datastores: 'Data Store Editor', entries: 'Data Store Editor', entry: 'Data Store Editor', revisions: 'Data Store Editor',
  message: 'Server Control', restart: 'Server Control',
};

// the items in the shop (index.html #shopData), plus agreed UGC and the Audio Converter plans
const ITEMS = [
  'Fly Race System', 'Game Essentials Pack', 'Rowboat System', 'Kite Fighting System', 'Donation System',
  'Halloween Tools Pack', 'Partner System', 'Profile System', 'Concert Stage System', 'Custom UGC',
  ...Object.keys(PLANS),
];

const STATS_URL = 'https://raw.githubusercontent.com/iftew/3iaw-website/data/stats.json';

// order emails go from the site to the owner; the owner's address must be verified in Cloudflare Email Routing
const OWNER_EMAIL = 'pleasejoinmyteam@gmail.com';
const FROM_EMAIL = 'orders@3iaw.com';

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

// a reason the visitor can act on; anything else is reported as a generic failure
class Refusal extends Error {}

const isAdmin = (req, env) => Boolean(env.REVIEWS_ADMIN_KEY) && req.headers.get('x-admin-key') === env.REVIEWS_ADMIN_KEY;

async function listJson(env, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await env.DATA.list({ prefix, cursor });
    keys.push(...page.keys.map((k) => k.name));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const values = await Promise.all(keys.map((k) => env.DATA.get(k, 'json')));
  return values.filter(Boolean);
}

// ---------- email ----------

// non-ASCII headers (the ৳ sign, Bangla names) have to be encoded for email
function header(text) {
  const clean = String(text).replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return '=?UTF-8?B?' + btoa(bin) + '?=';
}

async function notifyOwner(env, subject, lines, replyTo) {
  if (!env.MAILER) return;
  const body = lines.join('\r\n');
  const bytes = new TextEncoder().encode(body);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  const raw = [
    'From: ' + header('3iaw.com') + ' <' + FROM_EMAIL + '>',
    'To: <' + OWNER_EMAIL + '>',
    ...(replyTo && EMAIL_RE.test(replyTo) ? ['Reply-To: <' + replyTo + '>'] : []),
    'Subject: ' + header(subject),
    'Date: ' + new Date().toUTCString(),
    'Message-ID: <' + crypto.randomUUID() + '@3iaw.com>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    btoa(bin).replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
  await env.MAILER.send(new EmailMessage(FROM_EMAIL, OWNER_EMAIL, raw));
}

// ---------- live Roblox game info ----------

// names and pictures come from stats.json (the GitHub job; Cloudflare keeps a copy for 5 minutes).
// The numbers (visits, favorites, players online right now) are then swapped for live ones.
// Roblox blocks Cloudflare's servers, so they come through the public RoProxy mirror, cached 15 seconds.
const LIVE_URL = 'https://games.roproxy.com/v1/games?universeIds=';

async function robloxStats() {
  try {
    const r = await fetch(STATS_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!r.ok) throw new Error('stats.json ' + r.status);
    const d = await r.json();
    try {
      const lr = await fetch(LIVE_URL + Object.keys(d.games).join(','), { cf: { cacheTtl: 15, cacheEverything: true } });
      if (!lr.ok) throw new Error('live ' + lr.status);
      const live = (await lr.json()).data || [];
      let visits = 0, playing = 0, favorites = 0;
      for (const g of live) {
        const s = d.games[g.id];
        if (!s) continue;
        s.visits = g.visits; s.favorites = g.favoritedCount; s.playing = g.playing || 0;
      }
      for (const id in d.games) {
        visits += d.games[id].visits || 0; favorites += d.games[id].favorites || 0; playing += d.games[id].playing || 0;
      }
      if (live.length) Object.assign(d, { totalVisits: visits, totalFavorites: favorites, totalPlaying: playing, live: true, updated: new Date().toISOString() });
    } catch (e) {
      console.error(e);                              // live numbers down: send stats.json as it is
    }
    return Response.json(d, { headers: { 'Cache-Control': 'public, max-age=15' } });
  } catch (e) {
    console.error(e);
    // the page keeps its built-in numbers when this fails
    return json({ error: 'unavailable' }, 502);
  }
}

// ---------- reviews ----------

async function confirmOrder(env, item, orderId, email) {
  const order = await env.DATA.get('order:' + orderId, 'json');
  if (!order || order.email.toLowerCase() !== email) throw new Refusal("That order ID and email don't match any order.");
  if (order.item !== item) throw new Refusal('Order ' + orderId + ' was for the ' + order.item + ', not the ' + item + '.');
  // a placed order isn't enough: the payment has to be confirmed first
  if (!(await env.DATA.get('paid:' + orderId))) {
    throw new Refusal('Your payment for order ' + orderId + " hasn't been confirmed yet. You can review it once I confirm your payment.");
  }
  return { key: 'order-' + orderId, name: String(order.username || 'Buyer').slice(0, 40), payment: order.payment };
}

async function reviews(req, env) {
  if (req.method === 'GET') {
    const all = await listJson(env, 'review:');
    return json({ reviews: all.sort((a, b) => b.date.localeCompare(a.date)) });
  }

  if (req.method === 'DELETE') {
    if (!isAdmin(req, env)) return json({ error: 'Wrong admin key.' }, 401);
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return json({ error: 'Missing id.' }, 400);
    await env.DATA.delete('review:' + id);
    return json({ ok: true });
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const item = String(body.item || '');
  const rating = Number(body.rating);
  const text = String(body.text || '').trim().slice(0, 1000);
  if (!ITEMS.includes(item)) return json({ error: 'Pick the item you bought.' }, 400);
  if (!(rating >= 1 && rating <= 5 && Number.isInteger(rating))) return json({ error: 'Pick a rating from 1 to 5 stars.' }, 400);
  if (text.length < 3) return json({ error: 'Write a few words about your purchase.' }, 400);

  try {
    const orderId = String(body.orderId || '').trim().toUpperCase();
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^3I-[A-Z0-9]{4,10}$/.test(orderId)) return json({ error: 'Enter your order ID, like 3I-ABC123.' }, 400);
    if (!email.includes('@')) return json({ error: 'Enter the email you ordered with.' }, 400);
    const buyer = await confirmOrder(env, item, orderId, email);

    // one review per purchase; posting again replaces the earlier one
    const review = { id: buyer.key, item, rating, text, name: buyer.name, method: buyer.payment, date: new Date().toISOString() };
    await env.DATA.put('review:' + buyer.key, JSON.stringify(review));
    return json({ review });
  } catch (e) {
    if (e instanceof Refusal) return json({ error: e.message }, 403);
    console.error(e);
    return json({ error: "Couldn't check your purchase right now. Please try again in a few minutes." }, 502);
  }
}

// ---------- order and contact forms ----------

async function readForm(req) {
  const type = req.headers.get('content-type') || '';
  if (type.includes('application/json')) return req.json();
  return Object.fromEntries(await req.formData());
}
const field = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

async function placeOrder(req, env) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  let f;
  try { f = await readForm(req); } catch { return json({ error: 'Bad request.' }, 400); }
  // bots fill the hidden field; pretend it worked so they don't retry
  if (field(f['bot-field'], 200)) return json({ ok: true, orderId: '3I-000000' });

  const order = {
    item: field(f.system, 60),
    payment: field(f.payment, 20),
    price: field(f.price, 40),
    email: field(f.email, 120).toLowerCase(),
    username: field(f.roblox_username, 40),
    transactionId: field(f.transaction_id, 40),
    ugcPrice: field(f.ugc_price, 12),
    ugc: field(f.ugc_details, 120),
    notes: field(f.notes, 2000),
  };
  if (!ITEMS.includes(order.item)) return json({ error: 'Pick an item.' }, 400);
  if (!['Robux', 'bKash', 'Nagad'].includes(order.payment)) return json({ error: 'Pick a payment method.' }, 400);
  if (order.item === 'Custom UGC' && order.payment === 'Robux') return json({ error: 'UGC is paid with bKash or Nagad.' }, 400);
  // plans belong to a Google account, so they're bought on robloxservice.com/plans/ while signed in
  if (PLANS[order.item]) return json({ error: 'Buy plans on robloxservice.com/plans/, signed in with Google.' }, 400);
  if (!EMAIL_RE.test(order.email)) return json({ error: 'Enter a correct email address.' }, 400);
  if (!order.username) return json({ error: 'Enter your Roblox username.' }, 400);
  if (order.payment !== 'Robux' && !order.transactionId) return json({ error: 'Enter the transaction ID from your receipt.' }, 400);

  // the server picks the order ID, so nobody can overwrite someone else's order
  let orderId;
  for (let i = 0; i < 5; i++) {
    const rand = crypto.getRandomValues(new Uint8Array(6));
    orderId = '3I-' + Array.from(rand, (b) => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 34]).join('');
    if (!(await env.DATA.get('order:' + orderId))) break;
  }
  order.orderId = orderId;
  order.date = new Date().toISOString();
  await env.DATA.put('order:' + orderId, JSON.stringify(order));

  // waiting for the email (instead of sending it in the background) makes sure it goes out
  await notifyOwner(env, 'New order ' + orderId + ': ' + order.item + ' (' + order.price + ')', [
    'New order on 3iaw.com',
    '',
    'Order ID:        ' + orderId,
    'Item:            ' + order.item,
    'Price:           ' + order.price,
    'Payment:         ' + order.payment,
    'Transaction ID:  ' + (order.transactionId || '(Robux: check the game pass)'),
    ...(order.item === 'Custom UGC' ? ['Agreed price:    ' + order.ugcPrice, 'Which UGC:       ' + order.ugc] : []),
    'Email:           ' + order.email,
    'Roblox username: ' + order.username,
    'Notes:           ' + (order.notes || '-'),
    '',
    (order.payment === 'Robux'
      ? 'Check that ' + order.username + ' bought the game pass on Roblox'
      : 'Check the ' + order.payment + ' payment') + ', then press "Confirm payment" at https://3iaw.com/reviews-admin.html so they can review it.',
    'Reply to this email to answer the buyer directly.',
  ], order.email).catch((e) => console.error('order email', e));

  return json({ ok: true, orderId });
}

async function contact(req, env) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  let f;
  try { f = await readForm(req); } catch { return json({ error: 'Bad request.' }, 400); }
  if (field(f['bot-field'], 200)) return json({ ok: true });

  const msg = {
    name: field(f.name, 80),
    replyTo: field(f.reply_to, 120),
    topic: field(f.topic, 40),
    message: field(f.message, 2000),
    date: new Date().toISOString(),
    // 3iaw.com or robloxservice.com, both send their contact forms here
    site: new URL(req.url).hostname.replace(/^www\./, ''),
  };
  if (!msg.name || !msg.replyTo || !msg.message) return json({ error: 'Fill in your name, how to reach you and your message.' }, 400);
  await env.DATA.put('message:' + Date.now() + '-' + crypto.randomUUID().slice(0, 8), JSON.stringify(msg));

  const tag = msg.site === '3iaw.com' ? '' : ' [' + msg.site + ']';
  await notifyOwner(env, 'Message from ' + msg.name + ': ' + msg.topic + tag, [
    'New message on ' + msg.site,
    '',
    'Name:     ' + msg.name,
    'Reply to: ' + msg.replyTo + (EMAIL_RE.test(msg.replyTo) ? '' : '  (Discord, not an email)'),
    'Topic:    ' + msg.topic,
    '',
    msg.message,
  ], msg.replyTo).catch((e) => console.error('contact email', e));

  return json({ ok: true });
}

// ---------- admin: orders and messages ----------

// The owner's order list. 3iaw.com/reviews-admin.html (/api/orders) sees everything; robloxservice.com/admin/
// (/api/admin/orders, site = 'robloxservice.com') sees only plan orders and that site's contact messages, and can only
// confirm plan orders.
async function orders(req, env, site = '') {
  if (!isAdmin(req, env)) return json({ error: 'Wrong admin key.' }, 401);
  const ours = (o) => !site || Boolean(o && PLANS[o.item]);

  if (req.method === 'GET') {
    const [list, messages] = await Promise.all([listJson(env, 'order:'), listJson(env, 'message:')]);
    const marks = await Promise.all(list.map((o) => env.DATA.get('paid:' + o.orderId)));
    // for confirmed plan orders: which account it unlocked, and until when
    const unlocks = await Promise.all(list.map(async (o, i) => {
      if (!PLANS[o.item] || !marks[i]) return null;
      const grant = await env.DATA.get('grant:' + o.orderId, 'json');
      if (!grant) return null;
      return { creator: grant.creator, until: planUntil(await env.DATA.get('sub:' + grant.creator, 'json')) };
    }));
    // a bKash / Nagad transaction ID on more than one order: only one of them can be a real payment
    const seen = {};
    list.forEach((o) => { if (o.transactionId) { const k = o.payment + ':' + normTxn(o.transactionId); seen[k] = (seen[k] || 0) + 1; } });
    return json({
      orders: list.map((o, i) => ({
        ...o, paid: Boolean(marks[i]), unlock: unlocks[i],
        sameTxn: o.transactionId ? seen[o.payment + ':' + normTxn(o.transactionId)] > 1 : false,
      })).filter(ours).sort((a, b) => b.date.localeCompare(a.date)),
      messages: messages.filter((m) => !site || m.site === site).sort((a, b) => b.date.localeCompare(a.date)),
    });
  }
  if (req.method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
    const orderId = String(body.orderId || '').trim().toUpperCase();
    if (!/^3I-[A-Z0-9]{4,10}$/.test(orderId)) return json({ error: 'Bad order ID.' }, 400);
    const order = await env.DATA.get('order:' + orderId, 'json');
    if (!ours(order)) return json({ error: 'That order isn\'t a robloxservice.com plan. Confirm it at 3iaw.com/reviews-admin.' }, 404);
    // confirming again keeps the first confirmation time
    if (body.paid) { if (!(await env.DATA.get('paid:' + orderId))) await env.DATA.put('paid:' + orderId, new Date().toISOString()); }
    else await env.DATA.delete('paid:' + orderId);
    // a plan: unlock (or lock again) every tool for the account that ordered it
    let unlock = null, warning = null;
    if (order && PLANS[order.item]) {
      try { unlock = await setGrant(env, order, Boolean(body.paid)); }
      catch (e) { warning = 'Payment saved, but no account was unlocked: ' + e.message; }
    }
    return json({ ok: true, orderId, paid: Boolean(body.paid), unlock, warning });
  }
  return json({ error: 'Method not allowed.' }, 405);
}


// ---------- YouTube audio (the owner's PC) ----------
// The Audio Converter's "YouTube link" source. YouTube refuses requests from cloud servers like this Worker
// but answers a home connection, so the audio is fetched by a small helper on the owner's PC
// (youtube-helper/ in this repo). The browser posts a link to /api/youtube; the Worker asks the helper at
// YT_HELPER, which reaches the PC through a Cloudflare Tunnel, and streams the file back.
// The page trims and converts it like an uploaded file (assets/audio.js), so nothing is trimmed here.
// When the PC is off the tunnel is down, and visitors are told to upload a file instead.
// The helper only answers requests that carry the token in the secret YOUTUBE_HELPER_TOKEN.
const YT_HELPER = 'https://yt.3iaw.com';
const YT_MAX_BYTES = 40 * 1024 * 1024; // about 40 minutes; the browser has to download and decode all of it (the helper has the same limit)
const YT_OFFLINE = 'YouTube links are offline right now. Upload the audio file instead, or try again later.';

const tooLong = (bytes) =>
  `That video is too long for a YouTube link (its audio is ${(bytes / 1048576).toFixed(1)} MB, the limit is ${YT_MAX_BYTES / 1048576} MB). Use a shorter video, or upload the audio file instead.`;

// for a download whose size wasn't announced: stop passing it on once it is over the limit
function capped(stream, max) {
  let seen = 0;
  return stream.pipeThrough(new TransformStream({
    transform(chunk, ctl) {
      seen += chunk.byteLength;
      if (seen > max) ctl.error(new Error('The audio is over the size limit.'));
      else ctl.enqueue(chunk);
    },
  }));
}

async function youtubeAudio(req, env) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return json({ error: 'Not allowed.' }, 403);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'Send a valid YouTube link.' }, 400); }
  let videoId = '';
  try {
    const u = new URL(String((body && body.url) || ''));
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    if (host === 'youtu.be') videoId = u.pathname.split('/').filter(Boolean)[0] || '';
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      videoId = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/) || [])[1] || '';
    }
  } catch { /* invalid URL */ }
  if (!/^[\w-]{11}$/.test(videoId)) return json({ error: 'Paste a valid YouTube video link.' }, 400);

  const token = String(env.YOUTUBE_HELPER_TOKEN || '');
  if (!token) return json({ error: 'YouTube links are not set up yet. Upload the audio file instead.' }, 503);

  // the helper downloads the audio from YouTube first and answers after that, so long videos take a while
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), 120000); // only the wait for its answer, not the download to the visitor
  let res;
  try { res = await fetch(YT_HELPER + '/audio/' + videoId, { headers: { 'Authorization': 'Bearer ' + token }, signal: giveUp.signal }); }
  catch (e) {
    console.error('YouTube helper did not answer', e);
    return json({ error: YT_OFFLINE }, 503);
  } finally { clearTimeout(timer); }

  // Every answer of the helper carries X-Helper. Without it, this is Cloudflare saying the PC can't be reached (it is off).
  if (res.headers.get('X-Helper') !== '1') {
    console.error('YouTube helper unreachable', res.status);
    if (res.body) res.body.cancel().catch(() => {});
    return json({ error: YT_OFFLINE }, 503);
  }
  if (!res.ok) {
    let message = '';
    try { message = String((await res.json()).error || ''); } catch { /* not JSON */ }
    if (res.status === 401) {
      // the token here and the one on the PC differ: run youtube-helper/setup.py again
      console.error('YouTube helper refused the token');
      return json({ error: 'YouTube links are not set up correctly. Upload the audio file instead.' }, 503);
    }
    console.error('YouTube helper said no', res.status, message);
    return json({ error: (message || 'Could not get audio from that YouTube video.').slice(0, 300) }, res.status >= 500 ? 502 : res.status);
  }
  if (!res.body) return json({ error: 'Could not get audio from that YouTube video.' }, 502);
  const length = Number(res.headers.get('Content-Length')) || 0;
  if (length > YT_MAX_BYTES) {
    res.body.cancel().catch(() => {});
    return json({ error: tooLong(length) }, 413);
  }

  const type = (res.headers.get('Content-Type') || '').toLowerCase();
  const headers = new Headers({
    'Content-Type': /^audio\/[\w.+-]+$/.test(type) ? type : 'audio/mp4',
    'Content-Disposition': 'attachment; filename="youtube-audio"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const title = res.headers.get('X-Title') || ''; // the video's title, URL-encoded by the helper
  if (/^[\w.~%-]{1,2000}$/.test(title)) headers.set('X-Title', title);
  if (length) headers.set('Content-Length', String(length));
  return new Response(length ? res.body : capped(res.body, YT_MAX_BYTES), { status: 200, headers });
}

// ---------- Audio Converter (robloxservice.com/roblox-audio-converter/): Roblox Open Cloud calls for the visitor ----------
// Browsers can't call apis.roblox.com directly (no CORS), so the page sends its calls here and they are
// passed on unchanged. The visitor's own API key comes in the X-Roblox-Key header; it is not logged here (pages save it, encrypted, only through /api/me/data).
// Only these fixed Roblox endpoints can be reached, and only from pages on this site.

const ROBLOX_ASSETS = 'https://apis.roblox.com/assets/v1';
const MAX_UPLOAD = 21 * 1024 * 1024; // Roblox's audio limit is 20 MB, plus room for the form

// need: which API permissions the call uses, for the 403 hint (the creator tools below pass their own)
async function robloxPassOn(url, init, need = 'Assets Read and Write') {
  let res;
  try { res = await fetch(url, init); } catch { return json({ error: "Couldn't reach Roblox. Try again." }, 502); }
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { message: text.slice(0, 300) }; }
  if (res.ok) return json(body);
  // turn Roblox's error shapes into one readable message
  const msg = body.message || body.errorMessage || (Array.isArray(body.errors) && body.errors.map((e) => e.message).join(' ')) ||
    (Array.isArray(body) && body.map((e) => e.message).join(' ')) || 'Request failed.';
  const hint = res.status === 401 ? ' Check the API key you saved under Account (top of the page).'
    : res.status === 403 ? ` Make sure the key has ${need}, and 0.0.0.0/0 under Accepted IP Addresses.`
    : res.status === 429 ? (url.includes('/assets/') ? ' Roblox is limiting uploads right now (or your monthly audio quota is used up).' : ' Roblox is limiting requests right now. Wait a minute and try again.') : '';
  const detail = String(msg).trim().replace(/([^.!?])$/, '$1.');
  return json({ error: `Roblox ${res.status}: ${detail}${hint}` }, res.status >= 500 ? 502 : res.status);
}

// ---------- Audio Converter plans ----------

class LookupRefusal extends Error {}

// username -> {id, name}; public lookup, no key involved. Roblox often answers Cloudflare with 429,
// so roproxy (as for the live stats) is the fallback
async function lookupUser(username) {
  if (!/^\w{3,20}$/.test(username)) throw new LookupRefusal("That doesn't look like a Roblox username.");
  for (const host of ['users.roblox.com', 'users.roproxy.com']) {
    try {
      const res = await fetch(`https://${host}/v1/usernames/users`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames: [username], excludeBannedUsers: false }),
      });
      if (!res.ok) continue;
      const data = (await res.json()).data || [];
      if (!data.length) throw new LookupRefusal(`No Roblox user named "${username}".`);
      return { id: data[0].id, name: data[0].name };
    } catch (e) { if (e instanceof LookupRefusal) throw e; /* try the next host */ }
  }
  throw new Error("Couldn't look up that username right now.");
}

// a user's or group's name and picture; roblox.com first, roproxy when Roblox answers Cloudflare with 429
async function robloxGet(path) {
  for (const host of ['roblox.com', 'roproxy.com']) {
    try {
      const res = await fetch(path.replace('{host}', host), { cf: { cacheTtl: 3600, cacheEverything: true } });
      if (res.ok) return await res.json();
    } catch { /* try the next host */ }
  }
  return null;
}
async function robloxProfile(id, group) {
  const [info, thumb] = await Promise.all(group
    ? [robloxGet(`https://groups.{host}/v1/groups/${id}`), robloxGet(`https://thumbnails.{host}/v1/groups/icons?groupIds=${id}&size=150x150&format=Png`)]
    : [robloxGet(`https://users.{host}/v1/users/${id}`), robloxGet(`https://thumbnails.{host}/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png`)]);
  const pic = thumb && thumb.data && thumb.data[0] && thumb.data[0].state === 'Completed' ? thumb.data[0].imageUrl : null;
  return { name: info ? (group ? info.name : (info.displayName || info.name)) : null, username: info && !group ? info.name : null, avatar: pic };
}

// a user's or group's public games (newest first, up to 50) with their icons: [{ universeId, placeId, name, icon }]
async function creatorGames(id, group) {
  const list = await robloxGet(group
    ? `https://games.{host}/v2/groups/${id}/gamesV2?accessFilter=Public&limit=50&sortOrder=Desc`
    : `https://games.{host}/v2/users/${id}/games?accessFilter=Public&limit=50&sortOrder=Desc`);
  const games = ((list && list.data) || []).filter((g) => g.id && g.rootPlace && g.rootPlace.id);
  if (!games.length) return [];
  const icons = await robloxGet(`https://thumbnails.{host}/v1/games/icons?universeIds=${games.map((g) => g.id).join(',')}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`);
  const iconOf = Object.fromEntries(((icons && icons.data) || []).filter((i) => i.state === 'Completed').map((i) => [i.targetId, i.imageUrl]));
  return games.map((g) => ({ universeId: String(g.id), placeId: String(g.rootPlace.id), name: g.name || 'Place ' + g.rootPlace.id, icon: iconOf[g.id] || '' }));
}

// grants stack: each one starts when the previous one ends (or when it was confirmed, if later)
function planUntil(sub) {
  let until = 0;
  for (const g of (sub && sub.grants) || []) until = Math.max(until, Date.parse(g.paidAt)) + g.days * DAY;
  return until ? new Date(until).toISOString() : null;
}

// which account a plan order unlocks: the Google account it was ordered with (robloxservice.com/plans/), or for
// Audio Converter plans bought before Google sign-in, the Discord account (until it's moved, see planClaim)
function orderCreator(order) {
  if (GOOGLE_ID.test(String(order.googleSub || ''))) return 'google:' + order.googleSub;
  if (/^\d{5,25}$/.test(String(order.discordId || ''))) return 'discord:' + order.discordId;
  return null;
}

// adds (paid) or takes back the order's days. Confirming again keeps the first confirmation time, so the days
// don't start over; paidAt sets it (a plan moved from Discord keeps its own).
async function setGrant(env, order, paid, paidAt) {
  const creator = orderCreator(order);
  if (!creator) throw new Error('this order has no account.');
  const sub = (await env.DATA.get('sub:' + creator, 'json')) || { grants: [] };
  const had = sub.grants.find((g) => g.orderId === order.orderId);
  sub.grants = sub.grants.filter((g) => g.orderId !== order.orderId);
  if (paid) {
    sub.grants.push({ orderId: order.orderId, item: order.item, days: PLANS[order.item], paidAt: paidAt || (had ? had.paidAt : new Date().toISOString()) });
    sub.grants.sort((a, b) => a.paidAt.localeCompare(b.paidAt));
    await env.DATA.put('grant:' + order.orderId, JSON.stringify({ creator }));
  } else {
    await env.DATA.delete('grant:' + order.orderId);
  }
  await env.DATA.put('sub:' + creator, JSON.stringify(sub));
  return { creator, until: planUntil(sub) };
}

async function planActive(env, creator) {
  const until = planUntil(await env.DATA.get('sub:' + creator, 'json'));
  return until && Date.parse(until) > Date.now() ? until : null;
}

// the plan, the Audio Converter's free uploads, and (without a plan) what's left of each tool's free uses
async function planStatus(env, creator) {
  const [until, uses] = await Promise.all([planActive(env, creator), env.DATA.get('uses:' + creator)]);
  const used = Number(uses) || 0, active = Boolean(until);
  const tools = active ? null : Object.fromEntries(await Promise.all(Object.keys(FREE).map(async (t) => {
    const { ok, started, ...left } = await freeUse(env, t, creator);
    return [t, left];
  })));
  return { creator, active, until, used, free: FREE_UPLOADS, left: active ? null : Math.max(0, FREE_UPLOADS - used), tools };
}

// the day or week a free use falls in, and when the next one starts
function period(per, t = Date.now()) {
  const d = new Date(t);
  d.setUTCHours(0, 0, 0, 0);
  if (per === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return { key: d.toISOString().slice(0, 10), resetAt: new Date(d.getTime() + (per === 'week' ? 7 : 1) * DAY).toISOString() };
}
const freeKey = (tool, creator, p) => `free:${tool}:${creator}:${p.key}`;

// how many free uses are left this day / week. For the bulk upload the value is when the week's first image went up,
// and uploads keep working for BATCH_MINUTES after it (`open` until when)
async function freeUse(env, tool, creator) {
  const f = FREE[tool], p = period(f.per);
  const v = await env.DATA.get(freeKey(tool, creator, p));
  if (tool === 'images') {
    const openUntil = v ? Date.parse(v) + BATCH_MINUTES * 60000 : 0;
    const open = openUntil > Date.now();
    return { limit: 1, per: f.per, used: v ? 1 : 0, left: v ? 0 : 1, resetAt: p.resetAt, open: open ? new Date(openUntil).toISOString() : null, minutes: BATCH_MINUTES, ok: !v || open, started: v };
  }
  const used = Number(v) || 0;
  return { limit: f.limit, per: f.per, used, left: Math.max(0, f.limit - used), resetAt: p.resetAt, ok: used < f.limit };
}
async function countFreeUse(env, tool, creator, use) {
  if (tool === 'images' && use.started) return;   // this week's bulk upload is already running
  const value = tool === 'images' ? new Date().toISOString() : String(use.used + 1);
  await env.DATA.put(freeKey(tool, creator, period(FREE[tool].per)), value, { expirationTtl: 8 * 86400 });
}

// who's calling, and whether this call fits their plan or their free uses. Gives back { deny } (the answer to send)
// or { count } (call it once Roblox has accepted the request). Until Google sign-in is set up, these tools stay closed:
// nobody gets a tool a plan is for without a confirmed payment.
async function gate(req, env, { free = null, planOnly = '' } = {}) {
  const open = { count: async () => {} };
  if (!loginReady(env)) return { deny: json({ error: NOT_READY }, 503) };
  const user = await sessionOf(req, env);
  if (!user) return { deny: json({ error: 'Sign in with Google first.', needLogin: true }, 401) };
  if (!free && !planOnly) return open;
  const creator = 'google:' + user.id;
  if (await planActive(env, creator)) return open;
  if (planOnly) return { deny: json({ error: `The ${planOnly} is for subscribers. Get a plan to use it.`, needPlan: true }, 402) };
  const use = await freeUse(env, free, creator);
  if (!use.ok) return { deny: json({ error: FREE[free].used, needPlan: true }, 402) };
  return { count: () => countFreeUse(env, free, creator, use) };
}

// width and height of a PNG or JPEG from its first bytes (null if it can't tell)
function imageSize(b) {
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { w: u32(16), h: u32(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: (b[i + 7] << 8) | b[i + 8], h: (b[i + 5] << 8) | b[i + 6] };
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
  }
  return null;
}

// ---------- Google sign-in ----------
// Settings (Cloudflare secrets): GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, from a Google Cloud "OAuth client ID" of
// type Web application whose authorized redirect URI is https://robloxservice.com/api/auth/google/callback.
// Scopes: openid email profile. The site learns the Google account's ID (`sub`), name, email and picture, nothing else.
// Plans and orders belong to that ID, so signing in again on any device, or after clearing the browser, brings them back.
// Until both settings exist, sign-in answers 503 and the limited tools stay closed (see gate()).
const SESSION_DAYS = 30;
const GOOGLE_REDIRECT = 'https://robloxservice.com/api/auth/google/callback';
const GOOGLE_ID = /^[A-Za-z0-9_-]{1,255}$/;
const loginReady = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const NOT_READY = 'Google sign-in is being set up. Try again soon.';

function cookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}
const setCookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const randomId = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlOf = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// a page on this site to come back to after signing in; anything else goes to the home page
const safeNext = (p) => (typeof p === 'string' && /^\/[a-z0-9-]*\/?$/.test(p) ? p : '/');

// the signed-in Google account, or null. Sessions from the old Discord login don't count.
async function sessionOf(req, env) {
  const sid = cookie(req, 'sid');
  if (!/^[0-9a-f]{64}$/.test(sid)) return null;
  const s = await env.DATA.get('session:' + sid, 'json');
  return s && s.provider === 'google' && GOOGLE_ID.test(String(s.id)) ? s : null;
}
// what the pages get to see about the account
const publicUser = (u) => ({ name: u.name, email: u.email, picture: u.picture || null });

// The ID token comes straight from Google's token endpoint over HTTPS, in exchange for the client secret, so (OpenID
// Connect Core 3.1.3.7) TLS stands in for checking its signature. Everything else in it is checked here.
function idClaims(token, env, nonce) {
  const part = String(token || '').split('.')[1];
  if (!part) throw new Error('no id_token');
  const c = JSON.parse(new TextDecoder().decode(b64urlBytes(part)));
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)) throw new Error('iss');
  if (c.aud !== env.GOOGLE_CLIENT_ID) throw new Error('aud');
  if (!(Number(c.exp) * 1000 > Date.now())) throw new Error('expired');
  if (c.nonce !== nonce) throw new Error('nonce');
  if (!GOOGLE_ID.test(String(c.sub || ''))) throw new Error('sub');
  if (!(c.email_verified === true || c.email_verified === 'true') || !EMAIL_RE.test(String(c.email || ''))) throw new Error('email');
  return c;
}

async function auth(req, env, path) {
  const url = new URL(req.url);
  if (path === '/api/auth/google') {
    if (!loginReady(env)) return json({ error: 'Google sign-in is not set up yet.' }, 503);
    // state: ties Google's answer to this browser (cookie) and to what's saved for it here; PKCE and the nonce make
    // a stolen code or token useless
    const state = randomId(16), nonce = randomId(16), verifier = randomId(32);
    const challenge = b64urlOf(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    await env.DATA.put('oauth:' + state, JSON.stringify({ nonce, verifier, next: safeNext(url.searchParams.get('next')) }), { expirationTtl: 600 });
    const to = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    to.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: GOOGLE_REDIRECT, response_type: 'code', scope: 'openid email profile',
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    });
    return new Response(null, { status: 302, headers: { Location: to.toString(), 'Set-Cookie': setCookie('oauth_state', state, 600), 'Cache-Control': 'no-store' } });
  }
  if (path === '/api/auth/google/callback') {
    const state = url.searchParams.get('state') || '';
    const pending = /^[0-9a-f]{32}$/.test(state) && state === cookie(req, 'oauth_state') ? await env.DATA.get('oauth:' + state, 'json') : null;
    if (pending) await env.DATA.delete('oauth:' + state);   // each sign-in can finish once
    const back = (q) => {
      const headers = new Headers({ Location: (pending ? pending.next : '/') + q, 'Cache-Control': 'no-store' });
      headers.append('Set-Cookie', setCookie('oauth_state', '', 0));
      return new Response(null, { status: 302, headers });
    };
    const code = url.searchParams.get('code');
    if (url.searchParams.get('error') === 'access_denied') return back('?login=cancelled');
    if (!pending || !code || !loginReady(env)) return back('?login=failed');
    try {
      const tok = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: GOOGLE_REDIRECT, grant_type: 'authorization_code', code_verifier: pending.verifier,
        }),
      });
      if (!tok.ok) throw new Error('token ' + tok.status);
      const c = idClaims((await tok.json()).id_token, env, pending.nonce);
      const email = String(c.email).toLowerCase();
      const user = {
        provider: 'google', id: String(c.sub), email,
        name: field(c.name || c.given_name || email.split('@')[0], 80),
        picture: /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\/[^\s"'<>]+$/.test(c.picture || '') ? c.picture : null,
      };
      const sid = randomId(32);
      await env.DATA.put('session:' + sid, JSON.stringify(user), { expirationTtl: SESSION_DAYS * 86400 });
      // the account record never expires: it lists the account's orders, and its plan is under sub:google:<id>
      const key = 'account:google:' + user.id;
      const acct = (await env.DATA.get(key, 'json')) || { created: new Date().toISOString(), orders: [] };
      await env.DATA.put(key, JSON.stringify({ ...acct, name: user.name, email, picture: user.picture, lastLogin: new Date().toISOString() }));
      const res = back('?login=ok');
      res.headers.append('Set-Cookie', setCookie('sid', sid, SESSION_DAYS * 86400));
      return res;
    } catch (e) {
      console.error('google sign-in', e);
      return back('?login=failed');
    }
  }
  if (path === '/api/auth/me') {
    const user = await sessionOf(req, env);
    if (!user) return json({ user: null, ready: loginReady(env) });
    return json({ user: publicUser(user), plan: await planStatus(env, 'google:' + user.id), ready: true });
  }
  if (path === '/api/auth/logout') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    const sid = cookie(req, 'sid');
    if (/^[0-9a-f]{64}$/.test(sid)) await env.DATA.delete('session:' + sid);
    return json({ ok: true }, 200, { 'Set-Cookie': setCookie('sid', '', 0) });
  }
  return json({ error: 'Not found.' }, 404);
}

// ---------- plan orders (robloxservice.com/plans/) ----------
// The buyer sends the plan's price with bKash / Nagad Send Money to PAY_NUMBER and enters the transaction ID. The order
// is saved for their Google account and emailed to the owner. Nothing unlocks until the owner has checked the payment
// and pressed "Confirm payment" in robloxservice.com/admin/ or reviews-admin.html (orders() -> setGrant); the page can't unlock anything itself.
// A transaction ID can be used for one order only.
const TXN_RE = /^[A-Z0-9]{8,20}$/;
const MAX_PENDING = 3;
const normTxn = (v) => field(v, 40).replace(/[\s-]+/g, '').toUpperCase();
const planKey = (item) => Object.keys(SALE_PLANS).find((k) => SALE_PLANS[k] === item) || null;

// pages call these only from robloxservice.com, signed in
async function planUser(req, env) {
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return { deny: json({ error: 'Not allowed.' }, 403) };
  if (!loginReady(env)) return { deny: json({ error: NOT_READY }, 503) };
  const user = await sessionOf(req, env);
  if (!user) return { deny: json({ error: 'Sign in with Google first.', needLogin: true }, 401) };
  const key = 'account:google:' + user.id;
  const acct = (await env.DATA.get(key, 'json')) || { created: new Date().toISOString(), orders: [] };
  return { user, key, acct };
}

// the account's orders, newest first, with whether each payment has been confirmed
async function myOrders(env, acct) {
  const ids = (acct.orders || []).slice(-30);
  const list = await Promise.all(ids.map(async (id) => {
    const [o, paid] = await Promise.all([env.DATA.get('order:' + id, 'json'), env.DATA.get('paid:' + id)]);
    if (!o) return null;
    return {
      orderId: id, item: o.item, plan: planKey(o.item), days: PLANS[o.item] || null, price: o.price, payment: o.payment,
      transactionId: o.transactionId, date: o.date, paid: Boolean(paid), paidAt: paid || null, moved: Boolean(o.claimedAt),
    };
  }));
  return list.filter(Boolean).sort((a, b) => b.date.localeCompare(a.date));
}

async function planOrder(req, env) {
  if (!['GET', 'POST'].includes(req.method)) return json({ error: 'Method not allowed.' }, 405);
  const who = await planUser(req, env);
  if (who.deny) return who.deny;
  const { user, key, acct } = who;
  const mine = await myOrders(env, acct);
  if (req.method === 'GET') return json({ orders: mine, plan: await planStatus(env, 'google:' + user.id) });

  let b;
  try { b = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const item = SALE_PLANS[b.plan];
  if (!item) return json({ error: 'Pick a plan.' }, 400);
  const payment = field(b.payment, 10);
  if (!['bKash', 'Nagad'].includes(payment)) return json({ error: 'Pick bKash or Nagad.' }, 400);
  const transactionId = normTxn(b.transactionId);
  if (!TXN_RE.test(transactionId)) return json({ error: `Enter the transaction ID from your ${payment} receipt (8 to 20 letters and numbers).` }, 400);
  if (mine.filter((o) => !o.paid).length >= MAX_PENDING) {
    return json({ error: `You have ${MAX_PENDING} orders waiting for confirmation. We'll check them soon; contact us if it's taking long.` }, 429);
  }
  const txnKey = 'txn:' + payment + ':' + transactionId;
  const usedBy = await env.DATA.get(txnKey);
  if (usedBy) {
    return json({ error: mine.some((o) => o.orderId === usedBy)
      ? `You already sent this transaction ID with order ${usedBy}. It unlocks once the payment is confirmed.`
      : 'That transaction ID has already been used for an order. Check the ID on your receipt.' }, 409);
  }

  const order = {
    item, payment, transactionId,
    price: '৳' + PLAN_PRICES[item].toLocaleString('en-US') + ' (' + payment + ')',
    email: user.email, username: user.name,
    googleSub: user.id, googleEmail: user.email, googleName: user.name,
    notes: field(b.notes, 500),
  };
  let orderId;
  for (let i = 0; i < 5; i++) {
    const rand = crypto.getRandomValues(new Uint8Array(6));
    orderId = '3I-' + Array.from(rand, (x) => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[x % 34]).join('');
    if (!(await env.DATA.get('order:' + orderId))) break;
  }
  order.orderId = orderId;
  order.date = new Date().toISOString();
  await env.DATA.put('order:' + orderId, JSON.stringify(order));
  await env.DATA.put(txnKey, orderId);
  await env.DATA.put(key, JSON.stringify({ ...acct, orders: [...(acct.orders || []), orderId] }));
  const days = PLANS[item];
  await notifyOwner(env, 'New plan order ' + orderId + ': ' + item + ' (' + order.price + ')', [
    'New plan order on robloxservice.com/plans/',
    '',
    'Order ID:        ' + orderId,
    'Plan:            ' + item + ' (' + days + (days === 1 ? ' day' : ' days') + ', every tool)',
    'Price:           ' + order.price,
    'Transaction ID:  ' + transactionId,
    'Google account:  ' + user.name + ' <' + user.email + '>',
    'Notes:           ' + (order.notes || '-'),
    '',
    'Check that ' + order.price.split(' ')[0] + ' arrived in ' + payment + ' with this transaction ID, then press "Confirm payment" at https://robloxservice.com/admin/',
    'That unlocks every tool on robloxservice.com for this Google account; the days start when you confirm.',
  ], user.email).catch((e) => console.error('plan email', e));
  return json({ ok: true, orderId });
}

// A plan bought with the old Discord login. The buyer proves it's theirs with its order ID and the transaction ID
// they paid with; what's left of it moves to their Google account, keeping the day it was confirmed. Once only.
async function planClaim(req, env) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const who = await planUser(req, env);
  if (who.deny) return who.deny;
  const { user, key, acct } = who;
  let b;
  try { b = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const orderId = field(b.orderId, 20).toUpperCase();
  const txn = normTxn(b.transactionId);
  const order = /^3I-[A-Z0-9]{4,10}$/.test(orderId) && txn ? await env.DATA.get('order:' + orderId, 'json') : null;
  if (!order || !PLANS[order.item] || !order.discordId || normTxn(order.transactionId) !== txn) {
    return json({ error: "That order ID and transaction ID don't match a plan bought with Discord." }, 404);
  }
  if (order.googleSub) {
    return json({ error: order.googleSub === user.id ? 'That plan is already on this Google account.' : 'That plan has already been moved to another Google account.' }, 409);
  }
  const paidAt = await env.DATA.get('paid:' + orderId);
  if (!paidAt) return json({ error: "That order's payment hasn't been confirmed yet. Try again once it is." }, 409);
  const old = 'discord:' + order.discordId;
  const oldSub = (await env.DATA.get('sub:' + old, 'json')) || { grants: [] };
  const was = oldSub.grants.find((g) => g.orderId === orderId);
  await env.DATA.put('sub:' + old, JSON.stringify({ grants: oldSub.grants.filter((g) => g.orderId !== orderId) }));
  Object.assign(order, { googleSub: user.id, googleEmail: user.email, googleName: user.name, claimedAt: new Date().toISOString() });
  await env.DATA.put('order:' + orderId, JSON.stringify(order));
  await env.DATA.put(key, JSON.stringify({ ...acct, orders: [...new Set([...(acct.orders || []), orderId])] }));
  const unlock = await setGrant(env, order, true, was ? was.paidAt : paidAt);
  return json({ ok: true, orderId, until: unlock.until });
}

async function robloxAudio(req, env, path) {
  // fetch() from this site's pages sends Sec-Fetch-Site: same-origin; this keeps other sites from using the relay
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return json({ error: 'Not allowed.' }, 403);
  const url = new URL(req.url);

  if (path === '/api/roblox/user') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    let body;
    try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
    try { return json(await lookupUser(String(body.username || '').trim())); }
    catch (e) { return json({ error: e instanceof LookupRefusal ? e.message : "Couldn't look up that username. Enter your user ID instead." }, e instanceof LookupRefusal ? 404 : 502); }
  }

  // the connected account's name and picture for the dashboard card (public data, no key)
  if (path === '/api/roblox/profile') {
    const id = url.searchParams.get('id') || '';
    const group = url.searchParams.get('type') === 'group';
    if (!/^\d{1,20}$/.test(id)) return json({ error: 'Bad id.' }, 400);
    return json(await robloxProfile(id, group));
  }
  // the connected account's or group's public games, so the game tools can offer a list instead of asking for a link
  if (path === '/api/roblox/games') {
    const id = url.searchParams.get('id') || '';
    const group = url.searchParams.get('type') === 'group';
    if (!/^\d{1,20}$/.test(id)) return json({ error: 'Bad id.' }, 400);
    return json({ games: await creatorGames(id, group) });
  }

  const key = (req.headers.get('x-roblox-key') || '').trim();
  if (!key || key.length > 4000) return json({ error: 'Connect your Roblox account first.' }, 401);
  const auth = { 'x-api-key': key };

  if (path === '/api/roblox/upload') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    const type = req.headers.get('content-type') || '';
    if (!type.startsWith('multipart/form-data')) return json({ error: 'Bad request.' }, 400);
    if (Number(req.headers.get('content-length') || 0) > MAX_UPLOAD) return json({ error: 'The file is over 20 MB.' }, 413);
    // an Audio asset with an MP3 file (Audio Converter), or an Image / Decal with a picture
    // (Bulk Image Uploader, Clothing Previewer); nothing else goes through
    let form;
    try { form = await req.formData(); } catch { return json({ error: 'Bad request.' }, 400); }
    const file = form.get('fileContent');
    let meta;
    try { meta = JSON.parse(String(form.get('request') || '')); } catch { return json({ error: 'Bad request.' }, 400); }
    if (!(file instanceof File) || file.size > MAX_UPLOAD || !['Audio', 'Image', 'Decal'].includes(meta.assetType)) return json({ error: 'Bad request.' }, 400);
    if (meta.assetType !== 'Audio') {
      // pictures need the Google sign-in. A 585x559 clothing template (the Clothing Previewer) is always free; any
      // other picture (the Bulk Image Uploader) counts toward the week's free bulk upload, unless there's a plan
      if (!IMAGE_TYPES[file.type]) return json({ error: 'Images must be PNG, JPG, BMP or TGA.' }, 400);
      const size = imageSize(new Uint8Array(await file.slice(0, 262144).arrayBuffer()));
      const template = Boolean(size && size.w === 585 && size.h === 559);
      const g = await gate(req, env, { free: template ? null : 'images' });
      if (g.deny) return g.deny;
      const out = new FormData();
      out.append('request', JSON.stringify(meta));
      out.append('fileContent', new File([file], 'image.' + IMAGE_TYPES[file.type], { type: file.type }));
      const res = await robloxPassOn(ROBLOX_ASSETS + '/assets', { method: 'POST', headers: auth, body: out });
      if (res.ok) await g.count();
      return res;
    }
    // audio uploads need a Google sign-in; the free uploads and plans are counted per Google account.
    // Until Google sign-in is set up (no GOOGLE_CLIENT_ID / SECRET), uploading is closed; converting still works.
    if (!loginReady(env)) return json({ error: NOT_READY }, 503);
    const user = await sessionOf(req, env);
    if (!user) return json({ error: 'Sign in with Google to upload.', needLogin: true }, 401);
    const creator = 'google:' + user.id;
    const plan = await planStatus(env, creator);
    if (!plan.active && plan.left <= 0) {
      return json({ error: `You've used your ${FREE_UPLOADS} free uploads. Get a plan for unlimited uploads.`, needPlan: true, plan }, 402);
    }
    const out = new FormData();
    // a plain text field: sent as a Blob it becomes a file part, and Roblox answers "Request body cannot be empty"
    out.append('request', JSON.stringify(meta));
    out.append('fileContent', new File([file], 'audio.mp3', { type: 'audio/mpeg' }));
    const res = await robloxPassOn(ROBLOX_ASSETS + '/assets', { method: 'POST', headers: auth, body: out });
    // only an upload Roblox accepted counts
    if (res.ok) await env.DATA.put('uses:' + creator, String(plan.used + 1));
    return res;
  }
  if (path === '/api/roblox/operation') {
    const id = url.searchParams.get('id') || '';
    if (!/^[\w-]{1,100}$/.test(id)) return json({ error: 'Bad operation ID.' }, 400);
    return robloxPassOn(ROBLOX_ASSETS + '/operations/' + id, { headers: auth });
  }
  if (path === '/api/roblox/asset') {
    const id = url.searchParams.get('id') || '';
    if (!/^\d{1,20}$/.test(id)) return json({ error: 'Bad asset ID.' }, 400);
    const res = await robloxPassOn(`${ROBLOX_ASSETS}/assets/${id}?readMask=moderationResult`, { headers: auth });
    if (!res.ok) return res;
    const body = await res.json();
    return json({ assetId: id, moderationState: (body.moderationResult || {}).moderationState || 'Reviewing' });
  }
  return (await robloxTools(req, env, path, url, auth)) || json({ error: 'Not found.' }, 404);
}

// ---------- the tools' settings and history, kept with the Google account (robloxservice/rs-sync.js) ----------
// Plans and orders already belong to the account; this keeps the rest the tools remember, so signing in on another
// device brings it back: each tool's Roblox API key ("Remember" ticked) and the account or group it's for, the game
// picked in each tool, the conversions, voice lines and image uploads made, and a few choices. Only these names are
// taken (DATA_NAMES). Each value is stamped with the time it arrived here, which is what the pages compare, so the
// clocks of different devices don't matter.
// The API keys (KEY_NAMES) are encrypted before they're saved (AES-GCM, see sealKey), so KV never holds one as plain
// text, and each one only opens for the account and name it was saved under. Only the signed-in account gets its keys
// back (GET, same-origin only). The encryption key is made from GOOGLE_CLIENT_SECRET: if that secret is ever replaced,
// the saved keys can't be opened any more and are left out, so people paste their keys once more.
const DATA_NAMES = /^(ac\.cfg|ac\.jobs|tts\.done|tts\.prefs|bi\.done|sc\.topic|rs\.cfg\.[a-z]{3,12}|rs\.game\.[a-z]{3,12}|ac\.key|rs\.key\.[a-z]{3,12})$/;
const KEY_NAMES = /^(ac\.key|rs\.key\.[a-z]{3,12})$/;
const DATA_ONE = 256 * 1024;          // one value, as JSON
const DATA_ALL = 1024 * 1024;         // everything one account keeps
const KEY_MAX = 8192;                 // one Roblox API key, in characters
// the same short tag for the same account, so a browser can tell whose copy it has without seeing the Google ID
async function ownerTag(id) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('robloxservice-data:' + id));
  return [...new Uint8Array(h).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// the AES key the saved Roblox keys are encrypted with
async function vaultKey(env) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(env.GOOGLE_CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('robloxservice.com'), info: enc.encode('roblox api keys') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
// a Roblox key -> "iv.ciphertext" (base64), tied to this account and name
async function sealKey(vault, id, name, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id + ':' + name) }, vault, new TextEncoder().encode(value));
  return b64(iv) + '.' + b64(new Uint8Array(ct));
}
// back to the key, or null if it can't be opened (another account's, changed, or made with an older secret)
async function openKey(vault, id, name, sealed) {
  try {
    const [iv, ct] = String(sealed).split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(id + ':' + name) }, vault, unb64(ct));
    return new TextDecoder().decode(pt);
  } catch { return null; }
}
async function myData(req, env) {
  if (!['GET', 'POST'].includes(req.method)) return json({ error: 'Method not allowed.' }, 405);
  const who = await planUser(req, env);   // from robloxservice.com, signed in
  if (who.deny) return who.deny;
  const id = who.user.id, key = 'data:google:' + id;
  const [owner, saved, vault] = await Promise.all([ownerTag(id), env.DATA.get(key, 'json'), vaultKey(env)]);
  const data = saved && typeof saved === 'object' ? saved : {};
  if (req.method === 'GET') {
    // the keys opened for their owner; one that can't be opened is left out, as if it was never saved
    const out = {};
    for (const [name, e] of Object.entries(data)) {
      if (!e || typeof e !== 'object') continue;
      if (!('sealed' in e)) { out[name] = e; continue; }
      const v = e.sealed === null ? null : await openKey(vault, id, name, e.sealed);
      if (e.sealed === null || v !== null) out[name] = { v, at: e.at };
    }
    return json({ owner, data: out }, 200, { 'Cache-Control': 'no-store' });
  }
  if (Number(req.headers.get('content-length') || 0) > DATA_ALL * 2) return json({ error: 'Too much at once.' }, 413);
  let body;
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const put = body && body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : null;
  if (!put) return json({ error: 'Bad request.' }, 400);
  const at = {}, now = Date.now();
  for (const [name, v] of Object.entries(put).slice(0, 40)) {
    if (!DATA_NAMES.test(name) || v === undefined) continue;
    if (KEY_NAMES.test(name)) {
      if (v !== null && (typeof v !== 'string' || !v.trim() || v.length > KEY_MAX)) continue;
      data[name] = { sealed: v === null ? null : await sealKey(vault, id, name, v), at: now };
    } else {
      if (v !== null && JSON.stringify(v).length > DATA_ONE) continue;
      data[name] = { v, at: now };
    }
    at[name] = now;
  }
  if (JSON.stringify(data).length > DATA_ALL) return json({ error: 'Too much saved for this account.' }, 413);
  if (Object.keys(at).length) await env.DATA.put(key, JSON.stringify(data));
  return json({ owner, at });
}

// ---------- the other creator tools on robloxservice.com ----------
// Text to Speech, Game Pass Creator, Data Store Editor and Server Control call these. Same rules as the
// Audio Converter: the visitor's own key in X-Roblox-Key (not logged here), a Google sign-in,
// fixed Roblox endpoints only, and only from this site's pages. Without a plan, new voice lines and new passes /
// products count toward FREE, and the Data Store Editor and Server Control answer 402 (see gate()).
// Every call names the game (universe) it works on with ?universeId=.
const ROBLOX_API = 'https://apis.roblox.com';
const NUM_ID = /^\d{1,20}$/;
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/bmp': 'bmp', 'image/tga': 'tga', 'image/x-tga': 'tga' };
// what the key needs for each tool, named the way Creator Hub's API key page names them
const NEEDS = {
  speech: 'universe: Write and asset: Read and Write for this game',
  passes: 'game-pass: Read and Write for this game',
  products: 'developer-product: Read and Write for this game',
  datastores: 'universe-datastores.control: List, universe-datastores.objects: List, Read, Update and Delete, and universe-datastores.versions: List and Read for this game',
  message: 'universe-messaging-service: Publish for this game',
  restart: 'universe: Write for this game',
};
const TOOL_ROUTES = ['speech', 'passes', 'products', 'datastores', 'entries', 'entry', 'revisions', 'message', 'restart'];

async function robloxTools(req, env, path, url, auth) {
  const tool = path.slice('/api/roblox/'.length);
  if (!TOOL_ROUTES.includes(tool)) return null;
  // making a voice line or a pass / product counts; looking at what's there doesn't
  const free = req.method !== 'POST' ? null : tool === 'speech' ? 'speech' : tool === 'passes' || tool === 'products' ? 'passes' : null;
  const g = await gate(req, env, { free, planOnly: PLAN_ONLY[tool] || '' });
  if (g.deny) return g.deny;
  const counted = async (res) => { if (res.ok) await g.count(); return res; };
  const bad = (error = 'Bad request.') => json({ error }, 400);
  const notAllowed = () => json({ error: 'Method not allowed.' }, 405);
  const universe = url.searchParams.get('universeId') || '';
  if (!NUM_ID.test(universe)) return bad('Pick a game first.');
  const base = `${ROBLOX_API}/cloud/v2/universes/${universe}`;
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const readJson = async () => { try { return await req.json(); } catch { return null; } };
  const postJson = (to, data, need) => robloxPassOn(to, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }, need);
  const token = url.searchParams.get('pageToken') || '';
  if (token.length > 1000) return bad();
  const page = token ? '&pageToken=' + encodeURIComponent(token) : '';

  // Text to Speech: Roblox turns English text into an audio asset; the answer is an Operation (see /api/roblox/operation)
  if (tool === 'speech') {
    if (req.method !== 'POST') return notAllowed();
    const b = await readJson();
    if (!b) return bad();
    const words = text(b.text, 300), voiceId = String(b.voiceId ?? ''), pitch = Number(b.pitch), speed = Number(b.speed);
    if (!words) return bad('Type what the voice should say.');
    if (!/^\d{1,4}$/.test(voiceId) || !Number.isFinite(pitch) || Math.abs(pitch) > 24 || !(speed >= 0.5 && speed <= 2)) return bad();
    return counted(await postJson(`${base}:generateSpeechAsset`, { text: words, speechStyle: { voiceId, pitch, speed } }, NEEDS.speech));
  }

  // Game Pass Creator: list a game's passes / developer products, or create one (name, description, price, icon)
  if (tool === 'passes' || tool === 'products') {
    const passes = tool === 'passes';
    const root = passes ? `${ROBLOX_API}/game-passes/v1/universes/${universe}/game-passes`
      : `${ROBLOX_API}/developer-products/v2/universes/${universe}/developer-products`;
    const need = passes ? NEEDS.passes : NEEDS.products;
    if (req.method === 'GET') return robloxPassOn(`${root}/creator?pageSize=50${page}`, { headers: auth }, need);
    if (req.method !== 'POST') return notAllowed();
    if (!(req.headers.get('content-type') || '').startsWith('multipart/form-data')) return bad();
    if (Number(req.headers.get('content-length') || 0) > 6 * 1024 * 1024) return json({ error: 'The icon is over 5 MB.' }, 413);
    let form;
    try { form = await req.formData(); } catch { return bad(); }
    const name = text(form.get('name'), 120);
    if (!name) return bad('Every item needs a name.');
    const out = new FormData();
    out.append('name', name);
    const description = text(form.get('description'), 1000);
    if (description) out.append('description', description);
    const price = text(form.get('price'), 12);
    if (price) {
      if (!/^\d{1,9}$/.test(price)) return bad('Prices are whole numbers of Robux.');
      out.append('price', price);
    }
    for (const flag of ['isForSale', 'isRegionalPricingEnabled']) {
      const v = form.get(flag);
      if (v === 'true' || v === 'false') out.append(flag, v);
    }
    const icon = form.get('imageFile');
    if (icon instanceof File && icon.size) {
      if (icon.size > 5 * 1024 * 1024 || !IMAGE_TYPES[icon.type]) return bad('Icons must be PNG, JPG or BMP under 5 MB.');
      out.append('imageFile', new File([icon], 'icon.' + IMAGE_TYPES[icon.type], { type: icon.type }));
    }
    return counted(await robloxPassOn(root, { method: 'POST', headers: auth, body: out }, need));
  }

  // Data Store Editor: data stores -> keys -> one entry (read, save, delete) and its earlier versions
  if (['datastores', 'entries', 'entry', 'revisions'].includes(tool)) {
    const need = NEEDS.datastores;
    const prefix = url.searchParams.get('prefix') || '';
    if (prefix.length > 50 || /["\\]/.test(prefix)) return bad("Search text can't have quotes or backslashes.");
    const filter = prefix ? '&filter=' + encodeURIComponent(`id.startsWith("${prefix}")`) : '';
    if (tool === 'datastores') {
      if (req.method !== 'GET') return notAllowed();
      return robloxPassOn(`${base}/data-stores?maxPageSize=100${filter}${page}`, { headers: auth }, need);
    }
    const store = url.searchParams.get('store') || '', scope = url.searchParams.get('scope') || 'global';
    if (!store || store.length > 50 || scope.length > 50) return bad('Pick a data store.');
    const entries = `${base}/data-stores/${encodeURIComponent(store)}/scopes/${encodeURIComponent(scope)}/entries`;
    if (tool === 'entries') {
      if (req.method !== 'GET') return notAllowed();
      return robloxPassOn(`${entries}?maxPageSize=100${filter}${page}`, { headers: auth }, need);
    }
    const key = url.searchParams.get('key') || '';
    if (!key || key.length > 50) return bad('Enter a key (up to 50 characters).');
    const entry = `${entries}/${encodeURIComponent(key)}`;
    if (tool === 'revisions') {
      if (req.method !== 'GET') return notAllowed();
      return robloxPassOn(`${entry}:listRevisions?maxPageSize=50${page}`, { headers: auth }, need);
    }
    if (req.method === 'GET') {
      // a key with @ in it needs @latest, or Roblox reads the part after @ as a version
      const revision = url.searchParams.get('revision') || '';
      if (revision && !/^[\w.:-]{1,100}$/.test(revision)) return bad();
      const at = revision ? '@' + revision : key.includes('@') ? '@latest' : '';
      return robloxPassOn(entry + at, { headers: auth }, need);
    }
    if (key.includes('@')) return bad('Keys with @ in them can be viewed here but not changed.');
    if (req.method === 'PATCH') {
      if (Number(req.headers.get('content-length') || 0) > 4.5 * 1024 * 1024) return json({ error: 'Data store values can be up to 4 MB.' }, 413);
      const b = await readJson();
      if (!b || !('value' in b)) return bad();
      // Roblox clears users and attributes that aren't sent, so the editor sends back what it loaded
      const data = { value: b.value };
      if (Array.isArray(b.users)) data.users = b.users.filter((x) => /^users\/\d{1,20}$/.test(String(x))).slice(0, 4);
      if (b.attributes && typeof b.attributes === 'object' && !Array.isArray(b.attributes)) data.attributes = b.attributes;
      // with the etag, Roblox refuses the save if the entry changed since it was loaded (for example in game)
      if (typeof b.etag === 'string' && b.etag.length < 300) data.etag = b.etag;
      const create = url.searchParams.get('create') === '1' ? '?allowMissing=true' : '';
      return robloxPassOn(entry + create, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }, need);
    }
    if (req.method === 'DELETE') return robloxPassOn(entry, { method: 'DELETE', headers: auth }, need);
    return notAllowed();
  }

  // Server Control: a message to every live server (MessagingService), or restart the game's servers
  if (tool === 'message') {
    if (req.method !== 'POST') return notAllowed();
    const b = await readJson();
    if (!b) return bad();
    const topic = text(b.topic, 80), message = String(b.message ?? '');
    if (!topic) return bad('Enter the topic your game listens to.');
    if (!message.trim()) return bad('Type a message.');
    if (new TextEncoder().encode(message).length > 1024) return bad('Messages can be up to 1 KB.');
    return postJson(`${base}:publishMessage`, { topic, message }, NEEDS.message);
  }
  if (tool === 'restart') {
    if (req.method !== 'POST') return notAllowed();
    const b = await readJson();
    if (!b) return bad();
    const data = { closeAllVersions: Boolean(b.closeAllVersions) };
    if (b.bleedOffServers) {
      const minutes = Number(b.bleedOffDurationMinutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) return bad('Pick 1 to 60 minutes.');
      Object.assign(data, { bleedOffServers: true, bleedOffDurationMinutes: minutes });
    }
    return postJson(`${base}:restartServers`, data, NEEDS.restart);
  }
  return null;
}

// ---------- robloxservice.com ----------
// The same Worker serves robloxservice.com from the robloxservice/ folder; /assets/ (theme, fonts, icons) is shared
// with 3iaw.com. www.robloxservice.com redirects to robloxservice.com, and the folder isn't reachable from 3iaw.com.
const RS_HOSTS = ['robloxservice.com', 'www.robloxservice.com'];

// Experience Image Downloader: place ID -> the experience's name, icon (512x512) and thumbnails (768x432).
// Public data only; roblox.com first, roproxy.com when Roblox answers Cloudflare with 429 (see robloxGet).
async function experienceImages(url) {
  const placeId = url.searchParams.get('placeId') || '';
  if (!/^\d{1,20}$/.test(placeId)) return json({ error: 'Paste a Roblox game link or place ID.' }, 400);
  const uni = await robloxGet(`https://apis.{host}/universes/v1/places/${placeId}/universe`);
  const universeId = uni && uni.universeId;
  if (!universeId) return json({ error: "Couldn't find an experience with that place ID." }, 404);
  const [games, icons, thumbs] = await Promise.all([
    robloxGet(`https://games.{host}/v1/games?universeIds=${universeId}`),
    robloxGet(`https://thumbnails.{host}/v1/games/icons?universeIds=${universeId}&returnPolicy=PlaceHolder&size=512x512&format=Png&isCircular=false`),
    robloxGet(`https://thumbnails.{host}/v1/games/multiget/thumbnails?universeIds=${universeId}&countPerUniverse=25&defaults=true&size=768x432&format=Png&isCircular=false`),
  ]);
  const g = (games && games.data && games.data[0]) || {};
  const icon = icons && icons.data && icons.data[0];
  const shots = ((thumbs && thumbs.data && thumbs.data[0] && thumbs.data[0].thumbnails) || [])
    .filter((t) => t.state === 'Completed' && t.imageUrl).map((t) => t.imageUrl);
  return json({
    placeId, universeId,
    name: g.name || null,
    creator: g.creator ? g.creator.name : null,
    icon: icon && icon.state === 'Completed' ? icon.imageUrl : null,
    thumbnails: shots,
  });
}

// downloads a Roblox image as a file. Only Roblox's image CDN is allowed, so this can't fetch anything else.
async function rbxImage(url) {
  let src;
  try { src = new URL(url.searchParams.get('url') || ''); } catch { return json({ error: 'Bad image.' }, 400); }
  if (src.protocol !== 'https:' || !/^t[a-z0-9]*\.rbxcdn\.com$/.test(src.hostname)) return json({ error: 'Bad image.' }, 400);
  const name = (url.searchParams.get('name') || 'roblox-image').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || 'roblox-image';
  let res;
  try { res = await fetch(src.toString(), { cf: { cacheTtl: 86400, cacheEverything: true } }); } catch { return json({ error: "Couldn't get that image." }, 502); }
  // Roblox sends e.g. image/Png, so compare in lower case
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !type.startsWith('image/')) return json({ error: "Couldn't get that image." }, 502);
  const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
  return new Response(res.body, { headers: {
    'Content-Type': type,
    'Content-Disposition': `attachment; filename="${name}.${ext}"`,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  } });
}
async function robloxService(req, env, url) {
  if (url.hostname.startsWith('www.')) return Response.redirect('https://robloxservice.com' + url.pathname + url.search, 301);
  let p = url.pathname;
  // the tools' first addresses, kept working for old links and search results
  const moved = { '/clothing': '/roblox-clothing-previewer/', '/experience': '/roblox-game-images/' }[p.replace(/\/$/, '')];
  if (moved) return Response.redirect(url.origin + moved + url.search, 301);
  if (p === '/api/experience') return experienceImages(url);
  if (p === '/api/image') return rbxImage(url);
  // the Audio Converter (robloxservice/roblox-audio-converter/)
  if (p === '/api/youtube') return youtubeAudio(req, env);
  if (p.startsWith('/api/roblox/')) return robloxAudio(req, env, p);
  if (p.startsWith('/api/auth/')) return auth(req, env, p);
  // the plans page (robloxservice/plans/): order a plan, see your orders, move a plan bought with Discord
  if (p === '/api/plan-order') return planOrder(req, env);
  if (p === '/api/plan-claim') return planClaim(req, env);
  // the tools' settings and history for the signed-in Google account (robloxservice/rs-sync.js)
  if (p === '/api/me/data') return myData(req, env);
  // the contact page (robloxservice/contact/): the same message handler as 3iaw.com, labelled with this site
  if (p === '/api/contact') return contact(req, env);
  // the owner's page (robloxservice/admin/): plan orders and this site's messages, with the same admin key as 3iaw.com
  if (p === '/api/admin/orders') return orders(req, env, 'robloxservice.com');
  if (p.startsWith('/api/')) return json({ error: 'Not found.' }, 404);
  if (!p.startsWith('/assets/')) {   // robloxservice.com has its own favicon, icons and logo
    // folders end with "/" so their index.html is served without a redirect
    if (!p.endsWith('/') && !/\.[a-z0-9]+$/i.test(p)) return Response.redirect(url.origin + p + '/' + url.search, 301);
    p = '/robloxservice' + p;
  }
  const res = await env.ASSETS.fetch(new Request(new URL(p + url.search, url.origin), req));
  const loc = res.headers.get('location');
  if (loc && loc.includes('/robloxservice/')) {
    return new Response(null, { status: res.status, headers: { Location: loc.replace('/robloxservice/', '/') } });
  }
  return res;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (RS_HOSTS.includes(url.hostname)) return robloxService(req, env, url);
    const path = url.pathname;
    if (path === '/robloxservice' || path.startsWith('/robloxservice/')) return new Response('Not found', { status: 404 });
    // the Audio Converter moved to robloxservice.com. Old links land on /roblox-audio-converter
    // (roblox-audio-converter.html), which sends the visitor there with what the converter saved in their browser.
    if (['/audio', '/audio.html', '/roblox-audio-converter/'].includes(path)) {
      return Response.redirect(url.origin + '/roblox-audio-converter' + url.search, 301);
    }
    if (path === '/api/roblox-stats') return robloxStats();
    if (path === '/api/reviews') return reviews(req, env);
    if (path === '/api/order') return placeOrder(req, env);
    if (path === '/api/contact') return contact(req, env);
    if (path === '/api/orders') return orders(req, env);
    if (path.startsWith('/api/')) return json({ error: 'Not found.' }, 404);
    return env.ASSETS.fetch(req);
  },
};
