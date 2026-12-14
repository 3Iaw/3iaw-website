// Audio Converter (robloxservice.com/roblox-audio-converter/). Everything runs in the visitor's browser:
//   decode (Web Audio, 44.1 kHz) -> speed / pitch (SoundTouch) -> amplify + limiter -> MP3 (LAME)
// Roblox calls go through the Worker (/api/roblox/*) because Roblox doesn't allow them from browsers.
// The visitor's API key is sent only with those calls (the Worker doesn't log it); with Remember ticked it's also saved,
// encrypted, with the Google account.
// The rest it remembers (which Roblox account the key is for, the conversions) is also kept with the Google account,
// so it comes back on any device where the visitor signs in (/rs-sync.js, the same as robloxservice.com's other tools).
import { SoundTouch, SimpleFilter } from 'https://cdn.jsdelivr.net/npm/soundtouchjs@0.3.0/dist/soundtouch.js';
import { startI18n, setLang } from './audio-i18n.js';
import { touched, onSynced } from '/rs-sync.js';
import { accountBar, loadMe, refreshMe as kitRefreshMe, logout as kitLogout, currentMe, robloxName, track } from '/rs-kit.js';

const LAME_URL = 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js';
const RATE = 44100;
const MAX_SECONDS = 400;             // longest converted audio (6:40), under Roblox's 7:00 limit
const MAX_BYTES = 20 * 1024 * 1024;  // Roblox audio file size limit
const KBPS = 192;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pause = () => new Promise((r) => setTimeout(r, 0));

// ---------- storage (every access can throw in private mode) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} touched(k); },
  del(k) { try { localStorage.removeItem(k); } catch {} touched(k); },
};
// a key saved without "Remember" lives in this tab only (sessionStorage rs.key), shared with robloxservice.com's other tools (/rs-kit.js)
const tabKey = {
  get() { try { return JSON.parse(sessionStorage.getItem('rs.key')) || ''; } catch { return ''; } },
  set(v) { try { if (v) sessionStorage.setItem('rs.key', JSON.stringify(v)); else sessionStorage.removeItem('rs.key'); } catch {} },
};
let sessionKey = store.get('ac.key', '') || tabKey.get();
let cfg = store.get('ac.cfg', { creatorType: 'user', creatorId: '' });
let jobs = store.get('ac.jobs', []);
const outputs = new Map(); // job id -> { blob, url } (memory only)
// a conversion can't survive a reload, since the file was only in memory
const settle = (list) => list.forEach((j) => { if (['convert', 'upload'].includes(j.stage)) Object.assign(j, { stage: 'error', failedStage: j.stage, error: 'Interrupted by a page reload.' }); });
settle(jobs);
const saveJobs = () => store.set('ac.jobs', jobs.slice(0, 100));
const connected = () => Boolean(sessionKey && cfg.creatorId);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800);
}

// ---------- Roblox through the Worker ----------
async function roblox(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.key !== false) {
    if (!sessionKey) throw new Error('Connect your Roblox account first.');
    headers['X-Roblox-Key'] = sessionKey;
  }
  let r;
  try { r = await fetch('/api/roblox/' + path, { method: opts.method || 'GET', body: opts.body, headers }); }
  catch { throw new Error("Couldn't reach robloxservice.com. Check your internet and try again."); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    // needLogin / needPlan: the upload limit (Google sign-in, 2 free uploads, then a plan)
    const e = new Error(body.error || ('Roblox error ' + r.status));
    e.needLogin = Boolean(body.needLogin); e.needPlan = Boolean(body.needPlan);
    throw e;
  }
  return body;
}

// ---------- audio processing ----------
let lamePromise;
function loadLame() {
  if (window.lamejs) return Promise.resolve(window.lamejs);
  lamePromise = lamePromise || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = LAME_URL; s.async = true;
    s.onload = () => resolve(window.lamejs);
    s.onerror = () => { lamePromise = null; reject(new Error("Couldn't load the MP3 encoder. Check your internet and try again.")); };
    document.head.appendChild(s);
  });
  return lamePromise;
}

async function decode(file) {
  const data = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(2, 1, RATE); // decodeAudioData resamples to the context's rate
  try { return await ctx.decodeAudioData(data); }
  catch { throw new Error("This file couldn't be read as audio. Try an MP3, WAV or OGG file."); }
}

// speed, mode ('tempo' keeps pitch, 'pitch' lets pitch follow speed), semitones on top
async function stretch(L, R, s, onProgress) {
  const st = new SoundTouch();
  st.rate = s.mode === 'pitch' ? s.speed : 1;
  st.tempo = s.mode === 'pitch' ? 1 : s.speed;
  st.pitchSemitones = s.pitch;
  const len = L.length;
  const pad = RATE; // a second of silence pushes the last samples out of SoundTouch's buffers
  const source = {
    extract(target, numFrames, position) {
      const n = Math.min(numFrames, len + pad - position);
      for (let i = 0; i < n; i++) {
        const p = position + i;
        target[i * 2] = p < len ? L[p] : 0;
        target[i * 2 + 1] = p < len ? R[p] : 0;
      }
      return Math.max(0, n);
    },
  };
  const filter = new SimpleFilter(source, st);
  const want = Math.round(len / s.speed);
  const outL = new Float32Array(want), outR = new Float32Array(want);
  const CHUNK = 8192, tmp = new Float32Array(CHUNK * 2);
  let n = 0, loops = 0;
  while (n < want) {
    const got = filter.extract(tmp, CHUNK);
    if (!got) break;
    const take = Math.min(got, want - n);
    for (let i = 0; i < take; i++) { outL[n + i] = tmp[i * 2]; outR[n + i] = tmp[i * 2 + 1]; }
    n += take;
    if (++loops % 16 === 0) { onProgress(n / want); await pause(); }
  }
  return [outL.subarray(0, n), outR.subarray(0, n)];
}

// gain, then a limiter (instant attack, ~80 ms release) so loud settings don't clip
function amplify(L, R, gainDb) {
  const g = Math.pow(10, gainDb / 20), limit = 0.97, release = Math.exp(-1 / (0.08 * RATE));
  let env = 0;
  for (let i = 0; i < L.length; i++) {
    const a = L[i] * g, b = R[i] * g;
    const peak = Math.max(Math.abs(a), Math.abs(b));
    env = peak > env ? peak : env * release + peak * (1 - release);
    const k = env > limit ? limit / env : 1;
    L[i] = a * k; R[i] = b * k;
  }
}

// smooth edges, so a cut never ends (or starts) with a click: a tiny fade-in, and a cosine fade-out
// (longer when the audio was cut short, e.g. at the 400 s maximum)
function fadeEdges(L, R, fadeOutSeconds) {
  const len = L.length;
  const inN = Math.min(Math.round(0.012 * RATE), len >> 3);
  for (let i = 0; i < inN; i++) {
    const g = Math.sin((i / inN) * Math.PI / 2);
    L[i] *= g; R[i] *= g;
  }
  const outN = Math.min(Math.round(fadeOutSeconds * RATE), Math.floor(len * 0.15));
  for (let i = 0; i < outN; i++) {
    // goes from 1 to 0 along half a cosine, so it eases in and lands softly on silence
    const g = 0.5 + 0.5 * Math.cos((i / (outN - 1 || 1)) * Math.PI);
    const p = len - outN + i;
    L[p] *= g; R[p] *= g;
  }
  // the very last samples are exactly zero, so the MP3 ends on silence
  for (let i = Math.max(0, len - 32); i < len; i++) { L[i] = 0; R[i] = 0; }
}

async function encodeMp3(L, R, onProgress) {
  const lame = await loadLame();
  const enc = new lame.Mp3Encoder(2, RATE, KBPS);
  const parts = [], BLOCK = 1152;
  const l16 = new Int16Array(BLOCK), r16 = new Int16Array(BLOCK);
  const toInt = (v) => (v < -1 ? -32768 : v > 1 ? 32767 : Math.round(v * (v < 0 ? 32768 : 32767)));
  for (let i = 0; i < L.length; i += BLOCK) {
    const n = Math.min(BLOCK, L.length - i);
    for (let k = 0; k < n; k++) { l16[k] = toInt(L[i + k]); r16[k] = toInt(R[i + k]); }
    const out = enc.encodeBuffer(n === BLOCK ? l16 : l16.subarray(0, n), n === BLOCK ? r16 : r16.subarray(0, n));
    if (out.length) parts.push(new Uint8Array(out));
    if ((i / BLOCK) % 300 === 0) { onProgress(i / L.length); await pause(); }
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: 'audio/mpeg' });
}

async function convert(job, file) {
  const prog = (from, span) => (f) => { job.progress = Math.round((from + f * span) * 100); render(); };
  const buf = await decode(file);
  prog(0, 0.1)(1);
  // the crop (trimStart..trimEnd, in seconds of the original), then Max Duration on top
  const start = Math.min(Math.floor((job.trimStart || 0) * RATE), buf.length);
  const end = job.trimEnd > 0 ? Math.min(Math.floor(job.trimEnd * RATE), buf.length) : buf.length;
  const maxSec = Math.min(MAX_SECONDS, job.maxSeconds || MAX_SECONDS);
  const maxIn = Math.floor(maxSec * job.speed * RATE);
  const inLen = Math.min(end - start, maxIn);
  if (inLen < RATE * 0.2) throw new Error('Nothing left to convert in the cropped part.');
  job.notes = end - start > maxIn ? [`Cut to ${maxSec} seconds (Max Duration).`] : [];
  // copies, so the effects never change the decoded original
  let L = buf.getChannelData(0).slice(start, start + inLen);
  let R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice(start, start + inLen);
  if (Math.abs(job.speed - 1) > 1e-3 || Math.abs(job.pitch) > 1e-3) [L, R] = await stretch(L, R, job, prog(0.1, 0.5));
  amplify(L, R, job.gain);
  // cut before the song's own end (Max Duration, up to 400 s): a 3 s fade; otherwise a short 1.2 s one just to clean the tail
  const cutShort = buf.length - start > maxIn;
  fadeEdges(L, R, cutShort ? 3 : 1.2);
  const blob = await encodeMp3(L, R, prog(0.6, 0.4));
  if (blob.size > MAX_BYTES) throw new Error(`The MP3 is ${(blob.size / 1e6).toFixed(1)} MB, but Roblox only takes up to 20 MB.`);
  outputs.set(job.id, { blob, url: URL.createObjectURL(blob) });
  Object.assign(job, { outputSeconds: Math.round((L.length / RATE) * 10) / 10, outputBytes: blob.size, progress: 100 });
}

// ---------- upload + moderation ----------
async function upload(job) {
  const out = outputs.get(job.id);
  if (!out) throw new Error('The converted file is gone (the page was reloaded). Convert it again.');
  Object.assign(job, { stage: 'upload', progress: 20, error: null }); render();
  const creator = cfg.creatorType === 'group' ? { groupId: cfg.creatorId } : { userId: cfg.creatorId };
  const fd = new FormData();
  fd.append('request', JSON.stringify({
    assetType: 'Audio', displayName: (job.name || 'Audio').slice(0, 50),
    description: 'Uploaded with robloxservice.com Audio Converter', creationContext: { creator },
  }));
  fd.append('fileContent', out.blob, 'audio.mp3');
  let op = await roblox('upload', { method: 'POST', body: fd });
  job.progress = 60; render();
  // Roblox processes uploads in the background; ask until it has an asset ID (up to 2 minutes)
  for (let i = 0; i < 60 && !op.done; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const id = op.operationId || String(op.path || '').split('/').pop();
    op = await roblox('operation?id=' + encodeURIComponent(id));
  }
  if (!op.done) throw new Error("Roblox didn't finish processing the upload in 2 minutes. Check your Creator Dashboard.");
  if (op.error) throw new Error('Roblox rejected the upload: ' + (op.error.message || JSON.stringify(op.error)));
  Object.assign(job, { assetId: String(op.response.assetId), stage: 'moderation', moderation: 'Reviewing', progress: 100 });
  track('audio_upload');   // Google Analytics (/rs-kit.js)
  saveJobs(); render();
  await checkModeration(job);
}

async function checkModeration(job) {
  if (!job.assetId || !sessionKey) return;
  try {
    const r = await roblox('asset?id=' + encodeURIComponent(job.assetId));
    job.moderation = r.moderationState || 'Reviewing';
    job.moderationError = null;
    if (['Approved', 'Rejected'].includes(job.moderation)) job.stage = 'done';
  } catch (e) { job.moderationError = e.message; }
  saveJobs(); render();
}

setInterval(() => {
  jobs.filter((j) => j.assetId && j.moderation === 'Reviewing').forEach(checkModeration);
}, 30000);

async function run(job, file) {
  try {
    job.stage = 'convert'; render();
    await convert(job, file);
    track('audio_convert');
    if (job.autoUpload) await upload(job);
    else job.stage = 'ready';
  } catch (e) {
    Object.assign(job, { failedStage: job.stage, stage: 'error', error: e.message || String(e) });
    if (e.needLogin || e.needPlan) limitHit(e);
  }
  saveJobs(); render();
  if (job.autoUpload) refreshMe();
}

// ---------- form ----------
let file = null, mode = 'tempo', filter = 'all';
// pitch has no control on the page: a hidden field the presets set; mode comes from the preset too
const speed = $('#speed'), pitch = $('#pitch'), gain = $('#gain'), maxDur = $('#maxDur');
const showSpeed = () => { $('#speedVal').textContent = (+speed.value).toFixed(2) + 'x'; };
const showPitch = () => {};
const showGain = () => { $('#gainVal').textContent = (gain.value > 0 ? '+' : '') + gain.value + ' dB'; };
const showMax = () => { $('#maxVal').textContent = maxDur.value + 's'; };
function setMode(v) { mode = v; }
function markPreset() {
  document.querySelectorAll('.ac-fx button').forEach((b) => b.classList.toggle('on',
    +b.dataset.s === +speed.value && +b.dataset.p === +pitch.value && b.dataset.m === mode));
  summarize();
}
// one-line summary next to "02 Sound", so the settings can be folded away
function summarize() {
  const fx = document.querySelector('.ac-fx button.on');
  const g = +gain.value;
  $('#soundSummary').textContent = [fx ? fx.dataset.name : 'Custom', (+speed.value).toFixed(2) + 'x',
    (g > 0 ? '+' : '') + g + ' dB', maxDur.value + 's'].join(' · ');
}
speed.oninput = () => { showSpeed(); markPreset(); };
gain.oninput = () => { showGain(); summarize(); };
maxDur.oninput = () => { showMax(); summarize(); };
const soundToggle = $('#soundToggle'), soundBox = $('#soundBox');
soundToggle.onclick = () => {
  const open = soundBox.hidden;
  soundBox.hidden = !open;
  soundToggle.textContent = open ? 'Hide' : 'Edit';
  soundToggle.setAttribute('aria-expanded', String(open));
};
document.querySelectorAll('[data-speed]').forEach((b) => { b.onclick = () => { speed.value = b.dataset.speed; showSpeed(); markPreset(); }; });
document.querySelectorAll('.ac-fx button').forEach((b) => {
  b.onclick = () => {
    speed.value = b.dataset.s; pitch.value = b.dataset.p; setMode(b.dataset.m);
    if (b.dataset.gain !== undefined) { gain.value = b.dataset.gain; showGain(); }
    showSpeed(); showPitch(); markPreset();
  };
});
// every visit starts on Default (1.2x, -8 dB), even after a refresh or coming back with the Back button
const pickDefault = () => document.querySelector('.ac-presets [data-name="Default"]').click();
pickDefault();
window.addEventListener('pageshow', (e) => { if (e.persisted) pickDefault(); });

// ---------- crop: pick the part of the file to convert ----------
// A waveform with two handles (start, end), exact time boxes, and "Play selection" to hear the cut.
// The times are seconds of the original file; convert() cuts there before the speed change.
const crop = { start: 0, end: 0, dur: 0, peaks: null, buf: null, ctx: null, src: null, raf: 0, token: 0 };
const cropBox = $('#cropBox'), cropCanvas = $('#cropCanvas'), cropStartR = $('#cropStartR'), cropEndR = $('#cropEndR');
const cropStartIn = $('#cropStart'), cropEndIn = $('#cropEnd'), cropPlay = $('#cropPlay'), cropMsg = $('#cropMsg'), cropHead = $('#cropHead');
const CROP_MIN = 0.5; // shortest selection, in seconds

const clock = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); const r = s - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1); };
// "1:23.5", "83.5" or "1:02:03" -> seconds; NaN when it can't be read
function readClock(text) {
  const parts = String(text).trim().replace(',', '.').split(':');
  if (!parts.length || parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return NaN;
  return parts.reduce((total, p) => total * 60 + parseFloat(p), 0);
}

function stopCropPlay() {
  if (crop.src) { try { crop.src.stop(); } catch { /* already stopped */ } crop.src = null; }
  cancelAnimationFrame(crop.raf);
  cropHead.hidden = true;
  cropPlay.classList.remove('on');
  cropPlay.querySelector('span').textContent = 'Play selection';
}

function drawCrop() {
  const w = cropCanvas.clientWidth, h = cropCanvas.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  cropCanvas.width = Math.round(w * dpr); cropCanvas.height = Math.round(h * dpr);
  const g = cropCanvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!crop.peaks) return;
  const css = getComputedStyle(document.documentElement);
  const on = css.getPropertyValue('--white').trim() || '#f5f5f7', off = css.getPropertyValue('--grey-dim').trim() || '#75757d';
  const bars = crop.peaks.length, step = w / bars, mid = h / 2;
  for (let i = 0; i < bars; i++) {
    const t = ((i + 0.5) / bars) * crop.dur;
    g.fillStyle = t >= crop.start && t <= crop.end ? on : off;
    const bh = Math.max(1.5, crop.peaks[i] * (h - 6));
    g.fillRect(i * step + step * 0.15, mid - bh / 2, Math.max(1, step * 0.7), bh);
  }
}

function showCrop() {
  const d = crop.dur || 1;
  $('#cropShadeL').style.width = (crop.start / d) * 100 + '%';
  $('#cropShadeR').style.width = (100 - (crop.end / d) * 100) + '%';
  cropStartR.value = crop.start; cropEndR.value = crop.end;
  if (document.activeElement !== cropStartIn) cropStartIn.value = clock(crop.start);
  if (document.activeElement !== cropEndIn) cropEndIn.value = clock(crop.end);
  $('#cropLen').textContent = clock(crop.end - crop.start) + ' / ' + clock(crop.dur);
  $('#cropReset').hidden = crop.start === 0 && crop.end === crop.dur;
  drawCrop();
}

function setCrop(start, end, moving) {
  const d = crop.dur;
  start = Math.min(Math.max(0, start), d); end = Math.min(Math.max(0, end), d);
  if (end - start < CROP_MIN) { if (moving === 'end') end = Math.min(d, start + CROP_MIN); else start = Math.max(0, end - CROP_MIN); }
  crop.start = Math.round(start * 10) / 10; crop.end = Math.round(end * 10) / 10;
  if (crop.src) stopCropPlay();
  showCrop();
}

async function loadCrop(f) {
  stopCropPlay();
  const token = ++crop.token;
  Object.assign(crop, { start: 0, end: 0, dur: 0, peaks: null, buf: null });
  cropBox.hidden = !f;
  if (!f) return;
  cropBox.classList.add('loading');
  cropPlay.disabled = true;
  cropMsg.hidden = false; cropMsg.textContent = 'Reading the audio…';
  $('#cropLen').textContent = '';
  drawCrop();
  try {
    crop.ctx = crop.ctx || new (window.AudioContext || window.webkitAudioContext)();
    const buf = await crop.ctx.decodeAudioData(await f.arrayBuffer());
    if (token !== crop.token) return; // another file was chosen meanwhile
    const data = buf.getChannelData(0), bars = 160, size = Math.floor(data.length / bars) || 1, peaks = new Float32Array(bars);
    let top = 0;
    for (let i = 0; i < bars; i++) {
      let m = 0;
      for (let j = i * size, e = Math.min(data.length, j + size); j < e; j += 16) { const v = Math.abs(data[j]); if (v > m) m = v; }
      peaks[i] = m; if (m > top) top = m;
    }
    for (let i = 0; i < bars; i++) peaks[i] = top ? peaks[i] / top : 0;
    const dur = Math.round(buf.duration * 10) / 10;
    Object.assign(crop, { buf, peaks, dur, start: 0, end: dur });
    for (const r of [cropStartR, cropEndR]) { r.max = dur; r.disabled = false; }
    cropMsg.hidden = true;
    cropPlay.disabled = false;
    cropBox.classList.remove('loading');
    showCrop();
  } catch {
    if (token !== crop.token) return;
    cropMsg.textContent = "This file can't be previewed here, so it will be converted from the start.";
    cropBox.classList.remove('loading');
    for (const r of [cropStartR, cropEndR]) r.disabled = true;
  }
}

cropStartR.oninput = () => setCrop(+cropStartR.value, crop.end, 'start');
cropEndR.oninput = () => setCrop(crop.start, +cropEndR.value, 'end');
// the handle nearest to where the waveform was pressed takes the click, so both stay reachable when they are close
$('#cropWave').addEventListener('pointerdown', (e) => {
  if (!crop.dur) return;
  const rect = cropStartR.getBoundingClientRect();
  const t = ((e.clientX - rect.left) / rect.width) * crop.dur;
  const nearStart = Math.abs(t - crop.start) <= Math.abs(t - crop.end);
  cropStartR.style.zIndex = nearStart ? 3 : 2; cropEndR.style.zIndex = nearStart ? 2 : 3;
}, true);
for (const [input, which] of [[cropStartIn, 'start'], [cropEndIn, 'end']]) {
  input.onchange = () => {
    const s = readClock(input.value);
    if (Number.isNaN(s)) { input.value = clock(crop[which]); return; }
    if (which === 'start') setCrop(s, crop.end, 'start'); else setCrop(crop.start, s, 'end');
    input.value = clock(crop[which]);
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); input.onchange(); input.blur(); } };
}
$('#cropReset').onclick = () => setCrop(0, crop.dur);
cropPlay.onclick = () => {
  if (crop.src) { stopCropPlay(); return; }
  if (!crop.buf) return;
  crop.ctx.resume();
  const src = crop.ctx.createBufferSource();
  src.buffer = crop.buf; src.connect(crop.ctx.destination);
  const began = crop.ctx.currentTime, from = crop.start, len = crop.end - crop.start;
  src.onended = () => { if (crop.src === src) stopCropPlay(); };
  src.start(0, from, len);
  crop.src = src;
  cropPlay.classList.add('on');
  cropPlay.querySelector('span').textContent = 'Stop';
  cropHead.hidden = false;
  const tick = () => {
    const t = from + Math.min(len, crop.ctx.currentTime - began);
    cropHead.style.left = (t / crop.dur) * 100 + '%';
    crop.raf = requestAnimationFrame(tick);
  };
  tick();
};
new ResizeObserver(() => { if (!cropBox.hidden) drawCrop(); }).observe(cropCanvas);

const drop = $('#drop'), fileIn = $('#fileIn');
function setFile(f) {
  file = f || null;
  $('#dropName').textContent = f ? f.name : 'Drop an audio file here';
  drop.classList.toggle('has', Boolean(f));
  loadCrop(file);
}
drop.onclick = () => fileIn.click();
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } };
fileIn.onchange = () => setFile(fileIn.files[0]);
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); };

const autoUpload = $('#autoUpload');
const syncGo = () => {
  $('#goBtn').textContent = autoUpload.checked ? 'Convert & upload' : 'Convert only';
  $('#flowUpload').classList.toggle('off', !autoUpload.checked);
  $('#flowCheck').classList.toggle('off', !autoUpload.checked);
};
autoUpload.onchange = syncGo; syncGo();

$('#acForm').onsubmit = (e) => {
  e.preventDefault();
  const err = $('#formErr'); err.textContent = '';
  if (!file) { err.textContent = 'Choose an audio file first.'; return; }
  // uploading needs a Google sign-in, then this tool's Roblox key, and a plan after the free uploads; converting alone is always free
  if (autoUpload.checked && me.ready && !me.user) { err.textContent = 'Sign in with Google to upload (top of the page), or untick upload.'; openSettings(); return; }
  if (autoUpload.checked && !connected()) { err.textContent = "Add this tool's Roblox key to upload (top of the page), or untick upload."; openSettings(); return; }
  if (autoUpload.checked && me.plan && !me.plan.active && me.plan.left <= 0) { err.textContent = "You've used your 2 free uploads. Get a plan, or untick upload."; showPlans(); return; }
  if (file.size > 300 * 1024 * 1024) { err.textContent = 'That file is too big (over 300 MB).'; return; }
  const job = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: ($('#assetName').value.trim() || file.name.replace(/\.[^.]+$/, '')).slice(0, 50),
    source: file.name, speed: +speed.value, mode, pitch: +pitch.value, gain: +gain.value, maxSeconds: +maxDur.value,
    // the crop; with no preview (crop.dur 0) the whole file is converted
    trimStart: crop.dur ? crop.start : 0, trimEnd: crop.dur && crop.end < crop.dur ? crop.end : 0, autoUpload: autoUpload.checked,
    stage: 'queued', progress: 0, createdAt: Date.now(),
  };
  jobs.unshift(job); saveJobs();
  const f = file;
  setFile(null); fileIn.value = ''; $('#assetName').value = '';
  run(job, f);
  showPanel('library');
};

// ---------- console panels (sidebar) ----------
const navTabs = [...document.querySelectorAll('.ac-nav [role="tab"]')];
let current = 'convert';
function showPanel(name, focus) {
  current = name;
  navTabs.forEach((t) => {
    const on = t.dataset.panel === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $('#panel-' + t.dataset.panel).hidden = !on;
    if (on && focus) t.focus();
  });
  // on a phone the panel is below the menu, so bring its top into view
  if (window.matchMedia('(max-width: 900px)').matches) $('.ac-main').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
navTabs.forEach((t, i) => {
  t.onclick = () => showPanel(t.dataset.panel);
  t.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = navTabs[(i + step + navTabs.length) % navTabs.length];
    showPanel(next.dataset.panel, true);
    next.focus();
  };
});

// ---------- this tool's Roblox key ----------
// The Google, Roblox key and Plan cards at the top, and this tool's key form under them, are the same as on
// robloxservice.com's other tools (/rs-kit.js accountBar, built in the start-up code at the bottom). The key stays where
// it always was: localStorage ac.key / ac.cfg, or sessionStorage rs.key for "this tab only"; this page reads it again
// whenever it changes there (the rs-account event).
let bar = null;
function renderConn() {
  const on = Boolean(me.user) && connected();
  $('#connDot').classList.toggle('on', on);
  $('#connText').textContent = on ? robloxName('audio') : 'Connect Roblox';
  renderDash();
}
// the Connect Roblox link, the upload checks and /roblox-audio-converter/#key: the key form under the cards, once signed in
function openSettings() {
  if (me.ready && !me.user) {
    toast('Sign in with Google first');
    $('#bar').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (bar) bar.openKey();
}
$('#openSettings').onclick = (e) => { e.preventDefault(); openSettings(); };
addEventListener('hashchange', () => { if (location.hash === '#key') openSettings(); });
function reloadConn() {
  sessionKey = store.get('ac.key', '') || tabKey.get();
  cfg = store.get('ac.cfg', { creatorType: 'user', creatorId: '' });
  renderConn();
}
addEventListener('storage', (e) => { if (e.key === 'ac.key' || e.key === 'ac.cfg') reloadConn(); });
addEventListener('focus', reloadConn);   // a "this tab only" key saved in another tab doesn't fire storage events here
// the cards above changed something (signed in or out, a key saved or forgotten, the account's copy came in): catch up
addEventListener('rs-account', () => {
  const m = currentMe();
  if (m.loaded) me = m;
  reloadConn();
  renderMe();
});
// from the Google account (saved on another device): the Roblox account this key is for, and the conversions.
// Ones still converting here stay; the files themselves never leave the device they were made on.
onSynced((names) => {
  if (names.includes('ac.cfg') || names.includes('ac.key')) reloadConn();   // the key form above refills itself (/rs-kit.js)
  if (names.includes('ac.jobs')) {
    const busy = jobs.filter((j) => ['queued', 'convert', 'upload'].includes(j.stage));
    const came = store.get('ac.jobs', []);
    settle(came);
    jobs = [...busy, ...came.filter((j) => !busy.some((b) => b.id === j.id))];
    render();
  }
});   // a "this tab only" key saved in another tab doesn't fire storage events here

// ---------- job list ----------
const fmtTime = (s) => (s ? Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0') : '');
// the pipeline on each history row: Convert — Upload — Review — In game
function steps(j) {
  const failAt = j.stage === 'error' ? (j.failedStage === 'upload' ? 'upload' : 'convert') : null;
  const st = {
    convert: failAt === 'convert' ? 'fail' : j.stage === 'convert' ? 'active' : j.stage === 'queued' ? '' : 'done',
    upload: failAt === 'upload' ? 'fail' : j.assetId ? 'done' : j.stage === 'upload' ? 'active' : '',
    review: j.moderation === 'Approved' ? 'done' : j.moderation === 'Rejected' ? 'fail' : j.moderation === 'Reviewing' ? 'active' : '',
    game: j.moderation === 'Approved' ? 'done' : '',
  };
  const names = { convert: 'Convert', upload: 'Upload', review: 'Review', game: 'In game' };
  const icon = (c) => c === 'done' ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.3l2.6 2.6L12 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : c === 'fail' ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5l6 6M11 5l-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<i></i>';
  return Object.keys(names).map((k) => `<span class="ac-pipe-step ${st[k]}">${icon(st[k])}${names[k]}</span>`).join('<span class="ac-pipe-line"></span>');
}
function badge(j) {
  if (j.stage === 'error') return '<span class="ac-badge error">Failed</span>';
  if (j.moderation === 'Rejected') return '<span class="ac-badge Rejected">Rejected</span>';
  if (j.moderation === 'Reviewing') return '<span class="ac-badge Reviewing">In review</span>';
  if (j.stage === 'ready') return '<span class="ac-badge ready">Not uploaded</span>';
  if (j.stage === 'queued') return '<span class="ac-badge">Waiting</span>';
  return '';
}
function timeAgo(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const [n, u] = s < 3600 ? [s / 60, 'minute'] : s < 86400 ? [s / 3600, 'hour'] : [s / 86400, 'day'];
  const v = Math.floor(n);
  return v + ' ' + u + (v === 1 ? '' : 's') + ' ago';
}
// which rows are unfolded survives re-rendering
const openJobs = new Map();
$('#jobs').addEventListener('toggle', (e) => {
  const d = e.target.closest('.ac-job'); if (!d) return;
  openJobs.set(d.dataset.id, d.open);
}, true);
function jobHTML(j) {
  const busy = ['queued', 'convert', 'upload'].includes(j.stage);
  const out = outputs.get(j.id);
  const fileName = (j.name || 'audio').replace(/[\/:*?"<>|]/g, '') + '.mp3';
  const open = openJobs.has(j.id) ? openJobs.get(j.id) : (busy || j.stage === 'error');
  const canUpload = j.stage === 'ready' || (j.stage === 'error' && j.failedStage === 'upload' && out);
  const icoCopy = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5" stroke="currentColor" stroke-width="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="2"/></svg>';
  const icoOpen = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const icoDown = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const icoUp = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 16V5M7 10l5-5 5 5M5 20h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const assetState = j.moderation === 'Approved' ? 'approved' : j.moderation === 'Rejected' ? 'rejected' : 'in review';
  const rows = [
    ['Source', `<span class="ac-dim">File</span> ${esc(j.source)}`],
    ['Speed', `<b>${esc((+j.speed).toFixed(2))}x</b> <span class="ac-dim">Max Duration: ${esc(j.maxSeconds || 400)}s</span>`],
    ['Amplify', `${esc((j.gain > 0 ? '+' : '') + (j.gain || 0))} dB`],
  ];
  if (j.outputSeconds || j.outputBytes) rows.push(['Output', [j.outputSeconds ? fmtTime(j.outputSeconds) : '', j.outputBytes ? (j.outputBytes / 1e6).toFixed(1) + ' MB' : ''].filter(Boolean).map(esc).join(' <span class="ac-dim">·</span> ')]);
  rows.push(['Date', esc(new Date(j.createdAt || Date.now()).toLocaleString())]);
  return `<details class="ac-job" data-id="${esc(j.id)}"${open ? ' open' : ''}>
    <summary class="ac-job-row">
      <div class="ac-job-main">
        <div class="ac-job-title">${esc(j.name)} ${badge(j)}</div>
        <div class="ac-pipe">${steps(j)}</div>
      </div>
      <span class="ac-job-time">${esc(timeAgo(j.createdAt || Date.now()))}</span>
      <span class="ac-chev" aria-hidden="true"></span>
    </summary>
    <div class="ac-job-body">
    ${busy ? `<div class="ac-bar"><i style="width:${j.progress || 0}%"></i></div>` : ''}
    <div class="ac-actions">
      ${j.assetId ? `<button type="button" class="ac-btn solid" data-act="copy">${icoCopy}Copy link</button>` : ''}
      ${canUpload ? `<button type="button" class="ac-btn solid" data-act="upload">${icoUp}Upload to Roblox</button>` : ''}
      ${out ? `<a class="ac-btn" href="${out.url}" download="${esc(fileName)}">${icoDown}Download MP3</a>` : ''}
      ${j.assetId ? '<button type="button" class="ac-btn" data-act="check">Check status</button>' : ''}
      ${!busy ? '<button type="button" class="ac-btn ghost" data-act="remove">Remove</button>' : ''}
    </div>
    ${j.assetId ? `<div class="ac-kv-head">Asset <span class="${j.moderation === 'Approved' ? 'ok' : j.moderation === 'Rejected' ? 'bad' : 'rev'}">· ${esc(assetState)}</span></div>
    <div class="ac-asset"><b>${esc(j.assetId)}</b>
      <button type="button" class="ac-icon" data-act="copyid" title="Copy ID" aria-label="Copy ID">${icoCopy}</button>
      <a class="ac-icon" href="https://create.roblox.com/store/asset/${esc(j.assetId)}" target="_blank" rel="noopener" title="Open on Roblox" aria-label="Open on Roblox">${icoOpen}</a></div>` : ''}
    ${out ? `<audio class="ac-player" controls preload="metadata" src="${out.url}"></audio>` : ''}
    ${(j.notes || []).map((n) => `<div class="ac-warn">${esc(n)}</div>`).join('')}
    ${j.error ? `<div class="ac-err">${esc(j.error)}</div>` : ''}
    ${j.moderationError ? `<div class="ac-err">${esc(j.moderationError)}</div>` : ''}
    <div class="ac-kv-head">Details</div>
    <div class="ac-kv">${rows.map(([k, v]) => `<div><span>${k}</span><p>${v}</p></div>`).join('')}</div>
    </div></details>`;
}
function matches(j) {
  if (filter === 'all') return true;
  if (filter === 'failed') return j.stage === 'error' || j.moderation === 'Rejected';
  return j.moderation === filter;
}
let lastHTML = '';
function render() {
  $('#navCount').textContent = jobs.length;
  renderDash();
  const shown = jobs.filter(matches);
  const html = shown.length ? shown.map(jobHTML).join('')
    : `<div class="ac-empty">${jobs.length ? 'Nothing here with this filter.' : 'No audio yet. Choose a file in Convert to start.'}</div>`;
  if (html === lastHTML) return;
  // rebuilding would stop a preview that's playing; it re-renders on the next change instead
  if ([...document.querySelectorAll('#jobs audio')].some((a) => !a.paused) && !shown.some((j) => ['convert', 'upload'].includes(j.stage))) return;
  lastHTML = html;
  $('#jobs').innerHTML = html;
}
$('#jobs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const j = jobs.find((x) => x.id === b.closest('.ac-job').dataset.id); if (!j) return;
  const act = b.dataset.act;
  if (act === 'copy') {
    const link = 'https://create.roblox.com/store/asset/' + j.assetId;
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Copy failed: ' + link); }
    return;
  }
  if (act === 'copyid') {
    try { await navigator.clipboard.writeText(j.assetId); toast('Asset ID copied'); } catch { toast('Copy failed: ' + j.assetId); }
  } else if (act === 'upload') {
    if (!connected()) { openSettings(); return; }
    try { await upload(j); } catch (ex) { Object.assign(j, { failedStage: 'upload', stage: 'error', error: ex.message }); if (ex.needLogin || ex.needPlan) limitHit(ex); }
    saveJobs(); render(); refreshMe();
  } else if (act === 'check') {
    if (!sessionKey) { openSettings(); return; }
    await checkModeration(j); toast('Status: ' + (j.moderation || 'unknown'));
  } else if (act === 'remove') {
    if (!confirm('Remove this from the list? Audio already on Roblox stays there.')) return;
    const out = outputs.get(j.id); if (out) URL.revokeObjectURL(out.url);
    outputs.delete(j.id); jobs = jobs.filter((x) => x !== j); saveJobs(); render();
  }
});
document.querySelectorAll('#filter button').forEach((b) => {
  b.onclick = () => { filter = b.dataset.f; document.querySelectorAll('#filter button').forEach((x) => x.classList.toggle('on', x === b)); render(); };
});
window.addEventListener('beforeunload', (e) => { if (jobs.some((j) => ['convert', 'upload'].includes(j.stage))) e.preventDefault(); });

// ---------- Google sign-in + plans (plans are bought on robloxservice.com/plans/) ----------
// who's signed in comes from /rs-kit.js (the cards at the top load it); this page keeps a copy for its own checks
let me = { user: null, plan: null, ready: true };
const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function renderMe() {
  renderConn();   // the Connect Roblox link and the uploads-left banner depend on the sign-in
  if ($('#hdrUser')) renderHdr();
}

// ---------- uploads-left banner above the convert form ----------
function renderDash() {
  const u = me.user, p = me.plan, active = Boolean(p && p.active);
  const q = $('#quota');
  q.hidden = !u || !p;
  if (u && p) {
    q.classList.toggle('active', active);
    q.classList.toggle('empty', !active && p.left <= 0);
    $('#quotaNum').textContent = active ? '∞' : p.left;
    $('#quotaMain').textContent = active ? 'Unlimited uploads' : '/' + p.free + ' free uploads left';
    $('#quotaSub').textContent = active ? 'Until ' + fmtDate(p.until) : 'Free plan';
    $('#quotaBtn').hidden = active;
  }
  $('#cPlan').textContent = active ? 'Unlimited' : 'Free';
  $('#cPlan').classList.toggle('on', active);
}
// Upgrade: the plans page, where every plan is
$('#quotaBtn').onclick = () => { track('plan_click'); location.href = '/plans/'; };

// cards light up where the pointer is
document.querySelectorAll('.ac-card').forEach((el) => {
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    el.style.setProperty('--my', (e.clientY - r.top) + 'px');
  });
});

// tutorial video: data-video holds a YouTube ID or link
(() => {
  const box = $('#tutorialVideo'), v = (box.dataset.video || '').trim();
  const id = (v.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/) || [])[1] || (/^[\w-]{11}$/.test(v) ? v : '');
  if (!id) return;
  box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}" title="Audio Converter tutorial" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
})();
// after an upload: the uploads left (and the Plan card) as they are now. /rs-kit.js fetches it and tells this page (rs-account)
const refreshMe = () => kitRefreshMe();
// out of free uploads: bring the Plan card (with Get a plan, which opens robloxservice.com/plans/) into view.
// It doesn't leave the page, so a file just converted can still be downloaded.
function showPlans() {
  $('#bar').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
// after the free uploads: say why, and show the Plan card
function limitHit(e) { toast(e.message); showPlans(); refreshMe(); }
// Google sends the visitor back to this page (see safeNext in worker/index.js)
const login = () => { location.href = '/api/auth/google?next=' + encodeURIComponent(location.pathname); };
// the header menu's Logout: the same as the Google card's Sign out (the Roblox key leaves this browser too)
const logout = () => kitLogout();
// back from Google: /rs-kit.js says how it went (and counts the sign-in) and tidies the address bar

// ---------- header: EN / Bangla switch and the Google account menu (next to the Audio Converter tab) ----------
(() => {
  const wrap = document.querySelector('#siteHeader .brand-wrap');
  if (!wrap) return;
  const box = document.createElement('div');
  box.className = 'ac-hdr';
  box.id = 'acHdr';
  box.innerHTML = `
    <div class="ac-lang" role="group" aria-label="Language">
      <button type="button" data-lang="en">EN</button><button type="button" data-lang="bn">বাং</button>
    </div>
    <button type="button" class="ac-hdr-login" id="hdrLogin" hidden><svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>Sign in</button>
    <div class="ac-user" id="hdrUser" hidden>
      <button type="button" class="ac-av-btn" id="hdrAvBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="hdrMenu" aria-label="Account menu"><img id="hdrAv" alt=""></button>
      <div class="ac-menu" id="hdrMenu" role="menu" hidden>
        <div class="ac-menu-who"><b id="hdrName" data-no-i18n></b><span id="hdrSub" data-no-i18n></span></div>
        <button type="button" role="menuitem" id="hdrLogout"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Logout</button>
      </div>
    </div>`;
  wrap.appendChild(box);
  box.querySelectorAll('[data-lang]').forEach((b) => { b.onclick = () => setLang(b.dataset.lang); });
  const btn = $('#hdrAvBtn'), menu = $('#hdrMenu');
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => { e.stopPropagation(); const open = menu.hidden; menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) $('#hdrLogout').focus(); };
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { close(); btn.focus(); } });
  $('#hdrLogout').onclick = () => { close(); logout(); };
  $('#hdrLogin').onclick = () => { if (me.ready) login(); };
})();
function renderHdr() {
  const u = me.user;
  $('#hdrUser').hidden = !u;
  $('#hdrLogin').hidden = Boolean(u) || !me.ready;
  if (!u) return;
  $('#hdrAv').src = u.picture || '/favicon.svg';
  $('#hdrAv').referrerPolicy = 'no-referrer';
  $('#hdrName').textContent = u.name;
  $('#hdrSub').textContent = u.email || '';
}
// the Google, Roblox key and Plan cards (they also load who's signed in, and start keeping data with the account)
bar = accountBar($('#bar'));
renderMe();
startI18n();
// /roblox-audio-converter/#key (the header's Account link): the key form, once we know who's signed in
loadMe().then((m) => { me = m; renderMe(); if (location.hash === '#key') openSettings(); });
render();
// old links to the converter's Plan tab (/roblox-audio-converter/#plans) open the plans page
if (location.hash === '#plans') location.replace('/plans/');
jobs.filter((j) => j.assetId && j.moderation === 'Reviewing').forEach(checkModeration);
