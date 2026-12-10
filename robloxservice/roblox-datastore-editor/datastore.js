// Roblox Data Store Editor (robloxservice.com/roblox-datastore-editor/): a game's data stores -> keys -> one entry, which
// can be edited, saved, deleted, or put back to an earlier version. Uses Open Cloud data stores v2 through the Worker
// (/api/roblox/datastores, entries, entry, revisions). Accounts and Roblox calls: /rs-kit.js.
import { $, esc, accountBar, blockedNotice, blocker, blockerText, gamePicker, roblox, sendJson, explain, onChange, track } from '/rs-kit.js';

accountBar($('#bar'));
blockedNotice($('#blocked'));

let picked = null, store = '', storesToken = '', keysToken = '';
let entry = null;   // { key, etag, users, attributes, isNew, revision (when looking at an earlier version), readOnly }
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
function msg(t, kind = '') { const m = $('#msg'); m.textContent = t; m.className = 'rt-msg' + (kind ? ' ' + kind : ''); }
const scope = () => $('#scope').value.trim() || 'global';
const q = (extra = {}) => new URLSearchParams({ universeId: picked ? picked.universeId : '', ...extra }).toString();
function ready() {
  const b = blocker();
  if (b) { msg(blockerText(b), 'err'); return false; }
  if (!picked) { msg('Pick your game first (top of the page).', 'err'); return false; }
  return true;
}

// ---------- data stores ----------
async function loadStores(more = false) {
  if (!ready()) return;
  const box = $('#stores');
  if (!more) { storesToken = ''; box.innerHTML = '<p class="rt-empty">Loading…</p>'; }
  try {
    const res = await roblox('datastores?' + q({ prefix: $('#storeFilter').value.trim(), ...(more && storesToken ? { pageToken: storesToken } : {}) }));
    const list = (res.dataStores || []).map((d) => d.id || String(d.path || '').split('/').pop());
    storesToken = res.nextPageToken || '';
    const html = list.map((id) => `<button type="button" data-store="${esc(id)}"${id === store ? ' class="on"' : ''}>${esc(id)}</button>`).join('');
    if (more) box.insertAdjacentHTML('beforeend', html);
    else box.innerHTML = html || '<p class="rt-empty">No data stores found. They appear once the game saves something.</p>';
    $('#moreStores').hidden = !storesToken;
  } catch (e) {
    box.innerHTML = `<p class="rt-empty">${esc(explain(e))}</p>`;
  }
}
$('#loadStores').onclick = () => loadStores();
$('#storeFilter').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loadStores(); } });
$('#moreStores').onclick = () => loadStores(true);
$('#stores').addEventListener('click', (e) => {
  const b = e.target.closest('[data-store]');
  if (!b) return;
  store = b.dataset.store;
  $('#stores').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  $('#storeName').textContent = 'in ' + store;
  closeEntry();
  loadKeys();
});

// ---------- keys ----------
async function loadKeys(more = false) {
  if (!ready()) return;
  const box = $('#keys');
  if (!store) { box.innerHTML = '<p class="rt-empty">Pick a data store.</p>'; return; }
  if (!more) { keysToken = ''; box.innerHTML = '<p class="rt-empty">Loading…</p>'; }
  try {
    const res = await roblox('entries?' + q({ store, scope: scope(), prefix: $('#keyFilter').value.trim(), ...(more && keysToken ? { pageToken: keysToken } : {}) }));
    const keys = (res.dataStoreEntries || []).map((d) => d.id || decodeURIComponent(String(d.path || '').split('/').pop()));
    keysToken = res.nextPageToken || '';
    const html = keys.map((k) => `<button type="button" data-key="${esc(k)}"${entry && entry.key === k ? ' class="on"' : ''}>${esc(k)}</button>`).join('');
    if (more) box.insertAdjacentHTML('beforeend', html);
    else box.innerHTML = html || '<p class="rt-empty">No keys found in this scope.</p>';
    $('#moreKeys').hidden = !keysToken;
  } catch (e) {
    box.innerHTML = `<p class="rt-empty">${esc(explain(e))}</p>`;
  }
}
$('#loadKeys').onclick = () => loadKeys();
$('#keyFilter').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loadKeys(); } });
$('#scope').addEventListener('change', () => { closeEntry(); if (store) loadKeys(); });
$('#moreKeys').onclick = () => loadKeys(true);
$('#keys').addEventListener('click', (e) => {
  const b = e.target.closest('[data-key]');
  if (!b) return;
  $('#keys').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  openKey(b.dataset.key);
});
$('#openForm').onsubmit = (e) => {
  e.preventDefault();
  const k = $('#keyIn').value.trim();
  if (!k) { msg('Type a key to open.', 'err'); return; }
  if (!store) { msg('Pick a data store on the left first.', 'err'); return; }
  openKey(k);
};

// ---------- one entry ----------
function closeEntry() {
  entry = null;
  $('#value').value = ''; $('#meta').innerHTML = ''; $('#versions').hidden = true; $('#keyIn').value = '';
  msg(''); buttons();
}
function buttons() {
  const has = Boolean(entry);
  $('#reloadBtn').disabled = !has;
  $('#versionsBtn').disabled = !has || entry.isNew;
  $('#deleteBtn').disabled = !has || entry.isNew || entry.readOnly || Boolean(entry.revision);
  $('#saveBtn').disabled = !has || entry.readOnly;
  $('#saveBtn').textContent = !has ? 'Save' : entry.revision ? 'Restore this version' : entry.isNew ? 'Create' : 'Save';
}
function showMeta(d) {
  const users = (d.users || []).map((u) => String(u).replace('users/', ''));
  const attrs = d.attributes && Object.keys(d.attributes).length ? JSON.stringify(d.attributes) : '';
  $('#meta').innerHTML = [
    `<span><b>Key</b> ${esc(entry.key)}</span>`,
    `<span><b>Store</b> ${esc(store)} / ${esc(scope())}</span>`,
    d.revisionCreateTime ? `<span><b>Saved</b> ${esc(when(d.revisionCreateTime))}</span>` : '',
    d.revisionId ? `<span><b>Version</b> ${esc(d.revisionId)}</span>` : '',
    users.length ? `<span><b>User IDs</b> ${esc(users.join(', '))}</span>` : '',
    attrs ? `<span><b>Attributes</b> ${esc(attrs.length > 120 ? attrs.slice(0, 120) + '…' : attrs)}</span>` : '',
    entry.revision ? '<span class="ds-warn">Looking at an earlier version. Press Restore to make it the current value.</span>' : '',
    entry.isNew ? '<span class="ds-warn">This key has no value yet. Type one and press Create.</span>' : '',
    entry.readOnly ? '<span class="ds-warn">Keys with @ in them can be viewed here but not changed.</span>' : '',
  ].filter(Boolean).join('');
}
async function openKey(key, revision = '') {
  if (!ready()) return;
  msg(revision ? 'Loading that version…' : 'Loading…');
  $('#keyIn').value = key;
  try {
    const d = await roblox('entry?' + q({ store, scope: scope(), key, ...(revision ? { revision } : {}) }));
    entry = { key, etag: d.etag || '', users: d.users || [], attributes: d.attributes || {}, isNew: false, revision, readOnly: key.includes('@') };
    $('#value').value = JSON.stringify(d.value === undefined ? null : d.value, null, 2);
    showMeta(d);
    msg(d.state === 'DELETED' ? 'This version was deleted.' : '');
  } catch (e) {
    if (e.status === 404 && !revision) {
      entry = { key, etag: '', users: [], attributes: {}, isNew: true, revision: '', readOnly: key.includes('@') };
      $('#value').value = '';
      showMeta({});
      msg('');
    } else { msg(explain(e), 'err'); }
  }
  if (!revision) $('#versions').hidden = true;
  buttons();
}
$('#reloadBtn').onclick = () => { if (entry) openKey(entry.key); };
$('#formatBtn').onclick = () => {
  try { $('#value').value = JSON.stringify(JSON.parse($('#value').value), null, 2); msg(''); }
  catch { msg("That isn't valid JSON yet, so it can't be formatted.", 'err'); }
};

// save (or restore an earlier version as the newest one)
$('#saveBtn').onclick = async () => {
  if (!entry || !ready()) return;
  let value;
  try { value = JSON.parse($('#value').value); }
  catch { msg("That isn't valid JSON. Text needs quotes, like \"hello\". Numbers, true/false, tables {} and lists [] don't.", 'err'); return; }
  const restoring = Boolean(entry.revision);
  if (restoring && !confirm(`Make this earlier version the current value of ${entry.key}?`)) return;
  const btn = $('#saveBtn');
  btn.disabled = true; msg(restoring ? 'Restoring…' : 'Saving…');
  try {
    const body = { value, users: entry.users, attributes: entry.attributes };
    if (entry.etag && !restoring) body.etag = entry.etag;   // Roblox refuses the save if the entry changed since it was opened
    const create = entry.isNew || restoring ? { create: '1' } : {};
    const d = await sendJson('entry?' + q({ store, scope: scope(), key: entry.key, ...create }), 'PATCH', body);
    entry = { ...entry, etag: d.etag || '', isNew: false, revision: '' };
    showMeta(d);
    track('datastore_save');   // Google Analytics (/rs-kit.js)
    msg(restoring ? 'Restored. That version is now the current value.' : 'Saved.', 'ok');
    if (!$('#versions').hidden) loadVersions();
  } catch (e) {
    msg(e.status === 409 || e.status === 412
      ? 'This entry changed after you opened it (maybe the game saved over it). Press Reload to get the latest, then make your change again.'
      : explain(e), 'err');
  }
  buttons();
};

$('#deleteBtn').onclick = async () => {
  if (!entry || entry.isNew || !ready()) return;
  if (!confirm(`Delete ${entry.key} from ${store}?\n\nRoblox keeps its versions for 30 days, so you can still restore it from Versions until then.`)) return;
  msg('Deleting…');
  try {
    await roblox('entry?' + q({ store, scope: scope(), key: entry.key }), { method: 'DELETE' });
    const key = entry.key;
    entry = { key, etag: '', users: [], attributes: {}, isNew: true, revision: '', readOnly: false };
    $('#value').value = '';
    showMeta({});
    msg('Deleted. Open Versions to bring it back within 30 days.', 'ok');
    $('#keys').querySelector(`[data-key="${CSS.escape(key)}"]`)?.remove();
  } catch (e) { msg(explain(e), 'err'); }
  buttons();
  $('#versionsBtn').disabled = false;
};

// ---------- versions ----------
async function loadVersions() {
  if (!entry || !ready()) return;
  const box = $('#versions');
  box.hidden = false;
  box.innerHTML = '<p class="rt-empty">Loading versions…</p>';
  try {
    const res = await roblox('revisions?' + q({ store, scope: scope(), key: entry.key }));
    const list = res.dataStoreEntries || [];
    box.innerHTML = !list.length ? '<p class="rt-empty">No earlier versions.</p>'
      : `<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Saved</th><th>Version</th><th>State</th><th></th></tr></thead><tbody>
        ${list.map((v) => {
          const id = v.revisionId || String(v.path || '').split('@').pop();
          return `<tr><td>${esc(when(v.revisionCreateTime))}</td><td class="rt-mono">${esc(id)}</td>
            <td>${v.state === 'DELETED' ? '<span class="rt-state err">Deleted</span>' : '<span class="rt-state">Saved</span>'}</td>
            <td>${v.state === 'DELETED' ? '' : `<button type="button" class="rt-btn small" data-rev="${esc(id)}">View</button>`}</td></tr>`;
        }).join('')}</tbody></table></div>
        <p class="rt-small">Roblox keeps versions for 30 days. View one, then press Restore to put it back.</p>`;
  } catch (e) {
    box.innerHTML = `<p class="rt-msg err">${esc(explain(e))}</p>`;
  }
}
$('#versionsBtn').onclick = () => { if ($('#versions').hidden) loadVersions(); else $('#versions').hidden = true; };
$('#versions').addEventListener('click', (e) => {
  const rev = e.target.dataset.rev;
  if (rev && entry) openKey(entry.key, rev);
});

// ---------- game ----------
gamePicker($('#game'), (g) => {
  const changed = (picked && picked.universeId) !== (g && g.universeId);
  picked = g;
  if (!changed) return;
  store = ''; $('#storeName').textContent = '';
  $('#stores').innerHTML = `<p class="rt-empty">${g ? 'Press Load to list the data stores.' : 'Choose your game, then press Load.'}</p>`;
  $('#keys').innerHTML = '<p class="rt-empty">Pick a data store.</p>';
  $('#moreStores').hidden = $('#moreKeys').hidden = true;
  closeEntry();
});
onChange(() => { if (!blocker() && $('#msg').classList.contains('err') && /Log in|Connect/.test($('#msg').textContent)) msg(''); });
buttons();
