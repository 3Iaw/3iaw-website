// Roblox game image downloader (robloxservice.com/roblox-game-images/).
// The Worker looks the experience up (/api/experience) and hands images back as files (/api/image),
// because Roblox's APIs don't answer browsers on other sites.
(() => {
  const $ = (s) => document.querySelector(s);
  const form = $('#exForm'), input = $('#exInput'), go = $('#exGo'), msg = $('#exMsg');
  let current = null;

  // accepts a game link (roblox.com/games/<id>/...), a link with ?placeId=, or the number itself
  function placeIdFrom(text) {
    const t = text.trim();
    if (/^\d{3,20}$/.test(t)) return t;
    const m = t.match(/roblox\.com\/(?:[a-z]{2}\/)?games\/(\d{3,20})/i) || t.match(/[?&]placeId=(\d{3,20})/i);
    return m ? m[1] : null;
  }
  const slug = (s) => String(s || 'roblox-game').replace(/[^\w ()-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'roblox-game';
  const dl = (src, name) => '/api/image?url=' + encodeURIComponent(src) + '&name=' + encodeURIComponent(name);

  function show(d) {
    current = d;
    const base = slug(d.name);
    $('#exName').textContent = d.name || 'Untitled experience';
    $('#exMeta').textContent = [d.creator ? 'by ' + d.creator : '', 'Place ' + d.placeId, 'Universe ' + d.universeId].filter(Boolean).join(' · ');
    $('#exOpen').href = 'https://www.roblox.com/games/' + d.placeId;
    const icon = $('#exIcon');
    if (d.icon) {
      icon.src = d.icon; icon.alt = (d.name || 'Game') + ' icon';
      $('#exIconDl').href = dl(d.icon, base + '-icon');
      $('#exIconDl').hidden = false; $('#exIconCopy').hidden = false;
    } else {
      icon.removeAttribute('src');
      $('#exIconDl').hidden = true; $('#exIconCopy').hidden = true;
    }
    const grid = $('#exGrid');
    grid.innerHTML = '';
    d.thumbnails.forEach((src, i) => {
      const fig = document.createElement('figure');
      fig.className = 'ex-shot';
      const img = document.createElement('img');
      img.src = src; img.loading = 'lazy'; img.alt = (d.name || 'Game') + ' thumbnail ' + (i + 1);
      const cap = document.createElement('figcaption');
      const label = document.createElement('span');
      label.textContent = (i + 1) + ' · 768 × 432';
      const a = document.createElement('a');
      a.className = 'ex-btn'; a.textContent = 'Download';
      a.href = dl(src, base + '-thumbnail-' + (i + 1)); a.setAttribute('download', '');
      cap.append(label, a);
      fig.append(img, cap);
      grid.append(fig);
    });
    const n = d.thumbnails.length;
    $('#exCount').textContent = n ? n + (n === 1 ? ' image' : ' images') + ' · 768 × 432' : '';
    $('#exAll').hidden = n < 2;
    $('#exNone').hidden = n > 0;
    $('#exResult').hidden = false;
  }

  async function lookup(placeId) {
    msg.className = 'ex-msg busy'; msg.textContent = 'Looking it up…';
    go.disabled = true;
    try {
      const r = await fetch('/api/experience?placeId=' + placeId);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't load that experience. Try again.");
      msg.textContent = ''; msg.className = 'ex-msg';
      show(d);
      history.replaceState(null, '', '?placeId=' + placeId);
      // Google Analytics (the page's Google Tag Manager): a game was looked up
      try { if (typeof window.gtag === 'function') window.gtag('event', 'game_images_lookup'); } catch {}
    } catch (e) {
      msg.className = 'ex-msg'; msg.textContent = e.message === 'Failed to fetch' ? "Couldn't reach the site. Check your connection." : e.message;
    } finally {
      go.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = placeIdFrom(input.value);
    if (!id) { msg.className = 'ex-msg'; msg.textContent = 'Paste a game link like roblox.com/games/123456/… or just the place ID.'; return; }
    lookup(id);
  });

  $('#exIconCopy').addEventListener('click', async () => {
    if (!current || !current.icon) return;
    const b = $('#exIconCopy');
    try { await navigator.clipboard.writeText(current.icon); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed'; }
    setTimeout(() => { b.textContent = 'Copy image link'; }, 1600);
  });

  // one file after another, so the browser doesn't block them as a burst
  $('#exAll').addEventListener('click', async () => {
    const links = [...document.querySelectorAll('#exGrid a[download]')];
    for (const a of links) { a.click(); await new Promise((r) => setTimeout(r, 450)); }
  });

  $('#year').textContent = new Date().getFullYear();
  const q = new URLSearchParams(location.search).get('placeId');
  if (q && /^\d{3,20}$/.test(q)) { input.value = q; lookup(q); }
})();
