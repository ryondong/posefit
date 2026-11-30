// PoseFit — align a photo to a pose. Catalogue by posewear.pages.dev, images by its authors.
const IMG_HOST = 'https://pwimg.0vo.pro/';
const WESERV = 'https://images.weserv.nl/?url=';
const BUILTIN_KEY = 'sk-nano-ad4e39e8-bb71-41ce-a1b7-c280a81767be';
const LS = 'posefit.settings.v1';
const $ = s => document.querySelector(s);

const PRESETS = {
  nanogpt: { base: 'https://nano-gpt.com/api/v1', model: 'nano-banana-2.1', proto: 'edits', lock: false },
  openai: { base: 'https://api.openai.com/v1', model: 'gpt-image-1', proto: 'edits', lock: true },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash-image', proto: 'gemini', lock: true },
  custom: { base: '', model: '', proto: 'edits', lock: false },
};

const CAT_EN = {
  '站姿':'Standing','坐姿':'Sitting','躺卧':'Lying','跪立':'Kneeling','跪立·趴姿':'Kneeling / prone',
  '蹲姿':'Squatting','前倾':'Leaning forward','后仰':'Leaning back','侧位':'Side','侧坐·鸭子坐':'Side-sit / W-sit',
  '可爱':'Cute','后入位':'From behind','坐位':'Seated','坐位贴身':'Seated close','对面坐位':'Seated facing',
  '正面位':'Frontal','背面坐位':'Seated, from behind','立位':'Upright','立位贴身':'Upright close',
  '贴身':'Close contact','贴脸':'Face to face','扭身':'Torso twist','挤胸·乳沟':'Cleavage','性感·大胆':'Sexy / bold',
  '特殊':'Special','骑乘位':'Riding',
};
const ANG_EN = { '正面':'Front', '斜侧':'¾ view', '侧面':'Side', '俯拍':'High', '仰拍':'Low' };
const catLabel = c => (typeof c === 'string' ? CAT_EN[c] || c : c?.en || '');
const angLabel = a => (typeof a === 'string' ? ANG_EN[a] || a : ANG_EN[a?.zh] || a?.en || '');

const state = { kind: 'depth', cat: '', q: '', shown: 48, sel: null, angles: [], photo: null, busy: false };
let data = null;
let settings = null;

// ---------- settings ----------
function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS) || '{}'); } catch { saved = {}; }
  settings = {
    prov: saved.prov || 'nanogpt',
    key: saved.key || BUILTIN_KEY,
    base: saved.base || PRESETS[saved.prov || 'nanogpt'].base,
    model: saved.model || PRESETS[saved.prov || 'nanogpt'].model,
    proto: saved.proto || PRESETS[saved.prov || 'nanogpt'].proto,
  };
}
function saveSettings() { localStorage.setItem(LS, JSON.stringify(settings)); }
function syncProvUI() {
  const preset = PRESETS[$('#prov').value];
  $('#base').value = preset.lock ? preset.base : settings.base || '';
  $('#model').value = preset.lock ? preset.model : settings.model || '';
  $('#base').disabled = preset.lock;
  $('#proto').value = preset.proto;
  $('#proto').disabled = preset.prov !== 'custom';
}

// ---------- catalogue ----------
const abs = path => (path.startsWith('http') ? path : IMG_HOST + path);
const thumbURL = (it, ai) => WESERV + encodeURIComponent(abs(it.angles[ai].t)) + '&w=240&output=jpg&q=72';
const fullURL = (it, ai) => WESERV + encodeURIComponent(abs(it.angles[ai].full)) + '&w=1024&fit=inside&output=jpg&q=88';

async function loadCatalogue() {
  const reply = await fetch('data/poses.json');
  data = await reply.json();
  renderCats();
  renderGrid();
}

function items() {
  const q = state.q.trim().toLowerCase();
  return (data[state.kind] || []).filter(it => {
    if (state.cat && it.cat !== state.cat) return false;
    if (!q) return true;
    return [it.no, it.zh, it.en, it.cat, catLabel(it.cat), it.line, it.lineEn].join(' ').toLowerCase().includes(q);
  });
}

function renderCats() {
  const box = $('#cats');
  const cats = [...new Set((data[state.kind] || []).map(it => it.cat).filter(Boolean))].sort((a, b) => catLabel(a).localeCompare(catLabel(b)));
  box.innerHTML = '';
  const mk = (label, value) => {
    const b = document.createElement('button');
    b.className = 'sm' + (state.cat === value ? ' on' : '');
    b.textContent = label;
    b.onclick = () => { state.cat = value; state.shown = 48; renderCats(); renderGrid(); };
    box.append(b);
  };
  mk('All', '');
  cats.forEach(c => mk(catLabel(c), c));
}

function renderGrid() {
  const list = items();
  const grid = $('#grid');
  grid.innerHTML = '';
  list.slice(0, state.shown).forEach(it => {
    const card = document.createElement('button');
    card.className = 'card' + (state.kind === 'depth' ? ' depth' : '') +
      (state.sel && state.sel.id === it.id ? ' sel' : '');
    card.onclick = () => select(it);
    const ai = state.sel && state.sel.id === it.id ? state.sel.ai : (it.angles[1] ? 1 : 0);
    const img = document.createElement('img');
    img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
    img.src = thumbURL(it, ai); img.alt = `${it.no} ${it.en}`;
    const no = document.createElement('span'); no.className = 'no'; no.textContent = it.no;
    const ang = document.createElement('span'); ang.className = 'ang'; ang.textContent = angLabel(it.angles[ai]);
    const cap = document.createElement('span'); cap.className = 'cap'; cap.textContent = it.en;
    card.append(img, no, ang, cap);
    grid.append(card);
  });
  $('#moreWrap').hidden = list.length <= state.shown;
}

function select(it) {
  const ai = state.sel && state.sel.ai < it.angles.length ? state.sel.ai : (it.angles[1] ? 1 : 0);
  state.sel = { id: it.id, ai };
  state.angles = it.angles;
  renderGrid();
  renderAngleBar(it, ai);
  updateRun();
}

function renderAngleBar(it, ai) {
  let bar = $('#angles');
  if (!bar) { bar = document.createElement('div'); bar.id = 'angles'; bar.className = 'cats'; $('#search').after(bar); }
  bar.innerHTML = '';
  it.angles.forEach((a, i) => {
    const b = document.createElement('button');
    b.className = 'sm' + (i === ai ? ' on' : '');
    b.textContent = angLabel(a);
    b.onclick = () => { state.sel.ai = i; renderGrid(); renderAngleBar(it, i); };
    bar.append(b);
  });
}

// ---------- photo ----------
function setPhoto(blob) {
  if (state.photo) URL.revokeObjectURL(state.photo.url);
  const url = URL.createObjectURL(blob);
  state.photo = { blob, url };
  const prev = $('#photoPreview');
  prev.src = url; prev.hidden = false;
  $('#dropHint').hidden = true;
  $('#drop').classList.add('has');
  updateRun();
}

async function shrink(blob, max = 1280, quality = 0.85) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

async function fromURL(link) {
  status('Fetching the image link…');
  const reply = await fetch(WESERV + encodeURIComponent(link) + '&w=1280&fit=inside&output=jpg&q=88');
  if (!reply.ok) throw new Error(`That link did not return an image (${reply.status}).`);
  const blob = await reply.blob();
  if (!blob.type.startsWith('image/')) throw new Error('That link did not return an image.');
  setPhoto(await shrink(blob));
  status('');
}

// ---------- prompt ----------
function buildPrompt(it, ai) {
  const angle = it.angles[ai];
  const depth = state.kind === 'depth';
  const two = /2人|双人/.test(it.line) || /two|duo|couple/i.test(it.lineEn || '');
  const lines = [
    `Pose transfer. Image 1 is the subject photo: keep the same person — identical face, hair, skin tone and build. Image 2 is a ${depth ? 'depth map' : 'pose sketch'} of the target pose.`,
    `Pose: ${it.en} (${it.lineEn}${angle.en ? ', ' + angle.en : ''})${two ? ' — two people: match how many and where they sit' : ''}.`,
    depth
      ? 'Use the depth map for near/far order and which limb covers which. Give the final image natural colour and lighting.'
      : 'Use the sketch for posture, weight and where the limbs land. Leave the guide lines out.',
    state.outfitSelect === 'free'
      ? 'Dress the subject in a plain, close-fitting outfit that keeps the pose readable.'
      : "Keep the outfit in image 1 exactly as it is.",
    'Match the camera angle of the reference. Full body in frame, sharp, one clean result.',
  ];
  const extra = $('#extra').value.trim();
  if (extra) lines.push(`Extra: ${extra}`);
  return lines.join('\n');
}

// ---------- providers ----------
function apiBase(base, proto) {
  const b = (base || '').trim().replace(/\/+$/, '');
  if (proto === 'gemini') return /\/v1(beta|alpha)$/.test(b) ? b : b + '/v1beta';
  return /\/v\d+$/.test(b) ? b : b + '/v1';
}

function b64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function callEdits(base, model, prompt, images) {
  const form = new FormData();
  form.set('model', model);
  form.set('prompt', prompt.slice(0, 3800));
  form.set('n', '1');
  if (/^gpt-image|dall-e/i.test(model)) form.set('size', '1024x1536');
  images.forEach((img, i) => form.append('image[]', img, `ref-${i + 1}.jpg`));
  const reply = await fetch(apiBase(base, 'edits') + '/images/edits', {
    method: 'POST', headers: { Authorization: 'Bearer ' + settings.key }, body: form,
  });
  return readImage(reply);
}

async function callJSON(base, model, prompt, images) {
  const urls = await Promise.all(images.map(async img => 'data:image/jpeg;base64,' + await b64(img)));
  const reply = await fetch(apiBase(base, 'json') + '/images/generations', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + settings.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt, n: 1, response_format: 'b64_json', image: urls }),
  });
  return readImage(reply);
}

async function callGemini(base, model, prompt, images) {
  const parts = [{ text: prompt }];
  for (const img of images) parts.push({ inline_data: { mime_type: 'image/jpeg', data: await b64(img) } });
  const reply = await fetch(apiBase(base, 'gemini') + '/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    headers: { 'x-goog-api-key': settings.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
  });
  const body = await reply.json().catch(() => null);
  if (!reply.ok) throw apiError(reply, body);
  const out = (body?.candidates || []).flatMap(c => c.content?.parts || []);
  const found = out.map(p => p.inlineData || p.inline_data).find(p => p?.data);
  if (!found) throw new Error('The model sent no image back.' + (out.find(p => p.text)?.text ? '\n' + out.find(p => p.text).text.slice(0, 200) : ''));
  return new Blob([Uint8Array.from(atob(found.data), c => c.charCodeAt(0))], { type: found.mimeType || 'image/png' });
}

async function readImage(reply) {
  const body = await reply.json().catch(() => null);
  if (!reply.ok) throw apiError(reply, body);
  const first = body?.data?.[0];
  if (first?.b64_json) return new Blob([Uint8Array.from(atob(first.b64_json), c => c.charCodeAt(0))], { type: 'image/png' });
  if (first?.url) {
    const got = await fetch(first.url);
    if (!got.ok) throw new Error('The result link could not be downloaded.');
    return got.blob();
  }
  throw new Error('The provider returned no image.');
}

const REASONS = {
  400: 'The provider rejected the request (model, size or image format).',
  401: 'Key rejected — check it in Settings.',
  403: 'No permission for this model or region.',
  404: 'Wrong base URL or model name.',
  413: 'Image too large.',
  429: 'Rate limit or out of credit.',
};
function apiError(reply, body) {
  const detail = (body?.error?.message || body?.message || reply.statusText || '').toString();
  const clean = settings.key ? detail.split(settings.key).join('***') : detail;
  return new Error((REASONS[reply.status] || `Request failed (HTTP ${reply.status}).`) + (clean ? '\n' + clean.slice(0, 300) : ''));
}

// ---------- run ----------
function status(text, kind = '') {
  const el = $('#status');
  el.hidden = !text;
  el.className = 'status ' + kind;
  el.textContent = text;
}

function updateRun() {
  $('#run').disabled = !(state.photo && state.sel) || state.busy;
}

async function run() {
  const it = (data[state.kind] || []).find(x => x.id === state.sel.id);
  if (!it || !state.photo) return;
  state.busy = true; updateRun();
  status('Aligning the photo to the pose… this takes 20–60 s');
  try {
    const pose = await fetch(fullURL(it, state.sel.ai)).then(r => {
      if (!r.ok) throw new Error('The pose reference image did not load (' + r.status + ').');
      return r.blob();
    });
    const photo = await shrink(state.photo.blob);
    const prompt = buildPrompt(it, state.sel.ai);
    const calls = { edits: callEdits, json: callJSON, gemini: callGemini };
    const result = await calls[settings.proto](settings.base, settings.model, prompt, [photo, pose]);
    showResult(result);
    status('Done.', 'ok');
  } catch (error) {
    status(error.message || String(error), 'err');
  } finally {
    state.busy = false; updateRun();
  }
}

function showResult(blob) {
  const url = URL.createObjectURL(blob);
  $('#resA').src = url;
  $('#resB').src = state.photo.url;
  $('#save').href = url;
  $('#slide').value = 50;
  $('#slide').dispatchEvent(new Event('input'));
  $('#result').hidden = false;
  $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#share').onclick = async () => {
    const file = new File([blob], 'posefit.jpg', { type: blob.type || 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'PoseFit' });
    else location.href = url;
  };
  $('#asBase').onclick = () => { setPhoto(blob); status('Result is now your source photo.', 'ok'); };
}

// ---------- wiring ----------
function wire() {
  $('#pick').onclick = () => $('#file').click();
  $('#shoot').onclick = () => $('#cam').click();
  $('#file').onchange = e => e.target.files[0] && setPhoto(e.target.files[0]);
  $('#cam').onchange = e => e.target.files[0] && setPhoto(e.target.files[0]);
  $('#grab').onclick = async () => {
    const link = $('#url').value.trim();
    if (!link) return;
    try { await fromURL(link); } catch (e) { status(e.message, 'err'); }
  };
  $('#url').onkeydown = e => { if (e.key === 'Enter') $('#grab').click(); };
  document.addEventListener('paste', e => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (item) setPhoto(item.getAsFile());
  });
  document.querySelectorAll('.tab').forEach(tab => tab.onclick = () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t === tab));
    state.kind = tab.dataset.kind; state.cat = ''; state.shown = 48;
    $('#angles')?.remove();
    renderCats(); renderGrid();
  });
  $('#search').oninput = e => { state.q = e.target.value; state.shown = 48; renderGrid(); };
  $('#more').onclick = () => { state.shown += 48; renderGrid(); };
  $('#run').onclick = run;
  $('#again').onclick = run;
  $('#slide').oninput = e => { $('#resB').style.clipPath = `inset(0 ${100 - e.target.value}% 0 0)`; };

  $('#settingsBtn').onclick = () => {
    $('#prov').value = settings.prov;
    $('#key').value = settings.key;
    syncProvUI();
    $('#testOut').hidden = true;
    $('#settings').showModal();
  };
  $('#prov').onchange = () => {
    const p = PRESETS[$('#prov').value];
    settings.prov = $('#prov').value;
    settings.base = p.base; settings.model = p.model; settings.proto = p.proto;
    syncProvUI();
  };
  $('#settings').addEventListener('close', () => {
    if ($('#settings').returnValue !== 'save') return;
    settings.key = $('#key').value.trim();
    if (settings.prov === 'custom') { settings.base = $('#base').value.trim(); settings.proto = $('#proto').value; }
    settings.model = $('#model').value.trim();
    saveSettings();
  });
  $('#test').onclick = async () => {
    const out = $('#testOut');
    out.hidden = false; out.className = 'status';
    out.textContent = 'Testing…';
    const key = $('#key').value.trim();
    const base = $('#base').value.trim() || PRESETS[$('#prov').value].base;
    const proto = $('#proto').value;
    try {
      if (!key) throw new Error('No key entered.');
      const url = apiBase(base, proto) + (proto === 'gemini' ? '/models/' + encodeURIComponent($('#model').value) : '/models');
      const reply = await fetch(url, { headers: proto === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key } });
      out.textContent = reply.ok ? 'Key works for this endpoint.' : `HTTP ${reply.status} — ${REASONS[reply.status] || 'check the base URL and model'}`;
      out.className = 'status ' + (reply.ok ? 'ok' : 'err');
    } catch (e) { out.textContent = e.message; out.className = 'status err'; }
  };

  let installEvent = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('#install').hidden = false; });
  $('#install').onclick = async () => { installEvent?.prompt(); await installEvent?.userChoice; $('#install').hidden = true; };
}

loadSettings();
wire();
state.outfitSelect = $('#outfit').value;
$('#outfit').onchange = () => { state.outfitSelect = $('#outfit').value; };
loadCatalogue().catch(e => status('Could not load the pose catalogue: ' + e.message, 'err'));
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }));
