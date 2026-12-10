// robloxservice.com header, on every page: the Tools menu closes on a click outside it or on Escape,
// and the Account link gets a dot once a Roblox key is connected (see rs-kit.js). Each tool has its own key:
// on a tool with the account cards at the top, the link goes to them (#key) and the dot is for that tool's key;
// elsewhere it goes to the plans page's account card and is lit when any tool has a key.
(() => {
  const menu = document.querySelector('.rs-menu');
  if (menu) {
    document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); }
    });
  }
  // Google Analytics: a click on a link to the plans page (Get a plan, the header's Plans link, ...) counts as plan_click.
  // GA keeps the page it was on, so the reports show where people went to the plans from.
  if (!location.pathname.startsWith('/plans')) {
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a || typeof window.gtag !== 'function') return;
      let u; try { u = new URL(a.href, location.href); } catch { return; }
      if (u.origin === location.origin && u.pathname === '/plans/') window.gtag('event', 'plan_click');
    });
  }
  // keep in step with TOOLS in rs-kit.js
  const TOOLS = {
    'roblox-audio-converter': 'audio', 'roblox-bulk-image-uploader': 'images', 'roblox-clothing-previewer': 'clothing',
    'roblox-text-to-speech': 'speech', 'roblox-game-pass-creator': 'passes', 'roblox-datastore-editor': 'datastore',
    'roblox-server-control': 'servers',
  };
  const tool = TOOLS[location.pathname.split('/')[1]] || '';
  // the Clothing Previewer has no cards: it asks for its key under Upload to Roblox
  if (tool && tool !== 'clothing') document.querySelectorAll('.rs-acct-dot').forEach((d) => { const a = d.closest('a'); if (a) a.href = '#key'; });
  const read = (area, k) => { try { return JSON.parse(area.getItem(k)); } catch { return null; } };
  const has = (t) => t === 'audio'
    ? Boolean((read(localStorage, 'ac.key') || read(sessionStorage, 'rs.key')) && (read(localStorage, 'ac.cfg') || {}).creatorId)
    : Boolean((read(localStorage, 'rs.key.' + t) || read(sessionStorage, 'rs.key.' + t)) && (read(localStorage, 'rs.cfg.' + t) || {}).creatorId);
  const dot = () => {
    let on = false;
    try { on = tool ? has(tool) : Object.values(TOOLS).some(has); } catch {}
    document.querySelectorAll('.rs-acct-dot').forEach((d) => d.classList.toggle('on', on));
  };
  dot();
  addEventListener('storage', dot);
  addEventListener('rs-account', dot);
})();
