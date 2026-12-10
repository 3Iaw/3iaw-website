// Roblox Bulk Image Uploader (robloxservice.com/roblox-bulk-image-uploader/): pictures -> Image or Decal assets on the
// connected account, two at a time, then every asset ID as a Luau table, JSON or a list. Finished IDs are kept in this
// browser (localStorage bi.done) so they survive a reload. Accounts and uploads: /rs-kit.js.
import { $, esc, store, onSynced, accountBar, blockedNotice, blocker, blockerText, uploadImage, explain, copy, track } from '/rs-kit.js';

accountBar($('#bar'));
blockedNotice($('#blocked'));

const MAX = 20 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/bmp'];
const STATE = { wait: 'Waiting', up: 'Uploading…', done: 'Done', fail: 'Failed' };
let type = 'Image', fmt = 'luau', busy = false, seq = 0;
const rows = [];                       // { id, file, name, url, state, assetId, error }
let done = store.get('bi.done', []);   // [{ name, id, type, at }], newest first

const baseName = (f) => f.name.replace(/\.[^.]+$/, '').replace(/[^\w .-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'Image';
const size = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
function msg(text, kind = '') { const m = $('#msg'); m.textContent = text; m.className = 'rt-msg' + (kind ? ' ' + kind : ''); }

// ---------- adding pictures ----------
function addFiles(list) {
  let skipped = 0;
  for (const f of list) {
    if (!TYPES.includes(f.type) || f.size > MAX) { skipped++; continue; }
    rows.push({ id: 'r' + (++seq), file: f, name: baseName(f), url: URL.createObjectURL(f), state: 'wait' });
  }
  msg(skipped ? `${skipped} file${skipped > 1 ? 's were' : ' was'} skipped: only PNG, JPG or BMP up to 20 MB.` : '', skipped ? 'err' : '');
  render();
}
const drop = $('#drop'), input = $('#files');
drop.onclick = () => input.click();
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
input.onchange = () => { addFiles(input.files); input.value = ''; };
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
// pasted screenshots / copied images
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length && !e.target.closest?.('input, textarea')) { e.preventDefault(); addFiles(files); }
});

// ---------- the list ----------
function render() {
  $('#listWrap').hidden = !rows.length;
  $('#clearBtn').hidden = !rows.length || busy;
  const todo = rows.filter((r) => r.state === 'wait' || r.state === 'fail').length;
  const up = $('#uploadBtn');
  up.disabled = busy || !todo;
  up.textContent = busy ? 'Uploading…' : todo ? `Upload ${todo} image${todo > 1 ? 's' : ''}` : 'Upload';
  $('#list').innerHTML = rows.map((r) => `
    <tr class="${r.state === 'done' ? 'done' : r.state === 'fail' ? 'fail' : ''}" data-id="${r.id}">
      <td><img class="rt-thumb" src="${r.url}" alt=""></td>
      <td><input type="text" value="${esc(r.name)}" maxlength="50" aria-label="Name on Roblox"${r.state === 'done' || r.state === 'up' ? ' disabled' : ''}></td>
      <td class="num">${size(r.file.size)}</td>
      <td><span class="rt-state${r.state === 'done' ? ' ok' : r.state === 'fail' ? ' err' : ''}"${r.state === 'fail' ? ` title="${esc(r.error)}"` : ''}>${STATE[r.state]}</span></td>
      <td>${r.assetId ? `<span class="rt-mono">${r.assetId}</span>` : ''}</td>
      <td>${r.assetId ? `<button type="button" class="rt-btn small" data-copy="${r.assetId}">Copy</button>`
        : r.state === 'up' ? '' : '<button type="button" class="rt-btn small" data-remove>Remove</button>'}</td>
    </tr>`).join('');
  renderOut();
}
$('#list').addEventListener('input', (e) => {
  const r = rows.find((x) => x.id === e.target.closest('tr').dataset.id);
  if (r) r.name = e.target.value.trim() || 'Image';
});
$('#list').addEventListener('click', (e) => {
  const tr = e.target.closest('tr');
  if (!tr) return;
  if (e.target.dataset.copy) copy('rbxassetid://' + e.target.dataset.copy, 'Copied rbxassetid://' + e.target.dataset.copy);
  if (e.target.hasAttribute('data-remove')) {
    const i = rows.findIndex((x) => x.id === tr.dataset.id);
    if (i >= 0) { URL.revokeObjectURL(rows[i].url); rows.splice(i, 1); render(); }
  }
});
$('#clearBtn').onclick = () => { rows.forEach((r) => URL.revokeObjectURL(r.url)); rows.length = 0; msg(''); render(); };

// ---------- Image or Decal ----------
const NOTES = {
  Image: 'Image IDs work in ImageLabels, textures, particles and clothing templates.',
  Decal: 'Decals show up in your inventory and the Toolbox. Scripts need an image ID though, so pick Image if the IDs are going in scripts.',
};
document.querySelectorAll('#typePick button').forEach((b) => {
  b.onclick = () => {
    type = b.dataset.v;
    document.querySelectorAll('#typePick button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    $('#typeNote').textContent = NOTES[type];
  };
});

// ---------- upload: two at a time ----------
$('#uploadBtn').onclick = async () => {
  const b = blocker();
  if (b) { msg(blockerText(b), 'err'); return; }
  busy = true; msg(''); render();
  const queue = rows.filter((r) => r.state === 'wait' || r.state === 'fail');
  let failed = 0, stop = false, uploaded = 0;
  const worker = async () => {
    while (queue.length && !stop) {
      const r = queue.shift();
      Object.assign(r, { state: 'up', error: '' }); render();
      try {
        r.assetId = await uploadImage(r.file, { name: r.name, type, description: 'Uploaded with robloxservice.com Bulk Image Uploader' });
        r.state = 'done'; uploaded++;
        done = [{ name: r.name, id: r.assetId, type, at: Date.now() }, ...done].slice(0, 300);
        store.set('bi.done', done);
      } catch (e) {
        Object.assign(r, { state: 'fail', error: explain(e) });
        failed++;
        // a bad key, missing permission, no login or the free bulk upload being used up fails every upload the same way:
        // stop and say so once
        if (e.needLogin || e.needPlan || e.status === 401 || e.status === 403) stop = true;
      }
      render();
    }
  };
  await Promise.all([worker(), worker()]);
  busy = false; render();
  if (uploaded) track('images_upload', { count: uploaded });   // Google Analytics (/rs-kit.js)
  const ok = rows.filter((r) => r.state === 'done').length;
  const lastError = (rows.find((r) => r.state === 'fail') || {}).error || '';
  if (failed) msg(stop ? `Stopped: ${lastError}` : `${failed} failed: ${lastError} Press Upload to try ${failed > 1 ? 'them' : 'it'} again.`, 'err');
  else msg(`Done, ${ok} uploaded. Roblox reviews new images, so they might show up grey until they're approved.`, 'ok');
};

// ---------- asset IDs: Luau table, JSON or a list (oldest first, duplicate names numbered) ----------
function named() {
  const seen = {};
  return done.slice().reverse().map((d) => {
    let k = d.name || 'Image';
    seen[k] = (seen[k] || 0) + 1;
    if (seen[k] > 1) k += '_' + seen[k];
    return [k, d.id];
  });
}
function renderOut() {
  const items = named();
  $('#out').value = !items.length ? ''
    : fmt === 'luau' ? 'local Images = {\n' + items.map(([k, id]) => `\t[${JSON.stringify(k)}] = "rbxassetid://${id}",`).join('\n') + '\n}\n\nreturn Images\n'
    : fmt === 'json' ? JSON.stringify(Object.fromEntries(items.map(([k, id]) => [k, id])), null, 2)
    : items.map(([k, id]) => `${id}\t${k}`).join('\n');
}
document.querySelectorAll('#fmtPick button').forEach((b) => {
  b.onclick = () => {
    fmt = b.dataset.v;
    document.querySelectorAll('#fmtPick button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    renderOut();
  };
});
$('#copyBtn').onclick = () => { if ($('#out').value) copy($('#out').value, 'Copied ' + done.length + ' IDs'); };
$('#forgetBtn').onclick = () => {
  if (done.length && !confirm('Clear the ' + done.length + ' saved IDs? The images stay on Roblox.')) return;
  done = []; store.set('bi.done', done); renderOut();
};
// the IDs uploaded on another device, from the Google account
onSynced((names) => { if (names.includes('bi.done')) { done = store.get('bi.done', []); renderOut(); } });

render();
