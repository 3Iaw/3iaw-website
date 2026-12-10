// Roblox Server Control (robloxservice.com/roblox-server-control/): send a message to every live server of a game
// (MessagingService, Open Cloud publishMessage) and restart its servers (restartServers), with the scripts a game needs
// to show the message. Accounts and Roblox calls: /rs-kit.js.
import { $, store, onSynced, accountBar, blockedNotice, blocker, blockerText, gamePicker, sendJson, explain, copy, track } from '/rs-kit.js';

accountBar($('#bar'));
blockedNotice($('#blocked'));
let picked = null;
gamePicker($('#game'), (g) => { picked = g; });

const say = (el, t, kind = '') => { el.textContent = t; el.className = 'rt-msg' + (kind ? ' ' + kind : ''); };
function ready(el) {
  const b = blocker();
  if (b) { say(el, blockerText(b), 'err'); return false; }
  if (!picked) { say(el, 'Pick your game first (top of the page).', 'err'); return false; }
  return true;
}

// ---------- announcement ----------
const topic = $('#topic'), message = $('#message');
topic.value = store.get('sc.topic', 'Announcements');
onSynced((names) => { if (names.includes('sc.topic') && !message.value) topic.value = store.get('sc.topic', 'Announcements'); });
const bytes = (s) => new TextEncoder().encode(s).length;
function showCount() {
  const n = bytes(message.value);
  $('#count').textContent = n + ' / 1024';
  $('#count').style.color = n > 1024 ? '#f08a8a' : '';
}
message.addEventListener('input', showCount);
showCount();

const luaString = (s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
function scripts() {
  const t = topic.value.trim() || 'Announcements';
  $('#serverCode').textContent = `-- Shows messages sent from robloxservice.com Server Control to every player
local MessagingService = game:GetService("MessagingService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local TOPIC = ${luaString(t)}

local event = ReplicatedStorage:FindFirstChild("Announcement") or Instance.new("RemoteEvent")
event.Name = "Announcement"
event.Parent = ReplicatedStorage

local ok, err = pcall(function()
	MessagingService:SubscribeAsync(TOPIC, function(message)
		event:FireAllClients(tostring(message.Data))
	end)
end)
if not ok then
	warn("Announcements: couldn't subscribe: " .. tostring(err))
end
`;
  $('#clientCode').textContent = `-- Shows announcements as a notification and in the chat
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local StarterGui = game:GetService("StarterGui")
local TextChatService = game:GetService("TextChatService")

local event = ReplicatedStorage:WaitForChild("Announcement")

event.OnClientEvent:Connect(function(text)
	local channels = TextChatService:FindFirstChild("TextChannels")
	local general = channels and channels:FindFirstChild("RBXGeneral")
	if general then
		local safe = text:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;")
		general:DisplaySystemMessage("[Announcement] " .. safe)
	end
	-- SetCore can fail for a moment while the game loads, so try a few times
	for _ = 1, 5 do
		local ok = pcall(function()
			StarterGui:SetCore("SendNotification", {
				Title = "Announcement",
				Text = text,
				Duration = 10,
			})
		end)
		if ok then
			break
		end
		task.wait(1)
	end
end)
`;
}
topic.addEventListener('input', scripts);
scripts();
$('#copyServer').onclick = () => copy($('#serverCode').textContent, 'Copied the Script');
$('#copyClient').onclick = () => copy($('#clientCode').textContent, 'Copied the LocalScript');

$('#msgForm').onsubmit = async (e) => {
  e.preventDefault();
  const status = $('#msgStatus');
  if (!ready(status)) return;
  const t = topic.value.trim(), m = message.value;
  if (!t) { say(status, 'Enter the topic your game listens to.', 'err'); topic.focus(); return; }
  if (!m.trim()) { say(status, 'Type a message.', 'err'); message.focus(); return; }
  if (bytes(m) > 1024) { say(status, 'Messages can be up to 1 KB. Make it a little shorter.', 'err'); return; }
  store.set('sc.topic', t);
  const btn = $('#sendBtn');
  btn.disabled = true; say(status, 'Sending…');
  try {
    await sendJson('message?universeId=' + picked.universeId, 'POST', { topic: t, message: m });
    track('servers_message');   // Google Analytics (/rs-kit.js)
    say(status, `Sent to every live server of ${picked.name}. Servers that don't have the script above just ignore it.`, 'ok');
  } catch (ex) { say(status, explain(ex), 'err'); }
  finally { btn.disabled = false; }
};

// ---------- restart ----------
let which = 'old';
const NOTES = {
  old: 'Just the servers still on an older version. Publish your update first.',
  all: 'Every server, even the ones already up to date. Everyone playing gets kicked out.',
};
document.querySelectorAll('#whichPick button').forEach((b) => {
  b.onclick = () => {
    which = b.dataset.v;
    document.querySelectorAll('#whichPick button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    $('#whichNote').textContent = NOTES[which];
  };
});
$('#bleed').onchange = () => { $('#bleedBox').hidden = !$('#bleed').checked; };
$('#bleedMin').oninput = () => { $('#bleedV').textContent = $('#bleedMin').value; };

$('#restartForm').onsubmit = async (e) => {
  e.preventDefault();
  const status = $('#restartStatus');
  if (!ready(status)) return;
  const bleed = $('#bleed').checked, minutes = Number($('#bleedMin').value);
  const what = which === 'all' ? 'every server' : 'the servers running an older version';
  const how = bleed ? `They stop taking new players and close within ${minutes} minute${minutes > 1 ? 's' : ''}.` : 'Players in them are disconnected now.';
  if (!confirm(`Restart ${what} of ${picked.name}?\n\n${how}`)) return;
  const btn = $('#restartBtn');
  btn.disabled = true; say(status, 'Restarting…');
  try {
    const body = { closeAllVersions: which === 'all' };
    if (bleed) Object.assign(body, { bleedOffServers: true, bleedOffDurationMinutes: minutes });
    await sendJson('restart?universeId=' + picked.universeId, 'POST', body);
    track('servers_restart');
    say(status, bleed ? `Done. The servers close within ${minutes} minute${minutes > 1 ? 's' : ''}.` : 'Done. The servers are restarting.', 'ok');
  } catch (ex) { say(status, explain(ex), 'err'); }
  finally { btn.disabled = false; }
};
