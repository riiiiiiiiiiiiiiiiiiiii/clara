// Fetches a link and pulls out whatever recipe material it can find:
// schema.org Recipe JSON-LD (most recipe sites), Instagram / TikTok captions,
// Open Graph tags and the readable page text.

import { parseIngredient } from '../public/js/ingredients.js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_HTML = 4_000_000;

export async function fetchText(url, { timeoutMs = 15000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', ...headers },
    });
    const body = (await res.text()).slice(0, MAX_HTML);
    return { ok: res.ok, status: res.status, url: res.url || url, body };
  } finally {
    clearTimeout(t);
  }
}

export async function fetchImageAsBase64(url, { maxBytes = 4_500_000 } = {}) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA } });
    clearTimeout(t);
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return null;
    return { media_type: type, data: buf.toString('base64') };
  } catch {
    return null;
  }
}

// ---------- HTML helpers ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', frac12: '½', frac14: '¼', frac34: '¾', deg: '°', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z0-9]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

export function htmlToText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|ul|ol)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function metaContent(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  if (!tag) return '';
  return decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1] || '');
}

export function extractMeta(html) {
  return {
    title: metaContent(html, 'og:title') || decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').trim(),
    description: metaContent(html, 'og:description') || metaContent(html, 'description'),
    image: metaContent(html, 'og:image') || metaContent(html, 'twitter:image'),
  };
}

// ---------- schema.org Recipe ----------

function findRecipeNode(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const n of node) { const r = findRecipeNode(n); if (r) return r; }
    return null;
  }
  const type = node['@type'];
  if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) return node;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    const r = findRecipeNode(node[key]);
    if (r) return r;
  }
  return null;
}

export function extractJsonLdRecipe(html) {
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const b of blocks) {
    let raw = b[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, '');
    try {
      const node = findRecipeNode(JSON.parse(raw));
      if (node) return node;
    } catch {
      // some sites put several objects or stray control chars in one block
      try {
        const node = findRecipeNode(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, ' ')));
        if (node) return node;
      } catch { /* ignore */ }
    }
  }
  return null;
}

export function isoDurationToMinutes(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return null;
  const mins = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
  return mins || null;
}

export function minutesLabel(mins) {
  if (!mins) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

function imageUrl(img) {
  if (!img) return '';
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) return imageUrl(img[img.length > 1 ? img.length - 1 : 0]) || imageUrl(img[0]);
  return img.url || img.contentUrl || '';
}

function flattenInstructions(ins, section = '') {
  const out = [];
  if (!ins) return out;
  if (typeof ins === 'string') {
    const text = htmlToText(ins);
    for (const line of text.split(/\n+|(?<=\.)\s+(?=\d+[.)]\s)/)) {
      const t = line.replace(/^\s*(step\s*)?\d+[.):]\s*/i, '').trim();
      if (t) out.push({ text: t, section });
    }
    return out;
  }
  if (Array.isArray(ins)) {
    for (const i of ins) out.push(...flattenInstructions(i, section));
    return out;
  }
  if (ins['@type'] === 'HowToSection' || ins.itemListElement) {
    return flattenInstructions(ins.itemListElement, ins.name || section);
  }
  const text = htmlToText(ins.text || ins.name || '');
  if (text) out.push({ text, section });
  return out;
}

function asList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.flatMap(asList);
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

// JSON-LD -> our recipe shape (no AI)
export function recipeFromJsonLd(node, sourceUrl) {
  const yieldRaw = Array.isArray(node.recipeYield) ? node.recipeYield[0] : node.recipeYield;
  const servings = parseInt(String(yieldRaw ?? '').match(/\d+/)?.[0] || '', 10) || null;
  const prep = isoDurationToMinutes(node.prepTime);
  const cook = isoDurationToMinutes(node.cookTime);
  const total = isoDurationToMinutes(node.totalTime) || (prep || cook ? (prep || 0) + (cook || 0) : null);
  const ingredients = asArray(node.recipeIngredient || node.ingredients).map((s) => parseIngredient(htmlToText(String(s))));
  const steps = flattenInstructions(node.recipeInstructions).map((s) => ({ text: s.text, section: s.section, timer_minutes: guessTimer(s.text) }));
  return {
    title: htmlToText(node.name || ''),
    description: htmlToText(node.description || ''),
    image: imageUrl(node.image),
    source_url: sourceUrl,
    servings,
    prep_time: minutesLabel(prep),
    cook_time: minutesLabel(cook),
    total_minutes: total,
    cuisine: asList(node.recipeCuisine).join(', '),
    ingredients,
    steps,
    tags: [],
    spice_level: 0,
    notes: '',
    keywords: [...asList(node.keywords), ...asList(node.recipeCategory)].slice(0, 20),
  };
}

function asArray(v) {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

export function guessTimer(text) {
  const m = String(text).match(/(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*(minutes?|mins?|hours?|hrs?)\b/i);
  if (!m) return null;
  const n = +(m[2] || m[1]);
  return /^h/i.test(m[3]) ? n * 60 : n;
}

// ---------- social posts ----------

export function socialKind(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (/(^|\.)instagram\.com$/.test(host) || host === 'instagr.am') {
      const code = u.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1];
      return code ? { kind: 'instagram', code } : { kind: 'instagram', code: null };
    }
    if (/(^|\.)tiktok\.com$/.test(host)) return { kind: 'tiktok' };
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return { kind: 'youtube' };
  } catch { /* not a URL */ }
  return { kind: 'web' };
}

export async function fetchInstagram(code, originalUrl) {
  const result = { caption: '', image: '', author: '', blocked: false };
  // The public embed page carries the caption without a login wall.
  try {
    const r = await fetchText(`https://www.instagram.com/p/${code}/embed/captioned/`);
    if (r.ok) {
      const html = r.body;
      const cap = html.match(/<div class="Caption"[^>]*>([\s\S]*?)<div class="CaptionComments"/i)?.[1]
        || html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || '';
      if (cap) {
        result.author = htmlToText(cap.match(/<a[^>]*class="CaptionUsername"[^>]*>([\s\S]*?)<\/a>/i)?.[1] || '');
        result.caption = htmlToText(cap.replace(/<a[^>]*class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/i, ''));
      }
      if (!result.caption) {
        // newer embeds stash the caption in JSON
        const j = html.match(/"caption":\s*"((?:[^"\\]|\\.)*)"/)?.[1] || html.match(/\\"caption\\":\\"((?:[^\\]|\\\\.)*?)\\"/)?.[1];
        if (j) { try { result.caption = JSON.parse(`"${j}"`); } catch { result.caption = j; } }
      }
      const img = html.match(/<img[^>]+class="EmbeddedMediaImage"[^>]+src="([^"]+)"/i)?.[1];
      if (img) result.image = decodeEntities(img);
    }
  } catch { /* fall through */ }

  if (!result.caption) {
    try {
      const r = await fetchText(originalUrl);
      const meta = extractMeta(r.body);
      // og:description is like: 123 likes, 4 comments - user on Date: "caption…"
      const d = meta.description.match(/:\s*["“]([\s\S]*)["”]\s*\.?$/)?.[1] || meta.description;
      if (d && !/^(Instagram|Log in|Create an account)/i.test(d)) result.caption = d;
      if (!result.image) result.image = meta.image;
    } catch { /* ignore */ }
  }
  if (!result.caption) result.blocked = true;
  return result;
}

export async function fetchTikTok(url) {
  const r = await fetchText(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`);
  if (!r.ok) return { caption: '', image: '', author: '' };
  try {
    const j = JSON.parse(r.body);
    return { caption: j.title || '', image: j.thumbnail_url || '', author: j.author_name || '' };
  } catch {
    return { caption: '', image: '', author: '' };
  }
}

export async function fetchYouTube(url) {
  const r = await fetchText(url);
  const meta = extractMeta(r.body);
  const desc = r.body.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/)?.[1];
  let description = meta.description;
  if (desc) { try { description = JSON.parse(`"${desc}"`); } catch { /* keep meta */ } }
  return { caption: `${meta.title}\n\n${description}`, image: meta.image, author: '' };
}

// ---------- plain text (captions, pasted text) without AI ----------

const ING_HEAD = /^\s*(?:[^\w\s]*\s*)?(ingredients?|you(?:'|’)ll need|what you need|shopping list)\b[^\n]*:?\s*$/i;
const STEP_HEAD = /^\s*(?:[^\w\s]*\s*)?(instructions?|method|directions?|steps?|how to (?:make|cook)|preparation|recipe)\b[^\n]*:?\s*$/i;
const QTY_START = /^\s*[•\-*–·▪●◦]?\s*(\d|½|¼|¾|⅓|⅔|⅛|a |an |one |pinch|handful|salt|pepper)/i;

export function recipeFromText(text, extras = {}) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let mode = 'intro';
  const intro = [], ingLines = [], stepLines = [];
  for (const line of lines) {
    if (ING_HEAD.test(line) && line.length < 60) { mode = 'ing'; continue; }
    if (STEP_HEAD.test(line) && line.length < 60) { mode = 'steps'; continue; }
    if (/^#\w/.test(line)) continue; // hashtags
    if (mode === 'ing') {
      if (/^\s*\d+[.)]\s+[A-Z]/.test(line) && ingLines.length && !QTY_START.test(line.replace(/^\d+[.)]\s*/, ''))) { mode = 'steps'; stepLines.push(line); continue; }
      ingLines.push(line);
    } else if (mode === 'steps') stepLines.push(line);
    else intro.push(line);
  }
  // No headings: guess by shape of each line
  if (!ingLines.length && !stepLines.length) {
    for (const line of intro.splice(1)) {
      if (/^\s*(step\s*)?\d+[.):]\s/i.test(line) || line.length > 90) stepLines.push(line);
      else if (QTY_START.test(line)) ingLines.push(line);
      else intro.push(line);
    }
  }
  const title = extras.title || (intro[0] || 'Untitled recipe').replace(/[#@].*$/, '').slice(0, 90).trim();
  return {
    title,
    description: intro.slice(1, 3).join(' ').slice(0, 300),
    image: extras.image || '',
    source_url: extras.source_url || '',
    servings: parseInt(String(text).match(/(?:serves|servings?|makes|yield)\s*:?\s*(\d+)/i)?.[1] || '', 10) || null,
    prep_time: '',
    cook_time: '',
    total_minutes: null,
    cuisine: '',
    ingredients: ingLines.map(parseIngredient).filter((i) => i.name),
    steps: stepLines.map((l) => {
      const t = l.replace(/^\s*(step\s*)?\d+[.):]\s*/i, '').replace(/^[•\-*–·]\s*/, '').trim();
      return { text: t, section: '', timer_minutes: guessTimer(t) };
    }).filter((s) => s.text),
    tags: [],
    spice_level: 0,
    notes: '',
  };
}
