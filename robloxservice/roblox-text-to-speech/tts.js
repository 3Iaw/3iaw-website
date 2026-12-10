// Roblox Text to Speech (robloxservice.com/roblox-text-to-speech/): English text -> an audio asset on the connected account,
// made by Roblox itself (Open Cloud generateSpeechAsset). The voice lines made here are listed in this browser (tts.done), and kept with the Google account (/rs-sync.js).
import { $, esc, store, onSynced, accountBar, blockedNotice, blocker, blockerText, gamePicker, sendJson, waitFor, assetIdOf, explain, copy, track } from '/rs-kit.js';

accountBar($('#bar'));
blockedNotice($('#blocked'));
const game = gamePicker($('#game'), () => {});

// Roblox's voices (speechStyle.voiceId)
const VOICES = [
  ['1', 'British male'], ['2', 'British female'], ['3', 'US male 1'], ['4', 'US female 1'], ['5', 'US male 2'],
  ['6', 'US female 2'], ['7', 'Australian male'], ['8', 'Australian female'], ['9', 'Retro 1'], ['10', 'Retro 2'], ['11', 'Host'],
];
const voiceName = (id) => (VOICES.find((v) => v[0] === String(id)) || [, 'Voice ' + id])[1];
const prefs = store.get('tts.prefs', { voiceId: '4', pitch: 0, speed: 1 });
$('#voices').innerHTML = VOICES.map(([id, label]) =>
  `<label><input type="radio" name="voice" value="${id}"${id === String(prefs.voiceId) ? ' checked' : ''}> ${label}</label>`).join('');
if (!$('#voices input:checked')) $('#voices input').checked = true;

// text counter, pitch and speed labels
const text = $('#text'), pitch = $('#pitch'), speed = $('#speed');
pitch.value = prefs.pitch; speed.value = prefs.speed;
const showCount = () => { $('#count').textContent = text.value.length + ' / 300'; };
const showPitch = () => { const p = Number(pitch.value); $('#pitchV').textContent = (p > 0 ? '+' : '') + p; };
const showSpeed = () => { $('#speedV').textContent = Number(speed.value).toFixed(2).replace(/\.?0+$/, '') + '×'; };
text.addEventListener('input', showCount); pitch.addEventListener('input', showPitch); speed.addEventListener('input', showSpeed);
showCount(); showPitch(); showSpeed();

function msg(t, kind = '') { const m = $('#msg'); m.textContent = t; m.className = 'rt-msg' + (kind ? ' ' + kind : ''); }

// ---------- make the audio ----------
let busy = false;
$('#ttsForm').onsubmit = async (e) => {
  e.preventDefault();
  if (busy) return;
  const b = blocker();
  if (b) { msg(blockerText(b), 'err'); return; }
  const g = game.get();
  if (!g) { msg('Pick your game first (top of the page). Roblox only makes speech for a game you own.', 'err'); $('#game').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const words = text.value.trim();
  if (!words) { msg('Type what the voice should say.', 'err'); text.focus(); return; }
  const voiceId = $('#voices input:checked').value, p = Number(pitch.value), s = Number(speed.value);
  store.set('tts.prefs', { voiceId, pitch: p, speed: s });
  busy = true;
  const btn = $('#goBtn');
  btn.disabled = true; btn.textContent = 'Making audio…'; msg('Roblox is making the audio. Give it a few seconds.');
  try {
    const op = await sendJson('speech?universeId=' + g.universeId, 'POST', { text: words, voiceId, pitch: p, speed: s });
    const res = await waitFor(op, 90);
    const id = assetIdOf(res);
    lines.unshift({ id, text: words, voice: voiceId, name: $('#name').value.trim(), game: g.name, at: Date.now() });
    lines.splice(100);
    store.set('tts.done', lines);
    renderLines();
    track('speech_create');   // Google Analytics (/rs-kit.js)
    const left = Number.isFinite(res.remainingQuota) ? ` You can make ${res.remainingQuota} more this month.` : '';
    msg(`Done. The audio ID is ${id}.${left}`, 'ok');
  } catch (ex) {
    msg(explain(ex), 'err');
  } finally {
    busy = false; btn.disabled = false; btn.textContent = 'Make audio';
  }
};

// ---------- the voice lines made (this browser, and the Google account's copy) ----------
const lines = store.get('tts.done', []);
function renderLines() {
  $('#clearBtn').hidden = !lines.length;
  $('#history').innerHTML = !lines.length ? '<p class="rt-empty">Your voice lines show up here.</p>'
    : `<div class="rt-table-wrap"><table class="rt-table"><thead><tr><th>Line</th><th>Voice</th><th>Asset ID</th><th></th></tr></thead><tbody>
      ${lines.map((h, i) => `<tr>
        <td>${h.name ? `<b>${esc(h.name)}</b><br>` : ''}<span class="rt-small" style="margin:0">${esc(h.text.length > 90 ? h.text.slice(0, 90) + '…' : h.text)}</span></td>
        <td>${esc(voiceName(h.voice))}</td>
        <td><a class="rt-mono" href="https://create.roblox.com/store/asset/${h.id}" target="_blank" rel="noopener">${h.id}</a></td>
        <td><button type="button" class="rt-btn small" data-i="${i}">Copy</button></td>
      </tr>`).join('')}</tbody></table></div>`;
}
$('#history').addEventListener('click', (e) => {
  const i = e.target.dataset.i;
  if (i !== undefined && lines[i]) copy('rbxassetid://' + lines[i].id, 'Copied rbxassetid://' + lines[i].id);
});
$('#clearBtn').onclick = () => {
  if (!confirm('Clear the list? The audio stays on Roblox.')) return;
  lines.length = 0; store.set('tts.done', lines); renderLines();
};
// the list and the voice from the Google account (made on another device)
onSynced((names) => {
  if (names.includes('tts.done')) { lines.splice(0, lines.length, ...store.get('tts.done', [])); renderLines(); }
  if (names.includes('tts.prefs')) {
    const p = store.get('tts.prefs', null), r = p && $(`#voices input[value="${CSS.escape(String(p.voiceId))}"]`);
    if (r) r.checked = true;
  }
});
renderLines();
