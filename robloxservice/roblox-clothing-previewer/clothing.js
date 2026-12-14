// Clothing Previewer (robloxservice.com/roblox-clothing-previewer/). Everything runs in the browser: the PNGs are read locally,
// cut into the classic 585x559 template regions and painted onto an R6-style avatar (Three.js):
// a headless R6 body: soft-edged torso, arms and legs in R6 proportions.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { loadMe, blocker, login, uploadImage, explain, copy, keyForm, track } from '/rs-kit.js';

const W = 585, H = 559;
const $ = (s) => document.querySelector(s);

// ---------- template regions (x, y, w, h) ----------
// Box faces in Three.js order: +x, -x, +y (top), -y (bottom), +z (front), -z (back).
// The avatar faces +z, so +x is the avatar's left side. Regions are picked by where they sit in the
// template net, so every face reads the right way round from outside.
const TORSO = [[361, 74, 64, 128], [165, 74, 64, 128], [231, 8, 128, 64], [231, 204, 128, 64], [231, 74, 128, 128], [427, 74, 128, 128]];
const RIGHT = [[19, 355, 64, 128], [151, 355, 64, 128], [217, 289, 64, 64], [217, 485, 64, 64], [217, 355, 64, 128], [85, 355, 64, 128]];
const LEFT = [[374, 355, 64, 128], [506, 355, 64, 128], [308, 289, 64, 64], [308, 485, 64, 64], [308, 355, 64, 128], [440, 355, 64, 128]];
const GUIDE = [
  ['U', 231, 8, 128, 64], ['R', 165, 74, 64, 128], ['FRONT', 231, 74, 128, 128], ['L', 361, 74, 64, 128], ['BACK', 427, 74, 128, 128], ['D', 231, 204, 128, 64],
  ['U', 217, 289, 64, 64], ['L', 19, 355, 64, 128], ['B', 85, 355, 64, 128], ['R', 151, 355, 64, 128], ['F', 217, 355, 64, 128], ['D', 217, 485, 64, 64],
  ['U', 308, 289, 64, 64], ['F', 308, 355, 64, 128], ['L', 374, 355, 64, 128], ['B', 440, 355, 64, 128], ['R', 506, 355, 64, 128], ['D', 308, 485, 64, 64],
];

const BODIES = {
  blank: { head: '#a3a2a5', torso: '#a3a2a5', arms: '#a3a2a5', legs: '#a3a2a5' },
  classic: { head: '#f5cd30', torso: '#0d69ac', arms: '#f5cd30', legs: '#a4bd47' },
  light: { head: '#eac5a6', torso: '#eac5a6', arms: '#eac5a6', legs: '#eac5a6' },
  dark: { head: '#7c5c46', torso: '#7c5c46', arms: '#7c5c46', legs: '#7c5c46' },
};

// shirt / pants hold the edited 585x559 canvases that get painted; orig keeps the uploads untouched
const ADJ_DEFAULT = { tint: '#e0453a', tintAmt: 0, hue: 0, sat: 100, bri: 100, con: 100 };
const state = { shirt: null, pants: null, body: 'blank', orig: { shirt: null, pants: null },
  adj: { shirt: { ...ADJ_DEFAULT }, pants: { ...ADJ_DEFAULT } } };

// ---------- 3D scene ----------
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
const TARGET = new THREE.Vector3(0, 2.1, 0);
const BASE_DIST = 10;
camera.position.set(0, 2.6, BASE_DIST);
const controls = new OrbitControls(camera, canvas);
controls.target.copy(TARGET);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 4;
controls.maxDistance = 22;
controls.autoRotateSpeed = 2.4;

// studio-like lighting: soft sky/ground fill, a warm key light that casts the shadow, a cool rim from behind
scene.add(new THREE.HemisphereLight(0xf4f6ff, 0x30302f, 1.35));
const key = new THREE.DirectionalLight(0xfff4e6, 2.1);
key.position.set(4, 9, 7);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = -4; key.shadow.camera.right = 4; key.shadow.camera.top = 7; key.shadow.camera.bottom = -2;
key.shadow.radius = 6;
key.shadow.bias = -0.0005;
scene.add(key);
const fill = new THREE.DirectionalLight(0xdfe8ff, 0.55);
fill.position.set(-6, 3, 5);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xffffff, 0.9);
rim.position.set(-3, 5, -7);
scene.add(rim);
// floor that only shows the shadow, plus a soft dark disc under the feet
const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: 0.35 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const disc = new THREE.Mesh(new THREE.CircleGeometry(1.8, 64), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 }));
disc.rotation.x = -Math.PI / 2;
disc.position.y = 0.002;
scene.add(disc);

function faceCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w * 4; c.height = h * 4;   // 4x so nearest-neighbour stays crisp
  return c;
}
function makePart(size, pos) {
  const mats = [];
  const canvases = [];
  const dims = [[size[2], size[1]], [size[2], size[1]], [size[0], size[2]], [size[0], size[2]], [size[0], size[1]], [size[0], size[1]]];
  for (const [w, h] of dims) {
    const c = faceCanvas(Math.round(w * 64), Math.round(h * 64));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    canvases.push(c);
    mats.push(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0 }));
  }
  // R6 parts are boxes with softly rounded edges; the six face groups keep one template region each
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(size[0], size[1], size[2], 4, 0.07), mats);
  mesh.position.set(...pos);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return { mesh, mats, canvases };
}
const parts = {
  torso: makePart([2, 2, 1], [0, 3, 0]),
  rArm: makePart([1, 2, 1], [-1.5, 3, 0]),
  lArm: makePart([1, 2, 1], [1.5, 3, 0]),
  rLeg: makePart([1, 2, 1], [-0.5, 1, 0]),
  lLeg: makePart([1, 2, 1], [0.5, 1, 0]),
};


// paint one face: body colour, then each template layer's region on top
function paint(part, i, color, layers) {
  const c = part.canvases[i], g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  for (const [img, region] of layers) {
    if (!img || !region) continue;
    const [x, y, w, h] = region;
    g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
  }
  part.mats[i].map.needsUpdate = true;
}
function redraw() {
  const custom = $('#bodyColor').value;
  const b = state.body === 'custom' ? { torso: custom, arms: custom, legs: custom } : BODIES[state.body];
  const s = state.shirt, p = state.pants;
  for (let i = 0; i < 6; i++) {
    paint(parts.torso, i, b.torso, [[p, TORSO[i]], [s, TORSO[i]]]);   // shirt sits over pants
    paint(parts.rArm, i, b.arms, [[s, RIGHT[i]]]);
    paint(parts.lArm, i, b.arms, [[s, LEFT[i]]]);
    paint(parts.rLeg, i, b.legs, [[p, RIGHT[i]]]);
    paint(parts.lLeg, i, b.legs, [[p, LEFT[i]]]);
  }
  drawTemplate();
}

// ---------- flat template view ----------
const tpl = $('#tpl'), tg = tpl.getContext('2d');
function drawTemplate() {
  tg.clearRect(0, 0, W, H);
  tg.imageSmoothingEnabled = false;
  if (state.pants) tg.drawImage(state.pants, 0, 0, W, H);
  if (state.shirt) tg.drawImage(state.shirt, 0, 0, W, H);
  if (!$('#guide').checked) return;
  tg.save();
  tg.font = '600 11px "Geist Mono", monospace';
  tg.textAlign = 'center'; tg.textBaseline = 'middle';
  for (const [label, x, y, w, h] of GUIDE) {
    tg.strokeStyle = 'rgba(255,255,255,.45)'; tg.setLineDash([4, 3]); tg.lineWidth = 1;
    tg.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    tg.fillStyle = 'rgba(9,9,12,.7)';
    const tw = tg.measureText(label).width + 8;
    tg.fillRect(x + w / 2 - tw / 2, y + h / 2 - 8, tw, 16);
    tg.fillStyle = '#f5f5f7';
    tg.fillText(label, x + w / 2, y + h / 2 + 0.5);
  }
  tg.setLineDash([]);
  tg.fillStyle = 'rgba(245,245,247,.5)'; tg.font = '500 11px "Geist Mono", monospace'; tg.textAlign = 'left';
  tg.fillText('TORSO', 8, 20); tg.fillText('RIGHT ARM / LEG', 19, 278); tg.fillText('LEFT ARM / LEG', 400, 278);
  tg.restore();
}
$('#guide').onchange = drawTemplate;

// ---------- uploads ----------
const msg = $('#msg');
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file isn't an image this browser can read.")); };
    img.src = url;
  });
}
const slots = [...document.querySelectorAll('.cp-slot')];
async function setSlot(slot, file) {
  const kind = slot.dataset.kind;
  msg.textContent = '';
  if (!file) return;
  if (!/^image\//.test(file.type) && !/\.png$/i.test(file.name)) { msg.textContent = 'Use a PNG image (585 × 559).'; return; }
  if (file.size > 10 * 1024 * 1024) { msg.textContent = 'That image is over 10 MB.'; return; }
  let loaded;
  try { loaded = await loadImage(file); } catch (e) { msg.textContent = e.message; return; }
  track('clothing_preview');   // Google Analytics (/rs-kit.js)
  const { img, url } = loaded;
  // always work from an exact 585x559 copy, so the regions line up even if the file was a different size
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, W, H);
  state.orig[kind] = c;
  applyAdjust(kind);
  pickAdj(kind);
  const ok = img.naturalWidth === W && img.naturalHeight === H;
  const st = slot.querySelector('.cp-state');
  st.textContent = ok ? '585 × 559 ✓' : img.naturalWidth + ' × ' + img.naturalHeight;
  st.className = 'cp-state ' + (ok ? 'ok' : 'warn');
  if (!ok) msg.textContent = `Your ${kind} is ${img.naturalWidth} × ${img.naturalHeight}. It's stretched to 585 × 559 here, but Roblox only accepts 585 × 559.`;
  const th = slot.querySelector('img');
  if (th.dataset.url) URL.revokeObjectURL(th.dataset.url);
  th.src = url; th.dataset.url = url; th.hidden = false;
  slot.querySelector('.cp-thumb span').hidden = true;
  slot.querySelector('[data-clear]').hidden = false;
  slot.classList.add('has');
  redraw();
}
function clearSlot(slot) {
  const kind = slot.dataset.kind;
  state[kind] = null;
  state.orig[kind] = null;
  syncAdj();
  const th = slot.querySelector('img');
  if (th.dataset.url) URL.revokeObjectURL(th.dataset.url);
  th.removeAttribute('src'); delete th.dataset.url; th.hidden = true;
  slot.querySelector('.cp-thumb span').hidden = false;
  slot.querySelector('[data-clear]').hidden = true;
  const st = slot.querySelector('.cp-state');
  st.textContent = 'Empty'; st.className = 'cp-state';
  slot.classList.remove('has');
  slot.querySelector('input').value = '';
}
slots.forEach((slot) => {
  const input = slot.querySelector('input');
  const pick = () => input.click();
  slot.addEventListener('click', (e) => { if (!e.target.closest('[data-clear]') && e.target !== input) pick(); });
  slot.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  slot.querySelector('[data-pick]').addEventListener('click', (e) => { e.stopPropagation(); pick(); });
  slot.querySelector('[data-clear]').addEventListener('click', (e) => { e.stopPropagation(); clearSlot(slot); msg.textContent = ''; redraw(); });
  input.addEventListener('change', () => setSlot(slot, input.files[0]));
  slot.addEventListener('dragover', (e) => { e.preventDefault(); slot.classList.add('over'); });
  slot.addEventListener('dragleave', () => slot.classList.remove('over'));
  slot.addEventListener('drop', (e) => { e.preventDefault(); slot.classList.remove('over'); setSlot(slot, e.dataTransfer.files[0]); });
});
$('#clearAll').onclick = () => { slots.forEach(clearSlot); msg.textContent = ''; redraw(); };

// ---------- adjust: recolour, hue, saturation, brightness, contrast ----------
// works on the pixels directly (not canvas filters), so it behaves the same in every browser
function hueMatrix(deg) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
  ];
}
function applyAdjust(kind) {
  const src = state.orig[kind];
  if (!src) { state[kind] = null; return; }
  const a = state.adj[kind];
  const plain = a.tintAmt === 0 && a.hue === 0 && a.sat === 100 && a.bri === 100 && a.con === 100;
  if (plain) { state[kind] = src; return; }
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const og = out.getContext('2d');
  const data = src.getContext('2d').getImageData(0, 0, W, H);
  const d = data.data;
  const m = hueMatrix(a.hue), sat = a.sat / 100, bri = a.bri / 100, con = a.con / 100, amt = a.tintAmt / 100;
  const tr = parseInt(a.tint.slice(1, 3), 16), tg = parseInt(a.tint.slice(3, 5), 16), tb = parseInt(a.tint.slice(5, 7), 16);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i], g = d[i + 1], b = d[i + 2];
    // hue turn
    if (a.hue) { const r0 = r, g0 = g, b0 = b; r = m[0] * r0 + m[1] * g0 + m[2] * b0; g = m[3] * r0 + m[4] * g0 + m[5] * b0; b = m[6] * r0 + m[7] * g0 + m[8] * b0; }
    // saturation around the pixel's own grey
    if (sat !== 1) { const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat; }
    // brightness, then contrast around mid grey
    r = (r * bri - 128) * con + 128; g = (g * bri - 128) * con + 128; b = (b * bri - 128) * con + 128;
    // recolour: keep the light and shade, swap the colour for the picked one
    // (white becomes the picked colour, greys become darker shades of it, black stays black)
    if (amt) {
      const l = Math.max(0, Math.min(255, 0.2126 * r + 0.7152 * g + 0.0722 * b)) / 255;
      r += (tr * l - r) * amt; g += (tg * l - g) * amt; b += (tb * l - b) * amt;
    }
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r; d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g; d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  og.putImageData(data, 0, 0);
  state[kind] = out;
}
let adjKind = 'shirt';
const adjDirty = new Set();   // layers edited since the last frame
const ADJ_INPUTS = { tint: '#adjTint', tintAmt: '#adjTintAmt', hue: '#adjHue', sat: '#adjSat', bri: '#adjBri', con: '#adjCon' };
function showAdjValues() {
  const a = state.adj[adjKind];
  $('#vTintAmt').textContent = a.tintAmt + '%';
  $('#vHue').textContent = (a.hue > 0 ? '+' : '') + a.hue + '°';
  $('#vSat').textContent = a.sat + '%';
  $('#vBri').textContent = a.bri + '%';
  $('#vCon').textContent = a.con + '%';
}
function syncAdj() {
  const a = state.adj[adjKind];
  for (const [k, sel] of Object.entries(ADJ_INPUTS)) $(sel).value = a[k];
  $('#adjBody').classList.toggle('empty', !state.orig[adjKind]);
  $('#adjEmpty').textContent = 'Drop in ' + (adjKind === 'shirt' ? 'a shirt' : 'pants') + ' to change ' + (adjKind === 'shirt' ? 'its' : 'their') + ' colours here.';
  document.querySelectorAll('#adjWhich button').forEach((b) => b.classList.toggle('on', b.dataset.k === adjKind));
  showAdjValues();
}
function pickAdj(kind) { adjKind = kind; syncAdj(); }
document.querySelectorAll('#adjWhich button').forEach((b) => { b.onclick = () => pickAdj(b.dataset.k); });
for (const [k, sel] of Object.entries(ADJ_INPUTS)) {
  $(sel).addEventListener('input', (e) => {
    state.adj[adjKind][k] = k === 'tint' ? e.target.value : Number(e.target.value);
    showAdjValues();
    // at most one re-render per frame while dragging; remember which layer was edited
    const first = adjDirty.size === 0;
    adjDirty.add(adjKind);
    if (!first) return;
    requestAnimationFrame(() => { adjDirty.forEach(applyAdjust); adjDirty.clear(); redraw(); });
  });
}
$('#adjReset').onclick = () => { state.adj[adjKind] = { ...ADJ_DEFAULT }; syncAdj(); applyAdjust(adjKind); redraw(); };
$('#adjSave').onclick = () => {
  const c = state[adjKind];
  if (!c) return;
  const a = document.createElement('a');
  a.download = adjKind + '-edited.png';
  a.href = c.toDataURL('image/png');
  a.click();
};
// the edited template -> an Image asset on the Roblox account of this tool's own key. Previewing and editing need no
// sign-in; only this button does, and then the key, which is asked for right under it (#cpKey).
let keyBox = null;
$('#adjUpload').onclick = async () => {
  const c = state[adjKind], btn = $('#adjUpload'), msg = $('#adjUpMsg');
  if (!c) return;
  const say = (html, kind = '') => { msg.hidden = false; msg.className = 'rt-msg cp-adj-up' + (kind ? ' ' + kind : ''); msg.innerHTML = html; };
  btn.disabled = true;
  try {
    await loadMe();
    const b = blocker();
    if (b === 'login') { say('Uploading to Roblox needs a Google sign-in. <button type="button" class="rt-pill">Sign in</button>', 'err'); msg.querySelector('button').onclick = login; return; }
    if (b === 'roblox') {
      say('Uploading needs a Roblox key for this tool. Add it below, then it uploads.', 'err');
      const host = $('#cpKey');
      if (!keyBox) keyBox = keyForm(host, { compact: true, onSaved: () => { host.hidden = true; msg.hidden = true; $('#adjUpload').click(); } });
      host.hidden = false;
      host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      keyBox.focus();
      return;
    }
    const kind = adjKind;
    btn.textContent = 'Uploading…'; say('Uploading to Roblox…');
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const id = await uploadImage(blob, {
      name: (kind === 'shirt' ? 'Shirt' : 'Pants') + ' template', type: 'Image',
      description: 'Clothing template uploaded with robloxservice.com Clothing Previewer',
    });
    track('clothing_upload');
    say(`Uploaded: image ${id}. Use rbxassetid://${id} as the ${kind === 'shirt' ? 'ShirtTemplate' : 'PantsTemplate'} in Studio. <button type="button" class="rt-pill">Copy ID</button>`, 'ok');
    msg.querySelector('button').onclick = () => copy('rbxassetid://' + id, 'Copied rbxassetid://' + id);
  } catch (e) {
    say('', 'err'); msg.textContent = explain(e);
  } finally {
    btn.disabled = false; btn.textContent = 'Upload to Roblox as an image';
  }
};
syncAdj();

// ---------- view controls ----------
const ANGLES = { front: [0, 1], back: [0, -1], left: [1, 0], right: [-1, 0] };  // the avatar's own left/right
let tween = null;
// turn around the avatar (not over its head) to face it from one side
function lookFrom(name) {
  const [x, z] = ANGLES[name];
  const off = camera.position.clone().sub(controls.target);
  const sph = new THREE.Spherical().setFromVector3(off);
  let to = Math.atan2(x, z), d = to - sph.theta;
  d = Math.atan2(Math.sin(d), Math.cos(d));   // shortest way round
  tween = { sph, from: sph.theta, delta: d, t: 0 };
  document.querySelectorAll('#angles button').forEach((b) => b.classList.toggle('on', b.dataset.a === name));
}
document.querySelectorAll('#angles button').forEach((b) => { b.onclick = () => { setSpin(false); lookFrom(b.dataset.a); }; });
function setSpin(on) {
  controls.autoRotate = on;
  $('#spin').setAttribute('aria-pressed', String(on));
}
$('#spin').onclick = () => setSpin(!controls.autoRotate);
function zoomBy(f) {
  const dir = camera.position.clone().sub(controls.target);
  const d = THREE.MathUtils.clamp(dir.length() * f, controls.minDistance, controls.maxDistance);
  camera.position.copy(controls.target).add(dir.setLength(d));
}
$('#zoomIn').onclick = () => zoomBy(0.85);
$('#zoomOut').onclick = () => zoomBy(1 / 0.85);
$('#resetView').onclick = () => {
  setSpin(false);
  controls.target.copy(TARGET);
  camera.position.set(0, 2.6, BASE_DIST);
  document.querySelectorAll('#angles button').forEach((b) => b.classList.toggle('on', b.dataset.a === 'front'));
};
$('#bodyColor').addEventListener('input', () => {
  state.body = 'custom';
  document.querySelectorAll('#bodies button').forEach((x) => x.classList.toggle('on', x.dataset.b === 'custom'));
  redraw();
});
document.querySelectorAll('#bodies button').forEach((b) => {
  b.onclick = () => {
    state.body = b.dataset.b;
    document.querySelectorAll('#bodies button').forEach((x) => x.classList.toggle('on', x === b));
    redraw();
  };
});
$('#shot').onclick = () => {
  renderer.render(scene, camera);
  const a = document.createElement('a');
  a.download = 'clothing-preview.png';
  a.href = canvas.toDataURL('image/png');
  a.click();
};

// ---------- render loop ----------
function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  if (!r.width || !r.height) return;
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / r.height;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas.parentElement);
resize();
function frame() {
  if (tween) {
    tween.t = Math.min(1, tween.t + 0.08);
    const k = 1 - Math.pow(1 - tween.t, 3);
    tween.sph.theta = tween.from + tween.delta * k;
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(tween.sph));
    if (tween.t >= 1) tween = null;
  }
  controls.update();
  const pct = Math.round(BASE_DIST / camera.position.distanceTo(controls.target) * 100);
  $('#zoomVal').textContent = pct + '%';
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
$('#year').textContent = new Date().getFullYear();
redraw();
frame();
