// PoseFit — align a photo to a pose. Catalogue by posewear.pages.dev, images by its authors.
const IMG_HOST = 'https://pwimg.0vo.pro/';
const WESERV = 'https://images.weserv.nl/?url=';
const BUILTIN_KEY = 'sk-nano-ad4e39e8-bb71-41ce-a1b7-c280a81767be';
const LS = 'posefit.settings.v1';
const $ = s => document.querySelector(s);

const PRESETS = {
  free: { base: 'https://kulkas2pintu-qwen-edit-image.hf.space', model: 'pose_still', proto: 'space', lock: true,
    label: 'Qwen-Image-Edit pose (public Space)' },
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
  const prov = PRESETS[saved.prov] ? saved.prov : 'free';
  const preset = PRESETS[prov];
  const locked = preset.lock;                 // free/nanogpt/gemini/openai: name and URL are the preset's
  settings = {
    prov,
    key: (saved.key ?? BUILTIN_KEY).trim(),
    hft: (saved.hft || '').trim(),
    base: locked ? preset.base : saved.base || preset.base,
    model: locked ? preset.model : saved.model || preset.model,
    proto: locked ? preset.proto : saved.proto || preset.proto,
  };
  // heal a store written before the preset was locked, so the stale values stop coming back
  if (locked && (saved.model !== settings.model || saved.proto !== settings.proto || saved.base !== settings.base)) saveSettings();
}
function saveSettings() { localStorage.setItem(LS, JSON.stringify(settings)); }
function syncProvUI() {
  const preset = PRESETS[$('#prov').value];
  $('#base').value = preset.lock ? preset.base : settings.base || '';
  $('#model').value = preset.lock ? (preset.label || preset.model) : settings.model || '';
  $('#base').disabled = preset.lock;
  $('#proto').value = preset.proto;
  $('#proto').disabled = preset.prov !== 'custom';
}

// ---------- free GPU budget ----------
// Measured on this Space: 114 s of GPU for a 1024 px, 8 step job. Cost scales with pixels and
// steps. Hugging Face gives 2 min/day with no account and 5 min/day with a free token, so the
// budget is spent against the larger figure only once a token is present.
const QK = 'posefit.quota.v1';
const FREE_CAP = () => (settings.hft ? 300 : 120);
const today = () => new Date().toISOString().slice(0, 10);
function quota() {
  let q = {};
  try { q = JSON.parse(localStorage.getItem(QK) || '{}'); } catch { q = {}; }
  if (q.date !== today()) q = { date: today(), spent: 0 };
  return q;
}
function spent(seconds) {
  const q = quota();
  q.spent = Math.round((q.spent + seconds) * 10) / 10;
  localStorage.setItem(QK, JSON.stringify(q));
  drawQuota();
}
const costOf = plan => Math.max(114, Math.round(114 * (plan.max / 1024) * ((plan.steps || 8) / 8) * 10) / 10);
function drawQuota() {
  const q = quota();
  const left = Math.max(0, FREE_CAP() - q.spent);
  const runs = Math.floor(left / costOf(SPACE_PLANS[0]));
  $('#quota').textContent = settings.hft
    ? `Free GPU today: ${Math.round(left)} s left of ${FREE_CAP()} s — about ${runs} run(s).`
    : `Free GPU today: ${Math.round(left)} s left of ${FREE_CAP()} s — about ${runs} run(s). A free Hugging Face token raises this to 5 min.`;
  $('#quota').className = 'quota ' + (runs ? '' : 'quota out');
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

// Every image that leaves the app is a plain 8-bit JPEG on white: no alpha, no odd
// mime, no oversized pixel count. Those three are what providers answer 400 for.
async function normalise(blob, max, quality) {
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch {
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    bmp = img;
  }
  const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
  if (!w0 || !h0) throw new Error('That file could not be read as an image.');
  const scale = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new File([out], 'ref.jpg', { type: 'image/jpeg' });
}

const shrink = (blob, max = 1280, quality = 0.88) => normalise(blob, max, quality);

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
// The camera is the part models drift on: they copy the photo's own 3/4 stance and only
// borrow the limbs. So the angle is stated first, spelled out, and named against image 1.
const VIEW = {
  front: 'straight on, square to the lens: shoulders level and parallel to the frame, hips level, nose to the camera, chest flat — no torso twist at all',
  'three-quarter': 'three-quarter turn, torso roughly 45 degrees away from the lens',
  side: 'full profile, body 90 degrees to the lens, one side only',
  high: 'camera above head height looking down about 30 degrees',
  low: 'camera at knee height looking up about 30 degrees',
};
const viewOf = angle => {
  const en = (angle?.en || '').toLowerCase();
  if (/front/.test(en)) return VIEW.front;
  if (/three-quarter|diagonal/.test(en)) return VIEW['three-quarter'];
  if (/side|profile/.test(en)) return VIEW.side;
  if (/above|high/.test(en)) return VIEW.high;
  if (/below|low/.test(en)) return VIEW.low;
  return en || 'as drawn in image 2';
};

function buildPrompt(it, ai) {
  const angle = it.angles[ai];
  const depth = state.kind === 'depth';
  const two = /2人|双人/.test(it.line) || /two|duo|couple/i.test(it.lineEn || '');
  // Catalogue references are framed either head-to-toe or waist-up; say which, or the model
  // invents legs under a cropped guide.
  const waist = /upper/i.test(angle.full || '');
  const lines = [
    `Pose transfer. Image 1 supplies only the person — identical face, hair, skin tone, build. Everything spatial (pose, camera, framing) comes from image 2, a ${depth ? 'depth map' : 'pose sketch'} of the exact result wanted.`,
    `CAMERA — this is fixed by image 2: ${viewOf(angle)}. If image 1 was shot from a different angle, move the camera to this one; the finished photo must read as ${
      /front/.test(viewOf(angle)) ? 'a straight front-on shot' : 'the same view as image 2'}.`,
    `POSE: ${it.en} (${it.lineEn})${two ? ' — two people: match how many and where they sit' : ''}. Copy image 2's silhouette exactly: limb angles, weight on which foot or hand, where each joint ends, head tilt.`,
    depth
      ? 'Read the depth map as near/far order: the brightest limb is closest to the lens and overlaps what is behind it. Give the result natural colour and lighting.'
      : 'Read the sketch as posture and where the limbs land; leave the guide lines out.',
    state.outfitSelect === 'free'
      ? 'Dress the subject in a plain, close-fitting outfit that keeps the pose readable.'
      : 'Keep the outfit in image 1 exactly as it is.',
    'ZOOM: keep image 1\'s distance and edges. The head, both hands and both shoulders stay inside the frame — do not zoom in, do not crop a corner. Leave clear empty space above the head and beyond both hands.',
    waist
      ? 'Image 2 stops at the waist: stop there too, do not add legs.'
      : 'Image 2 is head to toe: the whole body fits, nothing cropped, sharp, one clean photo.',
    'Both hands do exactly what image 2 shows — same fingers, same height, same spacing.',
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

// ---------- keyless: public Hugging Face Space (Gradio queue over SSE) ----------
// The Space takes the person photo and the pose reference as two separate inputs and
// returns one image; no key, no account. Public GPUs are shared, so this path is queued
// and quota-limited — it is the default, and any key in Settings outranks it.
const sleep = ms => new Promise(r => setTimeout(r, ms));

const hfAuth = () => (settings.hft ? { Authorization: 'Bearer ' + settings.hft } : {});

// The catalogue guides are cropped tight around the model, and the edit model copies that
// tightness. Letterboxing the guide to the source's shape, with margin, pulls the camera back
// to the source's zoom.
function padGuide(blob, ref, margin = 0.18) {
  return new Promise(async resolve => {
    const refImg = new Image();
    refImg.src = URL.createObjectURL(ref);
    await refImg.decode().catch(() => {});
    const aspect = refImg.width && refImg.height ? refImg.width / refImg.height : 0.7;
    const img = new Image();
    img.onload = () => {
      const inner = 1 - margin * 2;
      let w = img.width, h = img.height;
      if (w / h > aspect) h = w / aspect; else w = h * aspect;
      const scale = Math.min(img.width / w, img.height / h) * inner;
      const cw = Math.round(w * scale) / inner, ch = Math.round(h * scale) / inner;
      const c = document.createElement('canvas');
      c.width = Math.round(cw); c.height = Math.round(ch);
      const g = c.getContext('2d');
      g.fillStyle = '#1b1b1b'; g.fillRect(0, 0, c.width, c.height);
      const dw = img.width * scale, dh = img.height * scale;
      g.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
      c.toBlob(b => resolve(b || blob), 'image/jpeg', 0.9);
    };
    img.onerror = () => resolve(blob);
    img.src = URL.createObjectURL(blob);
  });
}

async function spaceUpload(base, blob) {
  const body = new FormData();
  body.append('files', blob, 'ref.jpg');
  if (settings.hft && !/^[ -~]+$/.test(settings.hft)) {
    throw Object.assign(new Error('The Hugging Face token holds characters that are not plain text — paste it again.'), { status: 401, free: true });
  }
  const reply = await fetch(base + '/gradio_api/upload', { method: 'POST', body, headers: hfAuth() });
  if (!reply.ok) throw Object.assign(new Error('Upload to the public model failed (' + reply.status + ').'), { status: reply.status });
  const [path] = await reply.json();
  return { path, url: null, orig_name: 'ref.jpg', mime_type: 'image/jpeg', size: blob.size, meta: { _type: 'gradio.FileData' } };
}

// Streams the queue until the run settles; returns the output file path.
async function spaceWait(base, session, signal) {
  const reply = await fetch(base + '/gradio_api/queue/data?session_hash=' + session, { signal, headers: hfAuth() });
  if (!reply.ok || !reply.body) throw new Error('Lost the connection to the public model (' + reply.status + ').');
  const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const message = JSON.parse(line.slice(5));
      if (message.msg === 'estimation' && message.rank > 3) {
        status(`Queued behind ${message.rank} on the free model — a key in Settings skips this.`);
      }
      if (message.msg !== 'process_completed') continue;
      if (!message.success) {
        const said = String(message.output?.error || message.title || 'The public model refused.');
        const quota = /quota/i.test(said);
        if (quota) {
          // the Space states what is really left, so trust it over our estimate
          const left = /(\d+)\s*s left/i.exec(said);
          if (left) localStorage.setItem(QK, JSON.stringify({ date: today(), spent: Math.max(0, FREE_CAP() - +left[1]) }));
        }
        const err = new Error(quota ? 'The free public GPU is out of quota for now.' : said.slice(0, 200));
        err.status = quota ? 429 : 400;
        err.free = true;
        throw err;
      }
      const file = message.output?.data?.[0];
      if (!file) throw new Error('The public model returned no image.');
      reader.cancel().catch(() => {});
      return file.path;
    }
  }
  throw new Error('The public model closed the connection.');
}

async function callSpace(base, model, prompt, images, plan, signal) {
  const [person, pose] = images;
  const [a, b] = await Promise.all([spaceUpload(base, person), spaceUpload(base, pose)]);
  const session = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const join = await fetch(base + '/gradio_api/queue/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...hfAuth() },
    body: JSON.stringify({
      // image, pose_ref, prompt, seed, randomise, guidance, steps, identity_strength, size, fix hands, lock face
      data: [a, b, prompt.slice(0, 1200), 0, true, 1.0, plan.steps || 8, 85, plan.max, true, true],
      fn_index: 1,                        // /pose_still. The Space's fn_index 0 is the 13-input 'edit' route.
      session_hash: session,
      trigger_id: null,
      event_data: null,
    }),
    signal,
  });
  if (!join.ok) throw Object.assign(new Error('The public model would not accept the job (' + join.status + ').'), { status: join.status });
  const path = await spaceWait(base, session, signal);
  const got = await fetch(base + '/gradio_api/file=' + path, { signal, headers: hfAuth() });
  if (!got.ok) throw new Error('The public model result could not be downloaded.');
  return got.blob();
}

function keyCheck(key) {
  // A header value outside printable ASCII throws inside fetch itself and reads as a connection fault.
  if (key && !/^[ -~]+$/.test(key)) {
    throw Object.assign(new Error('The API key holds characters that are not plain text — clear the field and paste it again.'), { status: 401 });
  }
}

async function callEdits(base, model, prompt, images, plan, signal) {
  keyCheck(settings.key);
  const form = new FormData();
  form.set('model', model);
  form.set('prompt', prompt.slice(0, plan.short ? 1200 : 3800));
  form.set('n', '1');
  if (!plan.nosize && /^gpt-image|dall-e/i.test(model)) form.set('size', '1024x1536');
  images.forEach((img, i) => form.append(plan.field, img, `ref-${i + 1}.jpg`));
  const reply = await fetch(apiBase(base, 'edits') + '/images/edits', {
    method: 'POST', headers: { Authorization: 'Bearer ' + settings.key }, body: form, signal,
  });
  return readImage(reply);
}

async function callJSON(base, model, prompt, images, plan, signal) {
  const urls = await Promise.all(images.map(async img => 'data:image/jpeg;base64,' + await b64(img)));
  const reply = await fetch(apiBase(base, 'json') + '/images/generations', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + settings.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt: prompt.slice(0, plan.short ? 1200 : 3800), n: 1, response_format: 'b64_json', image: urls }), signal,
  });
  return readImage(reply);
}

async function callGemini(base, model, prompt, images, plan, signal) {
  const short = prompt.slice(0, plan.short ? 1200 : 3800);
  const parts = [{ text: short }];
  for (const img of images) parts.push({ inline_data: { mime_type: 'image/jpeg', data: await b64(img) } });
  const reply = await fetch(apiBase(base, 'gemini') + '/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    headers: { 'x-goog-api-key': settings.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }), signal,
  });
  const body = await reply.json().catch(() => null);
  if (!reply.ok) throw apiError(reply, body);
  const out = (body?.candidates || []).flatMap(c => c.content?.parts || []);
  const found = out.map(p => p.inlineData || p.inline_data).find(p => p?.data);
  if (!found) throw new Error('The model sent no image back.' + (out.find(p => p.text)?.text ? '\n' + out.find(p => p.text).text.slice(0, 200) : ''));
  return new Blob([Uint8Array.from(atob(found.data), c => c.charCodeAt(0))], { type: found.mimeType || 'image/png' });
}

function fromB64(data, type) {
  const clean = String(data).replace(/^data:[^;]+;base64,/, '');
  return new Blob([Uint8Array.from(atob(clean), c => c.charCodeAt(0))], { type: type || 'image/png' });
}

// Relays differ: b64 under data[0].b64_json, data[0].url, images[0], a bare {url}, or the
// bytes themselves. Try every shape before declaring failure.
async function readImage(reply) {
  const type = reply.headers.get('content-type') || '';
  if (!reply.ok) {
    if (type.startsWith('image/')) return reply.blob();
    const body = await reply.json().catch(() => null);
    throw apiError(reply, body);
  }
  if (type.startsWith('image/')) return reply.blob();
  const text = await reply.text();
  let body = null;
  try { body = JSON.parse(text); } catch {
    if (/^[A-Za-z0-9+/=\s]{512,}$/.test(text)) return fromB64(text);
  }
  const first = body?.data?.[0] || body?.images?.[0] || body?.image || body?.output?.[0] || body?.result;
  const b64raw = typeof first === 'string' ? first : first?.b64_json || first?.base64 || first?.data || first?.image_base64;
  if (b64raw) return fromB64(b64raw, first?.mime_type || first?.content_type);
  const link = typeof first === 'string' && /^https?:/.test(first) ? first : first?.url || body?.url || body?.data?.[0]?.url;
  if (link) {
    const got = await fetch(link);
    if (!got.ok) throw new Error('The result link could not be downloaded.');
    return got.blob();
  }
  const said = body?.error?.message || body?.message || body?.detail;
  throw new Error('The provider returned no image.' + (said ? ' ' + String(said).slice(0, 200) : ''));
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
  const detail = (body?.error?.message || body?.message || body?.detail || reply.statusText || '').toString();
  const clean = settings.key ? detail.split(settings.key).join('***') : detail;
  const error = new Error((REASONS[reply.status] || `Request failed (HTTP ${reply.status}).`) + (clean ? '\n' + clean.slice(0, 300) : ''));
  error.status = reply.status;
  return error;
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

// Attempt ladder: the same request, progressively cheaper and in more shapes. A refusal
// about size or format is answered by the next rung, not by the user.
const PLANS = [
  { max: 1280, q: 0.90, field: 'image[]', proto: null },
  { max: 960, q: 0.82, field: 'image', proto: null },
  { max: 900, q: 0.76, field: 'image', proto: null, short: true, nosize: true },
  { max: 768, q: 0.72, field: 'image', proto: 'json', short: true, nosize: true },
];
// The public Space ignores the shape questions (it has its own handler), so it gets one rung.
const SPACE_PLANS = [{ max: 768, q: 0.88, field: 'image', proto: 'space', steps: 6 }];
// Default relays may have one model out of action; a 400/404 walks this list.
const MODEL_CHAIN = ['nano-banana-2.1', 'nano-banana', 'gemini-2.5-flash-image'];
const TIMEOUT_MS = 150000;

const classOf = error => {
  const status = error && error.status;
  if (!status) return 'network';
  if (status === 401 || status === 403) return 'auth';
  if (error && error.free) return 'quota';
  if (status === 429) return 'credit';
  return 'format';       // 400, 404, 413, 415, 422, 5xx
};

const HINTS = {
  auth: 'The key or its permission is the problem — Settings → Test.',
  credit: 'Out of credit or rate limited — top up or wait a minute.',
  quota: 'The free public GPU is spent for this address (about a day). Add any key in Settings, or retry later.',
  network: 'Nothing reached the provider — check the connection, then retry.',
  format: 'Every size and shape was refused: try the Line art tab, or pick another provider in Settings.',
};

async function run(pay) {
  const it = (data[state.kind] || []).find(x => x.id === state.sel.id);
  if (!it || !state.photo) return;
  if (pay) state.payOk = true;
  const free = settings.proto === 'space' && !state.payOk;
  // Free mode never spends money on its own: if the allowance cannot cover the job, stop.
  if (free) {
    const need = costOf(SPACE_PLANS[0]);
    const left = FREE_CAP() - quota().spent;
    if (left < need) {
      state.payOk = false;
      return stopFree(left, need);
    }
  }
  state.busy = true; updateRun();
  const failures = [];
  let last = null;
  try {
    status('Fetching the pose reference…');
    const poseRaw = await fetch(fullURL(it, state.sel.ai)).then(r => {
      if (!r.ok) throw new Error('The pose reference image did not load (' + r.status + ').');
      return r.blob();
    });
    const prompt = buildPrompt(it, state.sel.ai);
    // Free runs stay free: a refusal stops and asks. Only the "Use paid key" button builds paid jobs.
    const jobs = [];
    if (free) {
      jobs.push({ model: settings.model, plan: SPACE_PLANS[0], base: settings.base, proto: 'space' });
    } else if (settings.proto === 'space') {
      for (const model of MODEL_CHAIN) {
        for (const plan of PLANS) jobs.push({ model, plan, base: PRESETS.nanogpt.base, proto: plan.proto || 'edits' });
      }
    } else {
      const models = settings.prov === 'nanogpt' && !MODEL_CHAIN.includes(settings.model)
        ? [settings.model, ...MODEL_CHAIN]
        : settings.prov === 'nanogpt'
          ? [settings.model, ...MODEL_CHAIN.filter(m => m !== settings.model)]
          : [settings.model];
      for (const model of models) for (const plan of PLANS) jobs.push({ model, plan, base: settings.base, proto: plan.proto || settings.proto });
    }

    let netDown = 0;
    let keyedFailed = '';
    for (const { model, plan, base, proto } of jobs) {
      // a rung that only repeats the configured shape is covered by the rung below
      if (plan.proto && plan.proto === settings.proto && settings.proto !== 'space') continue;
      const free = proto === 'space';
      const who = free ? 'Free public model' : `Paid key · ${model}`;
      status(`${who} — ${it.no} · ${angLabel(it.angles[state.sel.ai])} · ${plan.max}px (try ${failures.length + 1})`);
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
      try {
        const photo = await normalise(state.photo.blob, plan.max, plan.q);
        const pose0 = await normalise(poseRaw, plan.max, plan.q);
        const pose = await padGuide(pose0, photo);
        const calls = { space: callSpace, edits: callEdits, json: callJSON, gemini: callGemini };
        const result = await calls[proto](base, model, prompt, [photo, pose], plan, abort.signal);
        if (free) spent(costOf(plan));
        showResult(result);
        state.payOk = false;
        status(free
          ? 'Done — free public model, no key spent. ' + quota().spent + ' s of today used.'
          : `Done — PAID KEY used (${model}, ${plan.max}px). Nothing came off the free allowance.`, 'ok');
        return;
      } catch (error) {
        last = error;
        const kind = classOf(error);
        const reason = kind === 'network' && error.name === 'AbortError'
          ? `no answer in ${TIMEOUT_MS / 1000}s`
          : (error.message || String(error)).split('\n')[0];
        failures.push(`${model}@${plan.max}px/${proto}: ${reason}`);
        if (free) { keyedFailed = reason; if (kind !== 'network' && kind !== 'quota') spent(costOf(plan)); break; }   // one free attempt, then ask
        if (kind === 'auth' || kind === 'credit' || kind === 'quota') return finish(error);
        if (kind === 'network' && ++netDown > 1) break;        // sizes will not fix a dead connection
      } finally {
        clearTimeout(timer);
      }
    }
    if (free) return stopFree(FREE_CAP() - quota().spent, costOf(SPACE_PLANS[0]), failures.slice(-1)[0] || keyedFailed);
    finish(last);
  } catch (error) {
    failures.push((error.message || String(error)).split('\n')[0]);
    finish(error);
  } finally {
    state.busy = false; updateRun();
  }

  function finish(error) {
    const kind = classOf(error || {});
    if (settings.proto === 'space' && !BUILTIN_KEY) {
      return status(`The free public GPU is spent or down, and this build has no key to fall back on.` +
        `
${keyedFailed || 'Add a key in Settings.'}`, 'err');
    }
    const detail = (error?.message || 'No attempt succeeded.').split('\n').slice(-1)[0];
    status(
      `${failures.length} attempt(s) refused. ${HINTS[kind]}` +
      (detail && detail !== HINTS[kind] ? '\n' + detail : '') +
      '\n' + failures.slice(-3).join('\n'),
      'err'
    );
  }
}

function stopFree(left, need, why) {
  state.busy = false; state.payOk = false; updateRun(); drawQuota();
  const said = why ? `
${why}` : '';
  status(
    `Stopped — free GPU allowance is short: about ${Math.max(0, Math.round(left))} s left, this run needs ${need} s.` +
    said +
    `
Free quota returns tomorrow. Nothing has been charged. Use the button below to spend your nano-gpt key for this one image.`,
    'err');
  $('#pay').hidden = false;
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
  $('#run').onclick = () => { $('#pay').hidden = true; state.payOk = false; run(); };
  $('#pay').onclick = () => { $('#pay').hidden = true; run(true); };
  $('#again').onclick = () => { $('#pay').hidden = true; state.payOk = false; run(); };
  $('#slide').oninput = e => { $('#resB').style.clipPath = `inset(0 ${100 - e.target.value}% 0 0)`; };

  $('#settingsBtn').onclick = () => {
    $('#prov').value = settings.prov;
    $('#key').value = settings.key;
    $('#hft').value = settings.hft || '';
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
    settings.hft = $('#hft').value.trim();
    if (settings.prov === 'custom') { settings.base = $('#base').value.trim(); settings.proto = $('#proto').value; }
    if (settings.prov !== 'free') settings.model = $('#model').value.trim();
    saveSettings();
    state.payOk = false; $('#pay').hidden = true;
    drawQuota();
  });
  $('#test').onclick = async () => {
    const out = $('#testOut');
    out.hidden = false; out.className = 'status';
    out.textContent = 'Testing…';
    const key = $('#key').value.trim();
    const base = $('#base').value.trim() || PRESETS[$('#prov').value].base;
    const proto = $('#proto').value;
    try {
      if (proto === 'space') {
        const there = await fetch(base + '/gradio_api/info');
        const left = Math.max(0, Math.round(FREE_CAP() - quota().spent));
        out.textContent = there.ok
          ? `Free public model reachable. Allowance today: ${left} s left${settings.hft ? ' (token applied)' : ' (no token — 2 min/day)'}.`
          : `HTTP ${there.status} — the public model is down.`;
        out.className = 'status ' + (there.ok ? 'ok' : 'err');
        return;
      }
      if (!key) throw new Error('No key entered.');
      const url = apiBase(base, proto) + (proto === 'gemini' ? '/models/' + encodeURIComponent($('#model').value) : '/models');
      const reply = await fetch(url, { headers: proto === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key } });
      out.textContent = reply.ok ? 'Key works for this endpoint.' : `HTTP ${reply.status} — ${REASONS[reply.status] || 'check the base URL and model'}`;
      out.className = 'status ' + (reply.ok ? 'ok' : 'err');
    } catch (e) { out.textContent = e.message; out.className = 'status err'; }
  };

  let installEvent = null;
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; if (!installed) $('#install').hidden = false; });
  $('#install').onclick = async () => { installEvent?.prompt(); await installEvent?.userChoice; $('#install').hidden = true; };
}

loadSettings();
drawQuota();
wire();
state.outfitSelect = $('#outfit').value;
$('#outfit').onchange = () => { state.outfitSelect = $('#outfit').value; };
loadCatalogue().catch(e => status('Could not load the pose catalogue: ' + e.message, 'err'));
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }));

window.__pf = { padGuide };
