// robloxservice.com home: "Welcome, <Google name>" and every tool. Signing in, each tool's Roblox key and the plan are on
// the pages of the tools that need them (rs-kit.js accountBar); here the tool cards only say whether that tool's key is
// added in this browser, and what a tool allows without a plan.
import { $, TOOLS, connected, currentMe, loadMe, onChange } from '/rs-kit.js';

// old links to a tool's key tab on the home page (/#key-speech) open that tool's own page, where the key is added now
{
  const m = location.hash.match(/^#key-([a-z]+)$/);
  const t = m && TOOLS.find((x) => x.id === m[1]);
  if (t) location.replace(t.path + '#key');
}

function render() {
  const me = currentMe(), u = me.user;
  // the name slides in when it shows up (un-hiding restarts its animation). Trailing dots are dropped so it never ends in ".."
  const name = u ? (u.name.replace(/[.\s]+$/, '') || u.name) : '';
  $('#helloName').textContent = name;
  $('#helloComma').hidden = !name;
  $('#helloWrap').hidden = !name;
  // each tool card that needs a key says whether its key is added
  document.querySelectorAll('.rs-tcard[data-tool] [data-keychip]').forEach((chip) => {
    const ok = connected(chip.closest('[data-tool]').dataset.tool);
    chip.textContent = ok ? 'Key added' : 'Uses a Roblox key';
    chip.classList.toggle('ok', ok);
  });
  // each limited tool card says what it allows without a plan, or that the plan covers it
  const active = Boolean(u && me.plan && me.plan.active);
  document.querySelectorAll('.rs-tcard-plan').forEach((el) => {
    el.dataset.free = el.dataset.free || el.textContent;
    el.textContent = active ? 'Unlimited with your plan' : el.dataset.free;
    el.classList.toggle('on', active);
  });
}

// cards light up where the pointer is
document.querySelectorAll('.rs-tcard').forEach((el) => {
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    el.style.setProperty('--my', (e.clientY - r.top) + 'px');
  });
});

onChange(render);
render();
loadMe();
