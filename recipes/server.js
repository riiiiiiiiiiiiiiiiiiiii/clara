// Recipe box server: serves the web app and the import / AI endpoints.
//   node server.js            (PORT defaults to 3000)

import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchText, fetchImageAsBase64, extractJsonLdRecipe, recipeFromJsonLd, extractMeta,
  htmlToText, socialKind, fetchInstagram, fetchTikTok, fetchYouTube, recipeFromText, guessTimer,
} from './lib/scrape.js';
import { aiConfigured, extractRecipe, chatAboutRecipe, AiError, MODEL } from './lib/ai.js';
import { autoTag } from './public/js/tags.js';
import { AISLES, guessAisle, canonicalUnit } from './public/js/ingredients.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 25 * 1024 * 1024;
const PAGE_TEXT_LIMIT = 80_000; // characters of page text sent to Claude when a site has no structured data

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Upload too large (25 MB max).'), { status: 413 });
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function cleanRecipe(r) {
  const ingredients = (r.ingredients || []).map((i) => ({
    quantity: Number.isFinite(i.quantity) && i.quantity > 0 ? i.quantity : null,
    unit: canonicalUnit(i.unit || ''),
    name: String(i.name || '').trim(),
    note: String(i.note || '').trim(),
    group: String(i.group || '').trim(),
    aisle: AISLES.includes(i.aisle) && i.aisle !== 'Other' ? i.aisle : guessAisle(i.name),
  })).filter((i) => i.name);
  const steps = (r.steps || []).map((s) => ({
    text: String(s.text || '').trim(),
    section: String(s.section || '').trim(),
    timer_minutes: Number.isFinite(s.timer_minutes) && s.timer_minutes > 0 ? s.timer_minutes : guessTimer(s.text || ''),
  })).filter((s) => s.text);
  const out = {
    title: String(r.title || 'Untitled recipe').trim(),
    description: String(r.description || '').trim(),
    image: r.image || '',
    source_url: r.source_url || '',
    servings: Number.isFinite(r.servings) && r.servings > 0 ? Math.round(r.servings) : 4,
    prep_time: r.prep_time || '',
    cook_time: r.cook_time || '',
    total_minutes: Number.isFinite(r.total_minutes) ? r.total_minutes : null,
    cuisine: r.cuisine || '',
    ingredients,
    steps,
    tags: Array.isArray(r.tags) ? r.tags : [],
    spice_level: Math.max(0, Math.min(3, Math.round(r.spice_level || 0))),
    notes: r.notes || '',
  };
  // no AI tags (or AI off): fill in from keywords
  if (!out.tags.length) {
    const t = autoTag(out);
    out.tags = t.tags;
    out.spice_level = Math.max(out.spice_level, t.spice_level);
  }
  if (out.spice_level > 0 && !out.tags.includes('spicy')) out.tags.unshift('spicy');
  return out;
}

function dataUrlToImage(dataUrl) {
  const m = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/);
  return m ? { media_type: m[1], data: m[2] } : null;
}

// ---------- /api/import ----------

async function handleImport(body) {
  const useAi = aiConfigured();
  const warnings = [];
  const images = (body.images || []).map(dataUrlToImage).filter(Boolean).slice(0, 6);
  const userText = String(body.text || '').trim();
  let url = String(body.url || '').trim();

  if (!url && !userText && !images.length) throw Object.assign(new Error('Paste a link, some text or a screenshot.'), { status: 400 });
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;

  const material = { url, kind: 'text', userText, images, meta: {}, image: '' };
  let fallback = null; // recipe built without AI

  if (url) {
    const { kind, code } = socialKind(url);
    material.kind = kind;
    if (kind === 'instagram') {
      if (!code) throw Object.assign(new Error('That Instagram link does not point to a post or reel.'), { status: 400 });
      const ig = await fetchInstagram(code, url);
      material.caption = ig.caption;
      material.image = ig.image;
      if (ig.blocked && !userText && !images.length) {
        throw Object.assign(new Error('Instagram did not share this post\'s caption with us (it may be private or Instagram blocked the request). Open the post, copy the caption and paste it in the "Paste text" tab — or upload screenshots.'), { status: 422 });
      }
      if (useAi && ig.image && !images.length) {
        const img = await fetchImageAsBase64(ig.image);
        if (img) material.images = [img]; // recipe text is often on the image itself
      }
      fallback = recipeFromText(`${ig.caption}\n${userText}`, { image: ig.image, source_url: url });
    } else if (kind === 'tiktok' || kind === 'youtube') {
      const post = kind === 'tiktok' ? await fetchTikTok(url) : await fetchYouTube(url);
      material.caption = post.caption;
      material.image = post.image;
      if (!post.caption && !userText && !images.length) {
        throw Object.assign(new Error('Could not read that video\'s description. Paste the caption or upload screenshots instead.'), { status: 422 });
      }
      fallback = recipeFromText(`${post.caption}\n${userText}`, { image: post.image, source_url: url });
    } else {
      let page;
      try {
        page = await fetchText(url);
      } catch {
        throw Object.assign(new Error('Could not reach that website. Check the link, or paste the recipe text instead.'), { status: 422 });
      }
      if (!page.ok && page.status !== 200) warnings.push(`The site answered with status ${page.status}.`);
      const jsonld = extractJsonLdRecipe(page.body);
      material.meta = extractMeta(page.body);
      material.image = material.meta.image;
      if (jsonld) {
        material.jsonld = jsonld;
        fallback = recipeFromJsonLd(jsonld, url);
        material.image = fallback.image || material.image;
      } else {
        const text = htmlToText(page.body);
        material.pageText = text.length > PAGE_TEXT_LIMIT ? text.slice(0, PAGE_TEXT_LIMIT) : text;
        if (text.length > PAGE_TEXT_LIMIT) warnings.push('The page was very long, so only the first part was read.');
        fallback = recipeFromText(text, { title: material.meta.title, image: material.image, source_url: url });
      }
    }
  } else {
    fallback = recipeFromText(userText, {});
  }

  if (useAi) {
    const result = await extractRecipe(material);
    if (!result.found || !result.recipe) {
      throw Object.assign(new Error(result.problem || 'No recipe found in that source.'), { status: 422 });
    }
    const recipe = cleanRecipe({ ...result.recipe, image: material.image || '', source_url: url });
    return { recipe, warnings, ai: true };
  }

  if (!fallback || (!fallback.ingredients.length && !fallback.steps.length)) {
    throw Object.assign(new Error(images.length
      ? 'Reading screenshots needs the AI features. Add an Anthropic API key to the server (see README).'
      : 'Could not find a recipe there. Try pasting the recipe text, or add an Anthropic API key so Claude can read it.'), { status: 422 });
  }
  warnings.push('AI is off, so this was parsed with simple rules — double-check the ingredients and steps.');
  return { recipe: cleanRecipe(fallback), warnings, ai: false };
}

// ---------- /api/chat ----------

async function handleChat(body) {
  if (!aiConfigured()) throw Object.assign(new Error('The AI assistant needs an Anthropic API key on the server (see README).'), { status: 503 });
  if (!body.recipe || !Array.isArray(body.messages)) throw Object.assign(new Error('Missing recipe or messages.'), { status: 400 });
  const out = await chatAboutRecipe(body.recipe, body.messages);
  return {
    reply: out.reply,
    change_summary: out.change_summary,
    updated_recipe: out.updated_recipe
      ? cleanRecipe({ ...out.updated_recipe, image: body.recipe.image, source_url: body.recipe.source_url })
      : null,
  };
}

// ---------- static ----------

async function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.normalize(path.join(PUBLIC, urlPath));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  try {
    const stat = await fs.stat(file);
    if (stat.isDirectory()) file = path.join(file, 'index.html');
  } catch {
    file = path.join(PUBLIC, 'index.html'); // SPA fallback
  }
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/api/status' && req.method === 'GET') return send(res, 200, { ai: aiConfigured(), model: MODEL });
    if (pathname === '/api/import' && req.method === 'POST') return send(res, 200, await handleImport(await readJson(req)));
    if (pathname === '/api/chat' && req.method === 'POST') return send(res, 200, await handleChat(await readJson(req)));
    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    return serveStatic(req, res);
  } catch (err) {
    const status = err.status || (err instanceof AiError ? 502 : 500);
    if (status >= 500) console.error(err);
    send(res, status, { error: err.message || 'Something went wrong' });
  }
});

server.listen(PORT, () => {
  console.log(`Recipe box running at http://localhost:${PORT}`);
  const lan = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  for (const ip of lan) console.log(`On your phone (same Wi-Fi): http://${ip}:${PORT}`);
  console.log(aiConfigured() ? `AI features on (${MODEL}).` : 'AI features off: set ANTHROPIC_API_KEY (or run `ant auth login`) to enable them.');
});
