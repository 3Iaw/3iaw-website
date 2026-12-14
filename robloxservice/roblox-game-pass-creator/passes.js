// Roblox Game Pass & Developer Product Creator (robloxservice.com/roblox-game-pass-creator/): fill in rows (or paste them
// from a spreadsheet) and create them all in the picked game, one after another; then list what the game has and copy
// the IDs as a Luau table. Accounts and Roblox calls: /rs-kit.js; the Worker checks every field again.
import { $, esc, accountBar, blockedNotice, blocker, blockerText, gamePicker, roblox, explain, copy, toast, onChange, track } from '/rs-kit.js';

accountBar($('#bar'));
blockedNotice($('#blocked'));

const KIND = {
  passes: { one: 'game pass', many: 'game passes', title: 'Game passes', list: 'gamePasses', id: 'gamePassId', luau: 'GamePasses' },
  products: { one: 'developer product', many: 'developer products', title: 'Developer products', list: 'developerProducts', id: 'productId', luau: 'Products' },
};
let kind = 'passes', busy = false, seq = 0;
const rows = [];        // { id, name, description, price, forSale, icon: File|null, iconUrl, state, error, newId }
let existing = [], nextToken = '', loading = false, picked = null;

function msg(t, k = '') { const m = $('#msg'); m.textContent = t; m.className = 'rt-msg' + (k ? ' ' + k : ''); }
const priceOf = (x) => (x.priceInformation && x.priceInformation.defaultPriceInRobux) ?? null;

// ---------- rows ----------
function addRow(r = {}) {
  rows.push({ id: 'p' + (++seq), name: '', description: '', price: '', forSale: true, icon: null, iconUrl: '', state: 'new', ...r });
}
function renderButton() {
  const k = KIND[kind];
  const todo = rows.filter((r) => r.state !== 'done' && r.name.trim()).length;
  const btn = $('#createBtn');
  btn.disabled = busy || !todo;
  btn.textContent = busy ? 'Creating…' : todo ? `Create ${todo} ${todo > 1 ? k.many : k.one}` : 'Create';
}
function render() {
  const k = KIND[kind];
  $('#newTitle').textContent = 'New ' + k.many;
  $('#listTitle').textContent = k.title + ' in this game';
  renderButton();
  $('#rows').innerHTML = rows.map((r) => {
    const locked = busy || r.state === 'done' || r.state === 'up';
    const d = locked ? ' disabled' : '';
    return `<tr data-id="${r.id}" class="${r.state === 'done' ? 'done' : r.state === 'fail' ? 'fail' : ''}">
      <td><label class="pc-icon" title="Choose an icon">${r.iconUrl ? `<img class="rt-thumb" src="${r.iconUrl}" alt="">` : '<span class="rt-thumb pc-noicon">+</span>'}
        <input type="file" accept="image/png,image/jpeg,image/bmp" hidden${d}></label></td>
      <td><input type="text" data-f="name" maxlength="120" value="${esc(r.name)}" placeholder="VIP" aria-label="Name"${d}></td>
      <td><input type="text" data-f="description" maxlength="1000" value="${esc(r.description)}" placeholder="What it gives" aria-label="Description"${d}></td>
      <td class="num"><input type="number" data-f="price" min="1" step="1" value="${esc(r.price)}" placeholder="99" aria-label="Price in Robux" style="width:90px"${d}></td>
      <td><input type="checkbox" data-f="forSale"${r.forSale ? ' checked' : ''} aria-label="For sale"${d}></td>
      <td><span class="rt-state${r.state === 'done' ? ' ok' : r.state === 'fail' ? ' err' : ''}"${r.state === 'fail' ? ` title="${esc(r.error)}"` : ''}>${
        r.state === 'done' ? 'Created: <span class="rt-mono">' + r.newId + '</span>' : r.state === 'up' ? 'Creating…' : r.state === 'fail' ? 'Failed (see below)' : 'Ready'}</span></td>
      <td>${locked ? '' : '<button type="button" class="rt-btn small" data-remove>Remove</button>'}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="7"><p class="rt-empty" style="margin:0">No rows. Press Add row.</p></td></tr>`;
}
const rowOf = (el) => rows.find((r) => r.id === el.closest('tr')?.dataset.id);
$('#rows').addEventListener('input', (e) => {
  const r = rowOf(e.target), f = e.target.dataset.f;
  if (!r || !f) return;
  r[f] = f === 'forSale' ? e.target.checked : e.target.value;
  if (r.state === 'fail') { r.state = 'new'; const st = e.target.closest('tr').querySelector('.rt-state'); st.className = 'rt-state'; st.textContent = 'Ready'; }
  renderButton();   // not render(): rebuilding the rows would take the cursor out of the field being typed in
});
$('#rows').addEventListener('change', (e) => {
  if (e.target.type !== 'file') return;
  const r = rowOf(e.target), f = e.target.files[0];
  if (!r || !f) return;
  if (!/^image\/(png|jpeg|bmp)$/.test(f.type) || f.size > 5 * 1024 * 1024) { msg('Icons must be PNG, JPG or BMP under 5 MB.', 'err'); return; }
  if (r.iconUrl) URL.revokeObjectURL(r.iconUrl);
  r.icon = f; r.iconUrl = URL.createObjectURL(f);
  render();
});
$('#rows').addEventListener('click', (e) => {
  if (!e.target.hasAttribute('data-remove')) return;
  const i = rows.findIndex((r) => r.id === e.target.closest('tr').dataset.id);
  if (i >= 0) { if (rows[i].iconUrl) URL.revokeObjectURL(rows[i].iconUrl); rows.splice(i, 1); render(); }
});
$('#addBtn').onclick = () => { addRow(); render(); $('#rows tr:last-child input[data-f="name"]')?.focus(); };

// ---------- paste from a spreadsheet: name, price, description ----------
$('#pasteBtn').onclick = () => { $('#pasteBox').hidden = false; $('#pasteIn').focus(); };
$('#pasteCancel').onclick = () => { $('#pasteBox').hidden = true; };
$('#pasteAdd').onclick = () => {
  const lines = $('#pasteIn').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let added = 0;
  for (const line of lines) {
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());
    if (!cells[0] || /^name$/i.test(cells[0])) continue;   // skip a header row
    const price = (cells[1] || '').replace(/[^\d]/g, '');
    addRow({ name: cells[0].slice(0, 120), price, description: cells.slice(2).join(', ').slice(0, 1000) });
    added++;
  }
  // drop empty rows the paste replaces
  for (let i = rows.length - 1; i >= 0; i--) if (!rows[i].name && !rows[i].price && !rows[i].description && !rows[i].icon && rows.length > added) rows.splice(i, 1);
  $('#pasteIn').value = ''; $('#pasteBox').hidden = true;
  msg(added ? `Added ${added} row${added > 1 ? 's' : ''}. Add icons if you want, then press Create.` : 'Nothing to add. Put one item on each line.', added ? '' : 'err');
  render();
};

// ---------- game passes or developer products ----------
document.querySelectorAll('#kindPick button').forEach((b) => {
  b.onclick = () => {
    if (busy || kind === b.dataset.v) return;
    kind = b.dataset.v;
    document.querySelectorAll('#kindPick button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    msg('');
    render(); loadExisting();
  };
});

// ---------- create, one after another ----------
$('#createBtn').onclick = async () => {
  const b = blocker();
  if (b) { msg(blockerText(b), 'err'); return; }
  const g = picked;
  if (!g) { msg('Pick your game first (top of the page).', 'err'); return; }
  const todo = rows.filter((r) => r.state !== 'done' && r.name.trim());
  const noPrice = todo.find((r) => r.forSale && !/^\d+$/.test(String(r.price)));
  if (noPrice) { msg(`"${noPrice.name}" is for sale but has no price. Set one, or untick For sale.`, 'err'); return; }
  const k = KIND[kind], path = kind + '?universeId=' + g.universeId;
  busy = true; msg(''); render();
  let made = 0, failed = 0, lastError = '';
  for (const r of todo) {
    r.state = 'up'; render();
    const fd = new FormData();
    fd.append('name', r.name.trim());
    if (r.description.trim()) fd.append('description', r.description.trim());
    if (/^\d+$/.test(String(r.price))) fd.append('price', String(Number(r.price)));
    fd.append('isForSale', String(Boolean(r.forSale)));
    if (r.icon) fd.append('imageFile', r.icon);
    try {
      const res = await roblox(path, { method: 'POST', body: fd });
      r.newId = String(res[k.id] || res.gamePassId || res.productId || '?');
      r.state = 'done'; made++;
    } catch (e) {
      r.state = 'fail'; r.error = explain(e); failed++; lastError = r.error;
      if (e.needLogin || e.needPlan || e.status === 401 || e.status === 403) {   // every other row would fail the same way
        msg(r.error, 'err');
        todo.forEach((x) => { if (x.state === 'up') x.state = 'new'; });
        break;
      }
    }
    render();
  }
  busy = false; render();
  if (!$('#msg').textContent) {
    msg(failed ? `${made} created, ${failed} failed: ${lastError}` : `Created ${made} ${made === 1 ? k.one : k.many}.`, failed ? 'err' : 'ok');
  }
  if (made) track('passes_create', { count: made });   // Google Analytics (/rs-kit.js)
  if (made) loadExisting();
};

// ---------- what the game already has ----------
async function loadExisting(more = false) {
  const g = picked, box = $('#existing');
  if (!g) { existing = []; box.innerHTML = '<p class="rt-empty">Choose your game to see what it has.</p>'; return; }
  if (blocker()) { box.innerHTML = '<p class="rt-empty">' + esc(blockerText(blocker())) + '</p>'; return; }
  if (loading) return;
  loading = true;
  const k = KIND[kind], forKind = kind;
  if (!more) { existing = []; nextToken = ''; box.innerHTML = '<p class="rt-empty">Loading…</p>'; }
  try {
    const res = await roblox(`${kind}?universeId=${g.universeId}${more && nextToken ? '&pageToken=' + encodeURIComponent(nextToken) : ''}`);
    if (forKind !== kind) return;
    existing = existing.concat(res[k.list] || []);
    nextToken = res.nextPageToken || '';
    renderExisting();
  } catch (e) {
    box.innerHTML = `<p class="rt-msg err">${esc(explain(e))}</p>`;
  } finally { loading = false; }
}
function renderExisting() {
  const k = KIND[kind], box = $('#existing');
  if (!existing.length) { box.innerHTML = `<p class="rt-empty">This game has no ${k.many} yet.</p>`; return; }
  box.innerHTML = `<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Name</th><th>ID</th><th class="num">Price</th><th>For sale</th><th></th></tr></thead><tbody>
    ${existing.map((x, i) => `<tr><td>${esc(x.name)}</td><td class="rt-mono">${x[k.id]}</td>
      <td class="num">${priceOf(x) != null ? 'R$ ' + priceOf(x) : '–'}</td><td>${x.isForSale ? 'Yes' : 'No'}</td>
      <td><button type="button" class="rt-btn small" data-i="${i}">Copy ID</button></td></tr>`).join('')}
    </tbody></table></div>${nextToken ? '<div class="rt-actions" style="margin-top:.8rem"><button type="button" class="rt-btn small" id="moreBtn">Load more</button></div>' : ''}`;
}
$('#existing').addEventListener('click', (e) => {
  if (e.target.id === 'moreBtn') { loadExisting(true); return; }
  const x = existing[e.target.dataset.i];
  if (x) copy(String(x[KIND[kind].id]), 'Copied ' + x[KIND[kind].id]);
});
$('#refreshBtn').onclick = () => loadExisting();
$('#copyBtn').onclick = () => {
  const k = KIND[kind];
  if (!existing.length) { toast('Nothing to copy yet'); return; }
  const key = (n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `[${JSON.stringify(n)}]`);
  const seen = {};
  const lines = existing.map((x) => {
    let n = x.name || String(x[k.id]);
    seen[n] = (seen[n] || 0) + 1;
    if (seen[n] > 1) n += '_' + seen[n];
    return `\t${key(n)} = ${x[k.id]},`;
  });
  copy(`local ${k.luau} = {\n${lines.join('\n')}\n}\n\nreturn ${k.luau}\n`, `Copied ${existing.length} IDs as Luau`);
};

gamePicker($('#game'), (g) => { picked = g; loadExisting(); });
// after logging in or connecting Roblox (here or in another tab), load the list that couldn't load before
let wasBlocked = Boolean(blocker());
onChange(() => { const now = Boolean(blocker()); if (wasBlocked && !now) loadExisting(); wasBlocked = now; });
addRow(); addRow(); addRow();
render();
