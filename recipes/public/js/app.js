import * as store from './store.js';
import { AISLES, parseIngredient, formatIngredient, formatQuantity, formatUnit, tidyAmount } from './ingredients.js';
import { TAG_GROUPS, ALL_TAGS, TAG_EMOJI, autoTag, spiceLabel } from './tags.js';
import { SAMPLE_RECIPE } from './sample.js';

// ================= utilities =================

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^(https?:|data:image\/)/i.test(String(u || '')) ? String(u) : '');

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function startOfWeek(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); }
const fmtDay = (d, opts) => d.toLocaleDateString(undefined, opts);

function tagClass(tag) {
  if (tag === 'spicy') return 'tag-spicy';
  if (TAG_GROUPS.Flavor.includes(tag)) return 'flavor';
  if (TAG_GROUPS.Diet.includes(tag)) return 'diet';
  return '';
}
const tagChip = (tag, extra = '') => `<span class="chip static ${tagClass(tag)}">${TAG_EMOJI[tag] || ''} ${esc(tag)}${extra}</span>`;

function spiceMeter(level) {
  return `<span class="spice-meter" title="${spiceLabel(level)}">${[1, 2, 3].map((i) => `<span class="${i <= level ? '' : 'off'}">🌶️</span>`).join('')}</span>`;
}

function timeLabel(r) {
  if (r.total_minutes) {
    const h = Math.floor(r.total_minutes / 60), m = r.total_minutes % 60;
    return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
  }
  return r.cook_time || r.prep_time || '';
}

const FOOD_EMOJI = ['🍲', '🥘', '🍝', '🥗', '🍛', '🌮', '🍜', '🥙', '🍳', '🍰'];
const recipeEmoji = (r) => {
  if (r.tags?.includes('dessert')) return '🍰';
  if (r.tags?.includes('soup')) return '🍲';
  if (r.tags?.includes('salad')) return '🥗';
  if (r.tags?.includes('breakfast')) return '🍳';
  if (r.tags?.includes('drink')) return '🥤';
  let h = 0; for (const c of r.title || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FOOD_EMOJI[h % FOOD_EMOJI.length];
};
const recipeImg = (r, cls = '') => safeUrl(r.image)
  ? `<img class="${cls}" src="${esc(safeUrl(r.image))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'placeholder ${cls}',textContent:'${recipeEmoji(r)}'}))">`
  : `<div class="placeholder ${cls}">${recipeEmoji(r)}</div>`;
const miniImg = (r) => safeUrl(r.image)
  ? `<img src="${esc(safeUrl(r.image))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'mini',textContent:'${recipeEmoji(r)}'}))">`
  : `<span class="mini">${recipeEmoji(r)}</span>`;

async function api(path, body) {
  const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let AI = { ai: false, model: '' };
api('/api/status').then((s) => { AI = s; if (location.hash.startsWith('#/recipe/')) render(); }).catch(() => {});

// ================= modal =================

function openModal(html, { wide = false, onClose } = {}) {
  const root = $('#modalRoot');
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  root.appendChild(overlay);
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  $$('[data-close]', overlay).forEach((b) => b.addEventListener('click', close));
  const first = $('input, textarea, select', overlay);
  if (first) setTimeout(() => first.focus(), 30);
  return { el: overlay, close };
}

// ================= import =================

const LOADING_LINES = ['Reading the recipe…', 'Chopping up the ingredients…', 'Lining up the steps…', 'Tasting for flavor tags…', 'Almost plated…'];

function openImport(initial = {}) {
  let mode = initial.mode || 'link';
  let images = [];
  const m = openModal(`
    <div class="modal-head">
      <div><h2>Import a recipe</h2><p class="hint">From any recipe site, Instagram, TikTok, YouTube, pasted text or a screenshot.</p></div>
      <button class="btn ghost icon" data-close aria-label="Close">✕</button>
    </div>
    <div class="seg" role="tablist">
      <button data-mode="link">🔗 Link</button>
      <button data-mode="text">📝 Paste text</button>
      <button data-mode="photo">📸 Screenshot</button>
    </div>
    <form class="form" id="importForm">
      <div data-pane="link" class="form">
        <input class="input" name="url" type="url" inputmode="url" placeholder="https://www.instagram.com/p/… or any recipe link" value="${esc(initial.url || '')}">
        <p class="hint">Recipe blogs work best. For Instagram, if the caption can't be fetched, paste it under “Paste text”.</p>
      </div>
      <div data-pane="text" class="form">
        <textarea class="textarea" name="text" placeholder="Paste a recipe, an Instagram caption, your grandma's notes…"></textarea>
      </div>
      <div data-pane="photo" class="form">
        <label class="dropzone" id="drop">
          <input type="file" accept="image/*" multiple hidden id="fileInput">
          <div style="font-size:2rem">📸</div>
          <b>Drop screenshots here or tap to choose</b>
          <p class="hint">Screenshots of a post, a cookbook page, a recipe card… up to 6 images.</p>
        </label>
        <div class="thumbs" id="thumbs"></div>
      </div>
      <div id="importError" class="error" hidden></div>
      <div id="importLoading" class="loading" hidden><div class="spinner"></div><b id="loadingLine">${LOADING_LINES[0]}</b><span class="hint">${AI.ai ? 'Claude is reading it — this can take 10–40 seconds.' : ''}</span></div>
      <div class="row" id="importActions">
        <button type="button" class="btn ghost small" id="manualBtn">Write one from scratch</button>
        <span class="spacer"></span>
        <button class="btn primary" type="submit">Import recipe</button>
      </div>
    </form>`);
  const el = m.el;

  const setMode = (next) => {
    mode = next;
    $$('.seg button', el).forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    $$('[data-pane]', el).forEach((p) => { p.hidden = p.dataset.pane !== mode; });
    $(`[data-pane="${mode}"] input:not([type=file]), [data-pane="${mode}"] textarea`, el)?.focus();
  };
  $$('.seg button', el).forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  setMode(mode);

  const addFiles = async (files) => {
    for (const f of [...files].filter((f) => f.type.startsWith('image/')).slice(0, 6 - images.length)) {
      images.push(await shrinkImage(f));
    }
    $('#thumbs', el).innerHTML = images.map((src) => `<img src="${src}" alt="">`).join('');
  };
  $('#fileInput', el).addEventListener('change', (e) => addFiles(e.target.files));
  const drop = $('#drop', el);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
  el.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { setMode('photo'); addFiles(files); }
  });

  $('#manualBtn', el).addEventListener('click', () => {
    const id = store.addRecipe({ title: 'New recipe', description: '', servings: 4, ingredients: [], steps: [], tags: [], spice_level: 0, notes: '', image: '', source_url: '', prep_time: '', cook_time: '', total_minutes: null, cuisine: '' });
    m.close();
    location.hash = `#/recipe/${id}/edit`;
  });

  $('#importForm', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {};
    if (mode === 'link') body.url = String(fd.get('url') || '').trim();
    if (mode === 'text') body.text = String(fd.get('text') || '').trim();
    if (mode === 'photo') body.images = images;
    const err = $('#importError', el);
    err.hidden = true;
    if (!body.url && !body.text && !body.images?.length) { err.textContent = 'Add a link, some text or a screenshot first.'; err.hidden = false; return; }

    $('#importLoading', el).hidden = false;
    $('#importActions', el).hidden = true;
    $$('[data-pane]', el).forEach((p) => { p.hidden = true; });
    let i = 0;
    const spin = setInterval(() => { $('#loadingLine', el).textContent = LOADING_LINES[++i % LOADING_LINES.length]; }, 2600);
    try {
      const { recipe, warnings } = await api('/api/import', body);
      const id = store.addRecipe(recipe);
      m.close();
      location.hash = `#/recipe/${id}`;
      toast(warnings?.length ? warnings[0] : `Imported “${recipe.title}”`, warnings?.length ? 5000 : 2600);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      $('#importLoading', el).hidden = true;
      $('#importActions', el).hidden = false;
      setMode(mode);
    } finally {
      clearInterval(spin);
    }
  });
}

function shrinkImage(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

$('#importBtn').addEventListener('click', () => openImport());

// ================= library =================

const libState = { q: '', tags: new Set() };

function renderLibrary() {
  const all = store.listRecipes();
  if (!all.length) {
    app.innerHTML = `
      <div class="empty">
        <div class="big">🍳</div>
        <h2>Your recipe box is empty</h2>
        <p>Paste a link from a recipe site or an Instagram post. Simmer turns it into a clean recipe with step-by-step instructions, flavor tags and a grocery list.</p>
        <form class="hero-import" id="heroImport">
          <input class="input" name="url" type="url" placeholder="Paste a recipe or Instagram link…" required>
          <button class="btn primary">Import</button>
        </form>
        <div class="row"><button class="btn small" id="pasteText">📝 Paste text</button><button class="btn small" id="shot">📸 Screenshot</button><button class="btn small ghost" id="sample">Try a sample recipe</button></div>
        ${AI.ai ? '' : '<p class="hint">Tip: AI features are off. Add an Anthropic API key on the server for Instagram captions, screenshots, the recipe assistant and smarter tags.</p>'}
      </div>`;
    $('#heroImport').addEventListener('submit', (e) => { e.preventDefault(); openImport({ url: new FormData(e.target).get('url') }); $('#importForm')?.requestSubmit(); });
    $('#pasteText').addEventListener('click', () => openImport({ mode: 'text' }));
    $('#shot').addEventListener('click', () => openImport({ mode: 'photo' }));
    $('#sample').addEventListener('click', () => { const id = store.addRecipe(structuredClone(SAMPLE_RECIPE)); location.hash = `#/recipe/${id}`; });
    return;
  }

  const counts = {};
  for (const r of all) for (const t of r.tags || []) counts[t] = (counts[t] || 0) + 1;
  const tagOrder = ALL_TAGS.filter((t) => counts[t]);

  const q = libState.q.toLowerCase();
  const filtered = all.filter((r) => {
    if ([...libState.tags].some((t) => !(r.tags || []).includes(t))) return false;
    if (!q) return true;
    return `${r.title} ${r.description} ${r.cuisine} ${(r.tags || []).join(' ')} ${(r.ingredients || []).map((i) => i.name).join(' ')}`.toLowerCase().includes(q);
  });

  app.innerHTML = `
    <div class="page-head">
      <div><h1>Recipes</h1><p>${all.length} recipe${all.length === 1 ? '' : 's'} in your box</p></div>
      <div class="row">
        <button class="btn small ghost" id="backupBtn">⋯ Backup</button>
      </div>
    </div>
    <div class="toolbar">
      <label class="search"><input class="input" id="q" type="search" placeholder="Search recipes or ingredients…" value="${esc(libState.q)}"></label>
    </div>
    <div class="chips scroll" id="tagFilter">
      ${tagOrder.map((t) => `<button class="chip ${libState.tags.has(t) ? 'on' : ''}" data-tag="${esc(t)}">${TAG_EMOJI[t] || ''} ${esc(t)} <span class="count">${counts[t]}</span></button>`).join('')}
    </div>
    ${filtered.length ? `<div class="grid">${filtered.map(cardHtml).join('')}</div>` : '<div class="empty"><div class="big">🔎</div><p>No recipes match. Try another search or tag.</p></div>'}`;

  const qInput = $('#q');
  qInput.addEventListener('input', () => {
    libState.q = qInput.value;
    const pos = qInput.selectionStart;
    renderLibrary();
    const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos);
  });
  $$('#tagFilter .chip').forEach((c) => c.addEventListener('click', () => {
    const t = c.dataset.tag;
    libState.tags.has(t) ? libState.tags.delete(t) : libState.tags.add(t);
    renderLibrary();
  }));
  $('#backupBtn').addEventListener('click', openBackup);
}

function cardHtml(r) {
  const flavor = (r.tags || []).filter((t) => t !== 'spicy').slice(0, 3);
  return `<a class="card" href="#/recipe/${r.id}">
    <div class="card-img">${recipeImg(r)}${r.spice_level ? `<span class="card-spice">${'🌶️'.repeat(r.spice_level)}</span>` : ''}</div>
    <div class="card-body">
      <h3>${esc(r.title)}</h3>
      <div class="card-meta">${timeLabel(r) ? `<span>⏱ ${esc(timeLabel(r))}</span>` : ''}<span>🍽 ${r.servings || '—'}</span>${r.cuisine ? `<span>${esc(r.cuisine)}</span>` : ''}</div>
      <div class="chips">${flavor.map((t) => tagChip(t)).join('')}</div>
    </div>
  </a>`;
}

function openBackup() {
  const m = openModal(`
    <div class="modal-head"><div><h2>Backup</h2><p class="hint">Everything is saved in this browser. Export a backup to move it to another device.</p></div><button class="btn ghost icon" data-close>✕</button></div>
    <div class="row">
      <button class="btn" id="exp">⬇️ Export backup</button>
      <label class="btn">⬆️ Restore backup<input type="file" accept="application/json" hidden id="imp"></label>
    </div>`);
  $('#exp', m.el).addEventListener('click', () => {
    const blob = new Blob([store.exportData()], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `simmer-backup-${isoDate(new Date())}.json` });
    a.click();
  });
  $('#imp', m.el).addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!confirm('Replace everything in this browser with the backup?')) return;
    try { store.importData(await f.text()); m.close(); toast('Backup restored'); render(); } catch (ex) { toast(ex.message); }
  });
}

// ================= recipe =================

const servingsState = {}; // recipeId -> servings being viewed
const checkedIngs = {}; // recipeId -> Set(index)
const doneSteps = {}; // recipeId -> Set(index)

function renderRecipe(id) {
  const r = store.getRecipe(id);
  if (!r) { app.innerHTML = '<div class="empty"><div class="big">🤷</div><h2>Recipe not found</h2><a class="btn" href="#/">Back to recipes</a></div>'; return; }
  const servings = servingsState[id] || r.servings || 4;
  const scale = r.servings ? servings / r.servings : 1;
  const ci = (checkedIngs[id] ||= new Set());
  const ds = (doneSteps[id] ||= new Set());

  let lastGroup = null;
  const ingHtml = (r.ingredients || []).map((ing, i) => {
    const f = formatIngredient(ing, scale);
    const head = ing.group && ing.group !== lastGroup ? `</ul><div class="ing-group">${esc(ing.group)}</div><ul class="ing-list">` : '';
    lastGroup = ing.group;
    return `${head}<li class="ing ${ci.has(i) ? 'done' : ''}" data-i="${i}"><input type="checkbox" ${ci.has(i) ? 'checked' : ''} aria-label="Got it"><span class="amt">${esc(f.amount)}</span><span><span class="name">${esc(f.name)}</span>${f.note ? ` <span class="note">${esc(f.note)}</span>` : ''}</span></li>`;
  }).join('');

  let lastSection = null;
  const stepHtml = (r.steps || []).map((s, i) => {
    const head = s.section && s.section !== lastSection ? `<li class="step-section">${esc(s.section)}</li>` : '';
    lastSection = s.section;
    return `${head}<li class="step ${ds.has(i) ? 'done' : ''}" data-i="${i}"><div><p class="step-text">${esc(s.text)}</p>${s.timer_minutes ? `<button class="timer-btn" data-timer="${s.timer_minutes}" data-label="Step ${i + 1}">⏱ ${s.timer_minutes} min timer</button>` : ''}</div></li>`;
  }).join('');
  const tags = r.tags || [];

  app.innerHTML = `
    <a class="back" href="#/">← All recipes</a>
    ${r.original ? `<div class="ai-banner">✨ Modified with the AI assistant. <span class="spacer"></span><button class="btn small" id="revert">Revert to original</button></div>` : ''}
    <section class="recipe-hero">
      <div class="img">${recipeImg(r)}</div>
      <div>
        <h1>${esc(r.title)}</h1>
        ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
        <div class="chips">${tags.map((t) => tagChip(t)).join('')}</div>
        <div class="stats">
          ${r.prep_time ? `<div class="stat"><b>${esc(r.prep_time)}</b><span>Prep</span></div>` : ''}
          ${r.cook_time ? `<div class="stat"><b>${esc(r.cook_time)}</b><span>Cook</span></div>` : ''}
          ${r.total_minutes ? `<div class="stat"><b>${esc(timeLabel(r))}</b><span>Total</span></div>` : ''}
          <div class="stat"><b>${spiceMeter(r.spice_level || 0)}</b><span>${spiceLabel(r.spice_level)}</span></div>
          ${r.cuisine ? `<div class="stat"><b>${esc(r.cuisine)}</b><span>Cuisine</span></div>` : ''}
        </div>
        ${safeUrl(r.source_url) ? `<a class="small muted" href="${esc(safeUrl(r.source_url))}" target="_blank" rel="noopener">View original ↗</a>` : ''}
        <div class="actions">
          <button class="btn dark wide" id="cook" ${r.steps?.length ? '' : 'disabled'}>👩‍🍳 Start cooking</button>
          <button class="btn ai wide" id="ask">✨ Ask AI / modify</button>
          <button class="btn" id="plan">🗓️ Add to plan</button>
          <button class="btn" id="groc">🛒 Add to groceries</button>
          <a class="btn ghost" href="#/recipe/${id}/edit">✏️ Edit</a>
          <button class="btn ghost danger" id="del" aria-label="Delete recipe">🗑<span class="mobile-only"> Delete</span></button>
        </div>
      </div>
    </section>
    <section class="recipe-body">
      <div class="panel ingredients-panel">
        <div class="panel-head">
          <h2>Ingredients</h2>
          <div class="stepper" aria-label="Servings">
            <button id="sMinus" aria-label="Fewer servings">−</button>
            <span>${servings} serving${servings === 1 ? '' : 's'}</span>
            <button id="sPlus" aria-label="More servings">+</button>
          </div>
        </div>
        ${r.ingredients?.length ? `<ul class="ing-list">${ingHtml}</ul>` : '<p class="muted">No ingredients yet. <a href="#/recipe/' + id + '/edit">Add some</a>.</p>'}
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Steps</h2><span class="muted small">Tap a step to mark it done</span></div>
        ${r.steps?.length ? `<ol class="steps">${stepHtml}</ol>` : '<p class="muted">No steps yet.</p>'}
        ${r.notes ? `<div class="notes"><b>Notes</b>\n${esc(r.notes)}</div>` : ''}
      </div>
    </section>`;

  const setServings = (n) => { servingsState[id] = Math.max(1, n); renderRecipe(id); };
  $('#sMinus').addEventListener('click', () => setServings(servings - 1));
  $('#sPlus').addEventListener('click', () => setServings(servings + 1));
  $$('.ing').forEach((li) => li.addEventListener('click', (e) => {
    const i = +li.dataset.i;
    ci.has(i) ? ci.delete(i) : ci.add(i);
    li.classList.toggle('done', ci.has(i));
    $('input', li).checked = ci.has(i);
    if (e.target.tagName === 'INPUT') e.stopPropagation();
  }));
  $$('.step').forEach((li) => li.addEventListener('click', (e) => {
    if (e.target.closest('.timer-btn')) return;
    const i = +li.dataset.i;
    ds.has(i) ? ds.delete(i) : ds.add(i);
    li.classList.toggle('done', ds.has(i));
  }));
  $$('.timer-btn').forEach((b) => b.addEventListener('click', () => startTimer(+b.dataset.timer, `${r.title} · ${b.dataset.label}`)));
  $('#cook').addEventListener('click', () => openCookMode(r, scale));
  $('#ask').addEventListener('click', () => openChat(id));
  $('#plan').addEventListener('click', () => openAddToPlan(r, servings));
  $('#groc').addEventListener('click', () => {
    const n = store.addIngredientsToGrocery(r, scale);
    toast(`Added ${n} ingredient${n === 1 ? '' : 's'} to your grocery list`);
  });
  $('#del').addEventListener('click', () => {
    if (!confirm(`Delete “${r.title}”? This also removes it from your meal plan.`)) return;
    store.deleteRecipe(id);
    location.hash = '#/';
    toast('Recipe deleted');
  });
  $('#revert')?.addEventListener('click', () => {
    if (!confirm('Go back to the original recipe? The AI changes will be lost.')) return;
    store.revertRecipe(id);
    delete servingsState[id];
    renderRecipe(id);
    toast('Reverted to the original');
  });
}

// ================= AI chat =================

const QUICK_ASKS = [
  '🌶️ Make it spicier', '🌱 Make it vegan', '🥛 Make it dairy-free', '🌾 Make it gluten-free',
  '💪 Higher protein', '⚡ Make it faster', '🍬 Less sugar', '🔁 What can I substitute?', '🍷 What goes well with this?', '🧊 How do I store leftovers?',
];

function openChat(id) {
  const r0 = store.getRecipe(id);
  if (!r0) return;
  document.body.style.overflow = 'hidden';
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="drawer-overlay"></div>
    <aside class="drawer" role="dialog" aria-label="Recipe assistant">
      <div class="drawer-head"><div style="flex:1"><h2>✨ Recipe assistant</h2><div class="small muted">${esc(r0.title)}</div></div>
        <button class="btn ghost small" id="clearChat" title="Clear conversation">Clear</button>
        <button class="btn ghost icon" id="closeChat" aria-label="Close">✕</button></div>
      <div class="drawer-body" id="chatBody"></div>
      <div class="drawer-foot">
        <div class="chips scroll" style="margin:0" id="quick">${QUICK_ASKS.map((q) => `<button class="chip">${esc(q)}</button>`).join('')}</div>
        <form class="chat-input" id="chatForm">
          <textarea class="textarea" id="chatText" rows="1" placeholder="Ask anything or say how to change it…" ${AI.ai ? '' : 'disabled'}></textarea>
          <button class="btn primary" ${AI.ai ? '' : 'disabled'}>Send</button>
        </form>
      </div>
    </aside>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); render(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  $('.drawer-overlay', wrap).addEventListener('click', close);
  $('#closeChat', wrap).addEventListener('click', close);
  $('#clearChat', wrap).addEventListener('click', () => { store.setChat(id, []); draw(); });

  const body = $('#chatBody', wrap);
  const text = $('#chatText', wrap);
  let busy = false;

  function draw() {
    const msgs = store.getChat(id);
    if (!AI.ai) {
      body.innerHTML = `<div class="msg assistant">The AI assistant is off because the server has no Anthropic API key. See the README to turn it on — then you can ask questions about this recipe and change it to your taste.</div>`;
      return;
    }
    body.innerHTML = (msgs.length ? '' : `<div class="msg assistant">Hi! Ask me anything about <b>${esc(r0.title)}</b> — substitutions, techniques, timing — or tell me how to change it (“make it spicier”, “for 2 people”, “no oven”). I'll rewrite the recipe and you can apply it with one tap.</div>`)
      + msgs.map((m, i) => {
        let h = `<div class="msg ${m.role}">${esc(m.content)}</div>`;
        if (m.proposal) {
          const cur = store.getRecipe(id);
          h += `<div class="change-card"><b>✏️ ${esc(m.summary || 'Updated recipe')}</b>${diffHtml(m.base || cur, m.proposal)}
            ${m.status === 'pending' ? `<div class="row"><button class="btn small primary" data-apply="${i}">Apply changes</button><button class="btn small" data-dismiss="${i}">Not now</button></div>` : `<span class="small muted">${m.status === 'applied' ? '✓ Applied' : 'Dismissed'}</span>`}</div>`;
        }
        return h;
      }).join('')
      + (busy ? '<div class="msg assistant"><span class="typing"><i></i><i></i><i></i></span></div>' : '');
    body.scrollTop = body.scrollHeight;
    $$('[data-apply]', body).forEach((b) => b.addEventListener('click', () => {
      const msgs2 = store.getChat(id);
      const m = msgs2[+b.dataset.apply];
      store.updateRecipe(id, { ...m.proposal, image: store.getRecipe(id).image }, { keepOriginal: true });
      m.status = 'applied';
      msgs2.forEach((x) => { if (x !== m && x.status === 'pending') x.status = 'dismissed'; });
      store.setChat(id, msgs2);
      delete servingsState[id];
      draw();
      toast('Recipe updated ✨');
    }));
    $$('[data-dismiss]', body).forEach((b) => b.addEventListener('click', () => {
      const msgs2 = store.getChat(id);
      msgs2[+b.dataset.dismiss].status = 'dismissed';
      store.setChat(id, msgs2);
      draw();
    }));
  }

  async function send(q) {
    q = q.trim();
    if (!q || busy || !AI.ai) return;
    const msgs = [...store.getChat(id), { role: 'user', content: q }];
    store.setChat(id, msgs);
    busy = true; draw();
    const recipe = store.getRecipe(id);
    try {
      const res = await api('/api/chat', { recipe, messages: msgs.map(({ role, content }) => ({ role, content })) });
      const reply = { role: 'assistant', content: res.reply };
      if (res.updated_recipe) Object.assign(reply, { proposal: res.updated_recipe, summary: res.change_summary, status: 'pending', base: stripMeta(recipe) });
      store.setChat(id, [...store.getChat(id), reply]);
    } catch (ex) {
      store.setChat(id, [...store.getChat(id), { role: 'assistant', content: `⚠️ ${ex.message}` }]);
    } finally {
      busy = false; draw();
    }
  }

  $$('#quick .chip', wrap).forEach((c) => c.addEventListener('click', () => send(c.textContent.replace(/^\S+\s/, ''))));
  $('#chatForm', wrap).addEventListener('submit', (e) => { e.preventDefault(); const v = text.value; text.value = ''; send(v); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm', wrap).requestSubmit(); } });
  text.addEventListener('input', () => { text.style.height = 'auto'; text.style.height = Math.min(140, text.scrollHeight) + 'px'; });
  draw();
  text.focus();
}

function stripMeta(r) {
  const { original, id, created_at, updated_at, ...rest } = r;
  return rest;
}

function diffHtml(a, b) {
  const line = (i) => { const f = formatIngredient(i); return `${f.amount} ${f.name}${f.note ? `, ${f.note}` : ''}`.trim(); };
  const A = (a.ingredients || []).map(line), B = (b.ingredients || []).map(line);
  const removed = A.filter((x) => !B.includes(x)), added = B.filter((x) => !A.includes(x));
  const out = [...removed.map((x) => `<span class="del">− ${esc(x)}</span>`), ...added.map((x) => `<span class="add">+ ${esc(x)}</span>`)];
  const sa = (a.steps || []).map((s) => s.text), sb = (b.steps || []).map((s) => s.text);
  const changedSteps = sb.filter((x) => !sa.includes(x)).length;
  if (changedSteps) out.push(`<span class="muted">${changedSteps} step${changedSteps === 1 ? '' : 's'} rewritten</span>`);
  const newTags = (b.tags || []).filter((t) => !(a.tags || []).includes(t));
  if (newTags.length) out.push(`<span class="add">+ tags: ${newTags.map(esc).join(', ')}</span>`);
  if ((a.spice_level || 0) !== (b.spice_level || 0)) out.push(`<span class="muted">Spice: ${spiceLabel(a.spice_level)} → ${spiceLabel(b.spice_level)}</span>`);
  if ((a.servings || 0) !== (b.servings || 0)) out.push(`<span class="muted">Servings: ${a.servings} → ${b.servings}</span>`);
  return out.length ? `<div class="diff">${out.join('')}</div>` : '';
}

// ================= cook mode =================

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not allowed */ }
}

function openCookMode(r, scale) {
  let i = 0;
  const steps = r.steps || [];
  const el = document.createElement('div');
  el.className = 'cook';
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  keepAwake(true);

  const ingFor = (text) => {
    const t = text.toLowerCase();
    return (r.ingredients || []).filter((ing) => {
      const n = ing.name.toLowerCase();
      const words = n.split(/\s+/).filter((w) => w.length > 3);
      return t.includes(n) || words.some((w) => t.includes(w.replace(/(es|s)$/, '')));
    });
  };

  const draw = () => {
    const s = steps[i];
    const ings = ingFor(s.text);
    el.innerHTML = `
      <div class="cook-top">
        <button class="btn small" id="cx">✕ Exit</button>
        <div class="cook-progress"><i style="width:${((i + 1) / steps.length) * 100}%"></i></div>
        <span class="small" style="color:#b5aa98">${esc(r.title)}</span>
      </div>
      <div class="cook-main">
        <div class="cook-count">Step ${i + 1} of ${steps.length}${s.section ? ` · ${esc(s.section)}` : ''}</div>
        <div class="cook-text">${esc(s.text)}</div>
        ${ings.length ? `<div class="cook-ings">${ings.map((g) => { const f = formatIngredient(g, scale); return `<span>${esc(f.amount)} ${esc(f.name)}</span>`; }).join('')}</div>` : ''}
        ${s.timer_minutes ? `<div><button class="btn primary" id="ct">⏱ Start ${s.timer_minutes} min timer</button></div>` : ''}
      </div>
      <div class="cook-nav">
        <button class="btn" id="cp" ${i === 0 ? 'disabled' : ''}>← Back</button>
        <button class="btn primary" id="cn">${i === steps.length - 1 ? 'Done 🎉' : 'Next →'}</button>
      </div>`;
    $('#cx', el).onclick = close;
    $('#cp', el).onclick = () => { if (i > 0) { i--; draw(); } };
    $('#cn', el).onclick = () => { if (i < steps.length - 1) { i++; draw(); } else { close(); toast('Enjoy your meal! 🍽️'); } };
    const ct = $('#ct', el);
    if (ct) ct.onclick = () => startTimer(s.timer_minutes, `${r.title} · Step ${i + 1}`);
  };
  const onKey = (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); $('#cn', el)?.click(); }
    if (e.key === 'ArrowLeft') $('#cp', el)?.click();
    if (e.key === 'Escape') close();
  };
  function close() { el.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); keepAwake(false); }
  document.addEventListener('keydown', onKey);
  // swipe left / right on phones
  let sx = null, sy = null;
  el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0 && i < steps.length - 1) { i++; draw(); }
    else if (dx > 0 && i > 0) { i--; draw(); }
  }, { passive: true });
  draw();
}

// ================= timers =================

const timers = [];
let timerTick = null;
let dock = null;

function startTimer(minutes, label) {
  timers.push({ id: Math.random(), label, endsAt: Date.now() + minutes * 60000, ringing: false });
  toast(`Timer started: ${minutes} min`);
  if (!timerTick) timerTick = setInterval(drawTimers, 500);
  drawTimers();
}

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.25, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3);
    });
    navigator.vibrate?.([300, 100, 300]);
  } catch { /* no audio */ }
}

function drawTimers() {
  if (!dock) { dock = document.createElement('div'); dock.className = 'timers'; document.body.appendChild(dock); }
  if (!timers.length) { dock.innerHTML = ''; clearInterval(timerTick); timerTick = null; return; }
  const now = Date.now();
  for (const t of timers) {
    if (!t.ringing && t.endsAt <= now) { t.ringing = true; beep(); toast(`⏰ ${t.label} — time's up!`, 6000); }
  }
  dock.innerHTML = timers.map((t) => {
    const left = Math.max(0, Math.round((t.endsAt - now) / 1000));
    return `<div class="timer ${t.ringing ? 'ringing' : ''}"><span>⏱ ${Math.floor(left / 60)}:${pad(left % 60)}</span><span class="small" style="opacity:.7;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.label)}</span><button data-id="${t.id}" aria-label="Stop timer">✕</button></div>`;
  }).join('');
  $$('button', dock).forEach((b) => b.addEventListener('click', () => {
    const idx = timers.findIndex((t) => String(t.id) === b.dataset.id);
    if (idx >= 0) timers.splice(idx, 1);
    drawTimers();
  }));
}

// ================= edit =================

function ingredientLine(ing) {
  const q = formatQuantity(ing.quantity, ing.unit);
  return [q, formatUnit(ing.unit, ing.quantity), ing.name].filter(Boolean).join(' ') + (ing.note ? `, ${ing.note}` : '');
}

function renderEdit(id) {
  const r = store.getRecipe(id);
  if (!r) { location.hash = '#/'; return; }
  let lastGroup = '';
  const ingText = (r.ingredients || []).map((ing) => {
    let s = '';
    if (ing.group && ing.group !== lastGroup) s += `${ing.group}:\n`;
    lastGroup = ing.group;
    return s + ingredientLine(ing);
  }).join('\n');
  let lastSec = '';
  const stepText = (r.steps || []).map((st) => {
    let s = '';
    if (st.section && st.section !== lastSec) s += `${st.section}:\n`;
    lastSec = st.section;
    return s + st.text;
  }).join('\n');
  const tags = new Set(r.tags || []);

  app.innerHTML = `
    <a class="back" href="#/recipe/${id}">← Back to recipe</a>
    <div class="page-head"><h1>Edit recipe</h1></div>
    <form class="form panel" id="editForm">
      <label class="field">Title<input class="input" name="title" value="${esc(r.title)}" required></label>
      <label class="field">Description<textarea class="textarea" name="description" style="min-height:70px">${esc(r.description)}</textarea></label>
      <div class="form-grid">
        <label class="field">Servings<input class="input" name="servings" type="number" min="1" value="${esc(r.servings || 4)}"></label>
        <label class="field">Prep time<input class="input" name="prep_time" value="${esc(r.prep_time)}" placeholder="15 min"></label>
        <label class="field">Cook time<input class="input" name="cook_time" value="${esc(r.cook_time)}" placeholder="30 min"></label>
        <label class="field">Total minutes<input class="input" name="total_minutes" type="number" min="0" value="${esc(r.total_minutes ?? '')}"></label>
        <label class="field">Cuisine<input class="input" name="cuisine" value="${esc(r.cuisine)}"></label>
        <label class="field">Spice level<select class="select" name="spice_level">${[0, 1, 2, 3].map((n) => `<option value="${n}" ${n === (r.spice_level || 0) ? 'selected' : ''}>${'🌶️'.repeat(n) || '—'} ${spiceLabel(n)}</option>`).join('')}</select></label>
      </div>
      <label class="field">Image URL<input class="input" name="image" value="${esc(r.image)}" placeholder="https://…"></label>
      <label class="field">Ingredients <span class="hint">One per line, like “2 cups flour, sifted”. A line ending in “:” starts a group.</span>
        <textarea class="textarea" name="ingredients" style="min-height:220px">${esc(ingText)}</textarea></label>
      <label class="field">Steps <span class="hint">One step per line. A short line ending in “:” starts a section.</span>
        <textarea class="textarea" name="steps" style="min-height:220px">${esc(stepText)}</textarea></label>
      <label class="field">Notes<textarea class="textarea" name="notes" style="min-height:80px">${esc(r.notes)}</textarea></label>
      <div class="field">Tags <span class="hint">Tap to toggle. <button type="button" class="btn small ghost" id="autoTags">✨ Re-detect tags</button></span>
        ${Object.entries(TAG_GROUPS).map(([g, list]) => `<div class="row" style="margin-top:6px"><span class="small muted" style="width:56px">${g}</span>${list.map((t) => `<button type="button" class="chip ${tags.has(t) ? 'on' : ''}" data-tag="${t}">${TAG_EMOJI[t] || ''} ${t}</button>`).join('')}</div>`).join('')}
      </div>
      <div class="row save-bar"><span class="spacer"></span><a class="btn ghost" href="#/recipe/${id}">Cancel</a><button class="btn primary">Save recipe</button></div>
    </form>`;

  const form = $('#editForm');
  $$('[data-tag]', form).forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.tag;
    tags.has(t) ? tags.delete(t) : tags.add(t);
    b.classList.toggle('on', tags.has(t));
  }));

  const readForm = () => {
    const fd = new FormData(form);
    const old = new Map((r.ingredients || []).map((i) => [ingredientLine(i), i]));
    let group = '';
    const ingredients = [];
    for (const raw of String(fd.get('ingredients')).split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      if (/:$/.test(line) && !/\d/.test(line) && line.length < 50) { group = line.slice(0, -1); continue; }
      const prev = old.get(line);
      ingredients.push(prev ? { ...prev, group } : { ...parseIngredient(line), group });
    }
    let section = '';
    const oldSteps = new Map((r.steps || []).map((s) => [s.text, s]));
    const steps = [];
    for (const raw of String(fd.get('steps')).split('\n')) {
      const line = raw.trim().replace(/^\s*(step\s*)?\d+[.):]\s*/i, '');
      if (!line) continue;
      if (/:$/.test(line) && line.length < 40) { section = line.slice(0, -1); continue; }
      const prev = oldSteps.get(line);
      const tm = line.match(/(\d+)\s*(minutes?|mins?|hours?|hrs?)\b/i);
      steps.push({ text: line, section, timer_minutes: prev ? prev.timer_minutes : tm ? (/^h/i.test(tm[2]) ? +tm[1] * 60 : +tm[1]) : null });
    }
    const totalRaw = fd.get('total_minutes');
    return {
      title: String(fd.get('title')).trim() || 'Untitled recipe',
      description: String(fd.get('description')).trim(),
      servings: Math.max(1, parseInt(fd.get('servings'), 10) || 4),
      prep_time: String(fd.get('prep_time')).trim(),
      cook_time: String(fd.get('cook_time')).trim(),
      total_minutes: totalRaw === '' ? null : Math.max(0, parseInt(totalRaw, 10) || 0) || null,
      cuisine: String(fd.get('cuisine')).trim(),
      spice_level: +fd.get('spice_level') || 0,
      image: String(fd.get('image')).trim(),
      notes: String(fd.get('notes')).trim(),
      ingredients, steps,
    };
  };

  $('#autoTags').addEventListener('click', () => {
    const t = autoTag(readForm());
    tags.clear(); t.tags.forEach((x) => tags.add(x));
    $$('[data-tag]', form).forEach((b) => b.classList.toggle('on', tags.has(b.dataset.tag)));
    form.spice_level.value = String(t.spice_level);
    toast('Tags re-detected from the ingredients');
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = readForm();
    const spice = data.spice_level;
    const tagList = [...tags].filter((t) => t !== 'spicy');
    if (spice > 0) tagList.unshift('spicy');
    store.updateRecipe(id, { ...data, tags: tagList });
    delete servingsState[id];
    location.hash = `#/recipe/${id}`;
    toast('Saved');
  });
}

// ================= meal plan =================

const MEAL_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

function openAddToPlan(r, servings) {
  const start = startOfWeek(new Date());
  const days = Array.from({ length: 14 }, (_, i) => addDays(start, i)).filter((d) => d >= addDays(new Date(), -1));
  const defMeal = r.tags?.includes('breakfast') ? 'breakfast' : r.tags?.includes('dessert') || r.tags?.includes('snack') ? 'snack' : 'dinner';
  const m = openModal(`
    <div class="modal-head"><div><h2>Add to meal plan</h2><p class="hint">${esc(r.title)}</p></div><button class="btn ghost icon" data-close>✕</button></div>
    <form class="form" id="f">
      <div class="form-grid">
        <label class="field">Day<select class="select" name="date">${days.map((d) => `<option value="${isoDate(d)}">${fmtDay(d, { weekday: 'long', month: 'short', day: 'numeric' })}${isoDate(d) === isoDate(new Date()) ? ' (today)' : ''}</option>`).join('')}</select></label>
        <label class="field">Meal<select class="select" name="meal">${store.MEALS.map((x) => `<option value="${x}" ${x === defMeal ? 'selected' : ''}>${MEAL_LABEL[x]}</option>`).join('')}</select></label>
        <label class="field">Servings<input class="input" type="number" min="1" name="servings" value="${servings}"></label>
      </div>
      <div class="row"><span class="spacer"></span><button class="btn primary">Add to plan</button></div>
    </form>`);
  $('#f', m.el).addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    store.addToPlan(fd.get('date'), fd.get('meal'), r.id, Math.max(1, +fd.get('servings') || r.servings || 1));
    m.close();
    toast(`Planned for ${fmtDay(parseISO(fd.get('date')), { weekday: 'long' })} ${MEAL_LABEL[fd.get('meal')].toLowerCase()}`);
  });
}

function openMove(from, days) {
  const m = openModal(`
    <div class="modal-head"><div><h2>Move meal</h2></div><button class="btn ghost icon" data-close>✕</button></div>
    <form class="form" id="mf">
      <div class="form-grid">
        <label class="field">Day<select class="select" name="date">${days.map((d) => `<option value="${isoDate(d)}" ${isoDate(d) === from.date ? 'selected' : ''}>${fmtDay(d, { weekday: 'long', month: 'short', day: 'numeric' })}</option>`).join('')}</select></label>
        <label class="field">Meal<select class="select" name="meal">${store.MEALS.map((x) => `<option value="${x}" ${x === from.meal ? 'selected' : ''}>${MEAL_LABEL[x]}</option>`).join('')}</select></label>
      </div>
      <div class="row"><span class="spacer"></span><button class="btn primary">Move</button></div>
    </form>`);
  $('#mf', m.el).addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    store.moveInPlan(from, { date: fd.get('date'), meal: fd.get('meal') });
    m.close();
    render();
  });
}

function openPicker(date, meal) {
  const all = store.listRecipes();
  const m = openModal(`
    <div class="modal-head"><div><h2>${MEAL_LABEL[meal]} · ${fmtDay(parseISO(date), { weekday: 'long', month: 'short', day: 'numeric' })}</h2><p class="hint">Pick a recipe to add.</p></div><button class="btn ghost icon" data-close>✕</button></div>
    ${all.length ? `<label class="search"><input class="input" id="pq" type="search" placeholder="Search your recipes…"></label>
    <div class="pick-list" id="pl"></div>` : '<p>You have no recipes yet. Import one first!</p>'}`);
  if (!all.length) return;
  const draw = (q = '') => {
    const ql = q.toLowerCase();
    $('#pl', m.el).innerHTML = all.filter((r) => !ql || `${r.title} ${(r.tags || []).join(' ')}`.toLowerCase().includes(ql))
      .map((r) => `<button class="pick" data-id="${r.id}">${miniImg(r)}<span><b>${esc(r.title)}</b><br><span class="small muted">${esc(timeLabel(r))} ${(r.tags || []).slice(0, 3).map((t) => TAG_EMOJI[t] || '').join(' ')}</span></span><span class="small muted">${r.servings || ''} srv</span></button>`).join('');
    $$('.pick', m.el).forEach((b) => b.addEventListener('click', () => {
      const r = store.getRecipe(b.dataset.id);
      store.addToPlan(date, meal, r.id, r.servings || 2);
      m.close();
      render();
    }));
  };
  $('#pq', m.el).addEventListener('input', (e) => draw(e.target.value));
  draw();
}

function renderPlan(weekStr) {
  const start = weekStr ? startOfWeek(parseISO(weekStr)) : startOfWeek(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const today = isoDate(new Date());
  const end = days[6];
  const sameMonth = start.getMonth() === end.getMonth();
  const label = `${fmtDay(start, { month: 'short', day: 'numeric' })} – ${fmtDay(end, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
  let planned = 0;

  const dayHtml = days.map((d) => {
    const ds = isoDate(d);
    const day = store.getDay(ds);
    return `<div class="day ${ds === today ? 'today' : ''}" id="day-${ds}">
      <div class="day-head"><b>${fmtDay(d, { weekday: 'short' })}</b><span class="small muted">${fmtDay(d, { month: 'short', day: 'numeric' })}</span></div>
      ${store.MEALS.map((meal) => {
        const entries = (day[meal] || []).map((e) => ({ ...e, r: store.getRecipe(e.recipeId) })).filter((e) => e.r);
        planned += entries.length;
        return `<div class="slot" data-date="${ds}" data-meal="${meal}">
          <button class="slot-label" data-add aria-label="Add ${meal}">${MEAL_LABEL[meal]}<span class="slot-add">＋</span></button>
          ${entries.map((e) => `<a class="meal" href="#/recipe/${e.r.id}" draggable="true" data-entry="${e.id}">${miniImg(e.r)}<span><span class="t">${esc(e.r.title)}</span><span class="s">${e.servings} serving${e.servings === 1 ? '' : 's'}</span></span><span class="meal-btns"><button class="x" data-move="${e.id}" aria-label="Move" title="Move">⇄</button><button class="x" data-remove="${e.id}" aria-label="Remove" title="Remove">✕</button></span></a>`).join('')}
        </div>`;
      }).join('')}
    </div>`;
  }).join('');

  app.innerHTML = `
    <div class="page-head">
      <div><h1>Meal plan</h1><p>${planned ? `${planned} meal${planned === 1 ? '' : 's'} planned this week` : 'Tap ＋ to plan a meal, or drag meals between days.'}</p></div>
      <div class="week-nav">
        <a class="btn icon" href="#/plan/${isoDate(addDays(start, -7))}" aria-label="Previous week">‹</a>
        <b>${label}</b>
        <a class="btn icon" href="#/plan/${isoDate(addDays(start, 7))}" aria-label="Next week">›</a>
        ${isoDate(start) !== isoDate(startOfWeek(new Date())) ? '<a class="btn small" href="#/plan">This week</a>' : ''}
      </div>
    </div>
    <div class="row" style="margin-bottom:16px">
      <button class="btn primary" id="toGrocery" ${planned ? '' : 'disabled'}>🛒 Add this week to groceries</button>
      <button class="btn ghost" id="clearWeek" ${planned ? '' : 'disabled'}>Clear week</button>
    </div>
    <div class="day-jump">${days.map((d) => {
      const ds = isoDate(d);
      const n = store.MEALS.reduce((c, m) => c + (store.getDay(ds)[m] || []).length, 0);
      return `<button data-jump="${ds}" class="${ds === today ? 'today' : ''}"><span>${fmtDay(d, { weekday: 'narrow' })}</span><b>${d.getDate()}</b><i class="${n ? 'on' : ''}"></i></button>`;
    }).join('')}</div>
    <div class="week">${dayHtml}</div>`;

  $$('[data-jump]').forEach((b) => b.addEventListener('click', () => {
    const el = document.getElementById(`day-${b.dataset.jump}`);
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 70, behavior: 'smooth' });
  }));
  $$('[data-move]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const s = b.closest('.slot');
    openMove({ date: s.dataset.date, meal: s.dataset.meal, entryId: b.dataset.move }, days);
  }));

  $$('[data-add]').forEach((b) => b.addEventListener('click', () => {
    const s = b.closest('.slot');
    openPicker(s.dataset.date, s.dataset.meal);
  }));
  $$('[data-remove]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const s = b.closest('.slot');
    store.removeFromPlan(s.dataset.date, s.dataset.meal, b.dataset.remove);
    render();
  }));
  // drag & drop
  $$('.meal').forEach((m) => m.addEventListener('dragstart', (e) => {
    const s = m.closest('.slot');
    e.dataTransfer.setData('text/plain', JSON.stringify({ date: s.dataset.date, meal: s.dataset.meal, entryId: m.dataset.entry }));
    e.dataTransfer.effectAllowed = 'move';
  }));
  $$('.slot').forEach((s) => {
    s.addEventListener('dragover', (e) => { e.preventDefault(); s.classList.add('over'); });
    s.addEventListener('dragleave', () => s.classList.remove('over'));
    s.addEventListener('drop', (e) => {
      e.preventDefault(); s.classList.remove('over');
      try {
        const from = JSON.parse(e.dataTransfer.getData('text/plain'));
        store.moveInPlan(from, { date: s.dataset.date, meal: s.dataset.meal });
        render();
      } catch { /* ignore foreign drops */ }
    });
  });
  $('#toGrocery').addEventListener('click', () => {
    let n = 0, meals = 0;
    for (const d of days) {
      const day = store.getDay(isoDate(d));
      for (const meal of store.MEALS) for (const e of day[meal] || []) {
        const r = store.getRecipe(e.recipeId);
        if (!r) continue;
        n += store.addIngredientsToGrocery(r, r.servings ? e.servings / r.servings : 1);
        meals++;
      }
    }
    toast(`Added ingredients from ${meals} meal${meals === 1 ? '' : 's'} to your list`);
    location.hash = '#/groceries';
  });
  $('#clearWeek').addEventListener('click', () => {
    if (!confirm('Remove every meal from this week?')) return;
    store.clearDays(days.map(isoDate));
    render();
  });
}

// ================= groceries =================

const BUY_WHOLE = new Set(['', 'clove', 'can', 'jar', 'bunch', 'head', 'package', 'stalk', 'piece', 'slice', 'stick']);

function amountText(item) {
  const parts = [];
  if (item.quantity != null) {
    const q = BUY_WHOLE.has(item.unit) ? Math.ceil(item.quantity - 0.05) : item.quantity;
    const t = tidyAmount(q, item.unit);
    parts.push([formatQuantity(t.quantity, t.unit), formatUnit(t.unit, t.quantity)].filter(Boolean).join(' '));
  }
  for (const x of item.extra || []) {
    const t = tidyAmount(x.quantity, x.unit);
    parts.push([formatQuantity(t.quantity, t.unit), formatUnit(t.unit, t.quantity)].filter(Boolean).join(' '));
  }
  return parts.filter(Boolean).join(' + ');
}

function groceryText() {
  const items = store.getState().grocery.filter((g) => !g.checked);
  return AISLES.map((a) => {
    const list = items.filter((g) => g.aisle === a);
    if (!list.length) return '';
    return `${a}\n${list.map((g) => `☐ ${[amountText(g), g.name].filter(Boolean).join(' ')}`).join('\n')}`;
  }).filter(Boolean).join('\n\n');
}

function renderGroceries() {
  const items = store.getState().grocery;
  const done = items.filter((g) => g.checked).length;
  const byAisle = AISLES.map((a) => [a, items.filter((g) => g.aisle === a).sort((x, y) => x.checked - y.checked || x.name.localeCompare(y.name))]).filter(([, l]) => l.length);

  app.innerHTML = `
    <div class="page-head"><div><h1>Groceries</h1><p>${items.length ? `${items.length - done} to buy · sorted by aisle` : 'Add recipes or your weekly plan to build a list.'}</p></div></div>
    <div class="grocery-wrap">
      <div>
        <form class="add-item" id="addItem"><input class="input" name="item" placeholder="Add an item, e.g. “2 lemons” or “paper towels”" autocomplete="off"><button class="btn dark">Add</button></form>
        ${byAisle.length ? byAisle.map(([a, list]) => `
          <div class="aisle"><h3>${esc(a)} <span>${list.filter((g) => !g.checked).length}</span></h3><ul>
            ${list.map((g) => `<li class="gitem ${g.checked ? 'done' : ''}" data-id="${g.id}">
              <input type="checkbox" ${g.checked ? 'checked' : ''} aria-label="Got it">
              <span><span class="gamt">${esc(amountText(g))}</span><span class="gname">${esc(g.name)}</span>${g.sources?.length ? `<span class="gsrc">for ${esc(g.sources.join(', '))}</span>` : ''}</span>
              <button class="x" data-del="${g.id}" aria-label="Remove">✕</button></li>`).join('')}
          </ul></div>`).join('') : `<div class="empty"><div class="big">🛒</div><h2>Your list is empty</h2><p>Open a recipe and tap “Add to groceries”, or add your whole week from the meal plan.</p><a class="btn" href="#/plan">Go to meal plan</a></div>`}
      </div>
      <aside class="side-card">
        <h3>Shopping progress</h3>
        <div class="progress"><i style="width:${items.length ? (done / items.length) * 100 : 0}%"></i></div>
        <span class="small muted">${done} of ${items.length} in the cart</span>
        <button class="btn" id="copy" ${items.length ? '' : 'disabled'}>📋 Copy list</button>
        ${navigator.share ? `<button class="btn" id="share" ${items.length ? '' : 'disabled'}>📤 Share list</button>` : ''}
        <button class="btn" id="clearDone" ${done ? '' : 'disabled'}>Clear checked items</button>
        <button class="btn ghost danger" id="clearAll" ${items.length ? '' : 'disabled'}>Clear whole list</button>
        <button class="btn ghost small" id="pantry">🧂 Pantry staples (${store.getState().pantry.length})</button>
      </aside>
    </div>`;

  $('#addItem').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = e.target.item.value.trim();
    if (!v) return;
    store.addGroceryItem(v, parseIngredient(v));
    renderGroceries();
    $('#addItem input').focus();
  });
  $$('.gitem').forEach((li) => li.addEventListener('click', (e) => {
    if (e.target.closest('[data-del]')) return;
    store.toggleGrocery(li.dataset.id);
    renderGroceries();
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', () => { store.removeGrocery(b.dataset.del); renderGroceries(); }));
  $('#copy').addEventListener('click', async () => {
    const text = groceryText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // plain-http pages (e.g. opened over Wi-Fi) have no clipboard API
      const ta = Object.assign(document.createElement('textarea'), { value: text });
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) return toast('Could not copy');
    }
    toast('List copied');
  });
  $('#share')?.addEventListener('click', () => navigator.share({ title: 'Grocery list', text: groceryText() }).catch(() => {}));
  $('#clearDone').addEventListener('click', () => { store.clearGrocery(true); renderGroceries(); });
  $('#clearAll').addEventListener('click', () => { if (confirm('Clear the whole grocery list?')) { store.clearGrocery(false); renderGroceries(); } });
  $('#pantry').addEventListener('click', openPantry);
}

function openPantry() {
  const m = openModal(`
    <div class="modal-head"><div><h2>Pantry staples</h2><p class="hint">Things you always have. They're skipped when recipes are added to your list. One per line.</p></div><button class="btn ghost icon" data-close>✕</button></div>
    <form class="form" id="pf"><textarea class="textarea" name="p">${esc(store.getState().pantry.join('\n'))}</textarea>
    <div class="row"><span class="spacer"></span><button class="btn primary">Save</button></div></form>`);
  $('#pf', m.el).addEventListener('submit', (e) => {
    e.preventDefault();
    store.setPantry(e.target.p.value.split('\n').map((s) => s.trim()).filter(Boolean));
    m.close();
    render();
  });
}

// ================= router =================

function updateNav(tab) {
  $$('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  const n = store.getState().grocery.filter((g) => !g.checked).length;
  const b = $('#groceryBadge');
  b.hidden = !n;
  b.textContent = n;
}

function render() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const [page, arg, sub] = parts;
  if (page === 'recipe' && arg) {
    updateNav('recipes');
    sub === 'edit' ? renderEdit(arg) : renderRecipe(arg);
  } else if (page === 'plan') {
    updateNav('plan');
    renderPlan(arg);
  } else if (page === 'groceries') {
    updateNav('groceries');
    renderGroceries();
  } else {
    updateNav('recipes');
    renderLibrary();
  }
}

let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  const samePage = lastHash.split('/').slice(0, 3).join('/') === location.hash.split('/').slice(0, 3).join('/');
  lastHash = location.hash;
  render();
  if (!samePage) window.scrollTo(0, 0);
});
store.onChange(() => updateNav($('.tabs a.active')?.dataset.tab));
render();
