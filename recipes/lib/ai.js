// Claude-powered recipe extraction and per-recipe chat.
//
// Both calls use structured outputs (a Zod schema), so the server always gets a
// well-formed recipe back. Server-side refusal fallbacks are enabled: if the
// primary model declines a request, the API retries it on a fallback model.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { AISLES } from '../public/js/ingredients.js';
import { ALL_TAGS } from '../public/js/tags.js';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

export function aiConfigured() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE) return true;
  // `ant auth login` stores a profile the SDK picks up automatically
  const cfg = process.env.ANTHROPIC_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'anthropic');
  try { return fs.readdirSync(cfg).length > 0; } catch { return false; }
}

let client;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

const Ingredient = z.object({
  quantity: z.number().nullable().describe('Numeric amount for the stated servings, e.g. 0.5 for "1/2". null if none ("salt to taste").'),
  unit: z.string().describe('Short canonical unit: tsp, tbsp, cup, ml, l, g, kg, oz, lb, clove, can, pinch, bunch, slice, piece... Empty string for countable items like "2 eggs".'),
  name: z.string().describe('Ingredient name only, lowercase unless proper noun, e.g. "yellow onion".'),
  note: z.string().describe('Preparation or extra info, e.g. "finely diced", "or to taste". Empty string if none.'),
  group: z.string().describe('Sub-recipe heading such as "For the sauce". Empty string if none.'),
  aisle: z.enum(AISLES).describe('Supermarket aisle for the grocery list.'),
});

const Step = z.object({
  text: z.string().describe('One clear action-focused instruction.'),
  section: z.string().describe('Sub-recipe heading this step belongs to, or empty string.'),
  timer_minutes: z.number().nullable().describe('Minutes for a timer if the step has a wait/cook time, else null.'),
});

const RecipeSchema = z.object({
  title: z.string(),
  description: z.string().describe('One or two appetising sentences.'),
  servings: z.number().nullable(),
  prep_time: z.string().describe('e.g. "15 min", or empty string.'),
  cook_time: z.string().describe('e.g. "1 hr 10 min", or empty string.'),
  total_minutes: z.number().nullable(),
  cuisine: z.string().describe('e.g. "Thai", "Italian", or empty string.'),
  ingredients: z.array(Ingredient),
  steps: z.array(Step),
  tags: z.array(z.enum(ALL_TAGS)).describe('Every tag from the vocabulary that clearly applies: flavor profile, diet, meal type, style.'),
  spice_level: z.number().describe('0 = not spicy, 1 = mild, 2 = medium, 3 = hot.'),
  notes: z.string().describe('Useful tips, substitutions or storage info from the source. Empty string if none.'),
});

const ExtractionSchema = z.object({
  found: z.boolean().describe('false if the material contains no usable recipe.'),
  problem: z.string().describe('If found is false, a short explanation for the user. Otherwise empty string.'),
  recipe: RecipeSchema.nullable(),
});

const ChatSchema = z.object({
  reply: z.string().describe('Your answer to the user, in friendly concise Markdown-free prose (short lists with "- " are fine).'),
  updated_recipe: RecipeSchema.nullable().describe('The complete modified recipe if the user asked to change it; otherwise null.'),
  change_summary: z.string().describe('If updated_recipe is set, a one-line summary of what changed. Otherwise empty string.'),
});

const TAG_GUIDE = `Tag vocabulary (use only these): ${ALL_TAGS.join(', ')}.
Flavor tags describe how the dish tastes: "spicy" if it has noticeable chili heat, "sweet", "savory", "tangy" (acidic/sour), "smoky", "umami", "herby", "citrusy", "garlicky", "cheesy", "creamy", "nutty", "fresh", "rich", "bitter". Usually 2-5 flavor tags.
Diet tags only when true for the recipe as written (e.g. "vegetarian" means no meat or fish, "gluten-free" means no wheat/barley/rye or regular soy sauce).
"quick" means 30 minutes or less in total.`;

const EXTRACT_SYSTEM = `You turn messy recipe sources (recipe web pages, Instagram/TikTok captions, screenshots, pasted notes) into a clean, structured recipe.

Rules:
- Keep the author's recipe: same ingredients, amounts and method. Do not invent ingredients. If an amount is missing, use quantity null and say so in note (e.g. "amount not given").
- Convert fractions to decimals in quantity. Keep the source's units, but normalise unit spelling.
- Split instructions into short, single-action steps in order. Mention the amounts in the step where it helps ("Add the 2 tbsp soy sauce"). Put oven temperatures and visual cues in the steps.
- If the caption only hints at a recipe (e.g. lists ingredients but no method), write sensible concise steps from what is given, and mention that in notes.
- Ignore hashtags, ads, life stories, comments and social media filler.
- If servings are not stated, estimate a reasonable number.
${TAG_GUIDE}`;

const CHAT_SYSTEM = `You are a friendly, expert home-cooking assistant inside a recipe app. The user is looking at one recipe (given below as JSON) and may ask questions about it or ask you to change it.

- For questions (substitutions, technique, timing, storage, nutrition estimates, wine pairing...), answer concisely and practically; set updated_recipe to null.
- When the user asks to modify the recipe (make it spicier, vegan, fewer servings, less sugar, air-fryer version, use what they have...), return the COMPLETE updated recipe in updated_recipe — every ingredient and step, not just the changed ones — keep everything else as is, re-check the tags and spice_level, and explain the changes briefly in reply and change_summary.
- If a request is ambiguous, make a sensible choice and say what you chose.
${TAG_GUIDE}`;

class AiError extends Error {}

async function callStructured({ system, messages, schema, effort = 'medium' }) {
  const anthropic = getClient();
  let response;
  try {
    response = await anthropic.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort, format: betaZodOutputFormat(schema) },
      system,
      messages,
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new AiError('The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.');
    if (err instanceof Anthropic.RateLimitError) throw new AiError('Claude is rate limited right now. Try again in a minute.');
    if (err instanceof Anthropic.BadRequestError) throw new AiError(`Claude could not process this request: ${err.message}`);
    if (err instanceof Anthropic.APIError) throw new AiError(`Claude API error (${err.status ?? 'network'}): ${err.message}`);
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new AiError('Claude declined to help with this request.');
  if (response.stop_reason === 'max_tokens') throw new AiError('The response was too long and got cut off. Try a shorter request.');
  if (!response.parsed_output) throw new AiError('Claude returned an unexpected response. Please try again.');
  return response.parsed_output;
}

// material: { url, kind, jsonld, caption, pageText, meta, images: [{media_type, data}] }
export async function extractRecipe(material) {
  const parts = [];
  if (material.url) parts.push(`Source: ${material.url} (${material.kind})`);
  if (material.meta?.title) parts.push(`Page title: ${material.meta.title}`);
  if (material.jsonld) parts.push(`Structured recipe data from the page (schema.org JSON-LD):\n${JSON.stringify(material.jsonld).slice(0, 60000)}`);
  if (material.caption) parts.push(`Post caption / description:\n${material.caption}`);
  if (material.pageText) parts.push(`Page text:\n${material.pageText}`);
  if (material.userText) parts.push(`Text pasted by the user:\n${material.userText}`);
  parts.push('Extract the recipe.');

  const content = [];
  for (const img of material.images || []) {
    content.push({ type: 'image', source: { type: 'base64', media_type: img.media_type, data: img.data } });
  }
  content.push({ type: 'text', text: parts.join('\n\n') });

  return callStructured({ system: EXTRACT_SYSTEM, messages: [{ role: 'user', content }], schema: ExtractionSchema, effort: 'medium' });
}

// history: [{ role: 'user' | 'assistant', content: string }], last one from the user
export async function chatAboutRecipe(recipe, history) {
  const clean = {
    title: recipe.title, description: recipe.description, servings: recipe.servings,
    prep_time: recipe.prep_time, cook_time: recipe.cook_time, total_minutes: recipe.total_minutes,
    cuisine: recipe.cuisine, ingredients: recipe.ingredients, steps: recipe.steps,
    tags: recipe.tags, spice_level: recipe.spice_level, notes: recipe.notes,
  };
  const messages = history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-30)
    .map((m) => ({ role: m.role, content: m.content }));
  if (!messages.length || messages[0].role !== 'user') throw new AiError('Ask a question to start the chat.');
  return callStructured({
    system: `${CHAT_SYSTEM}\n\nCurrent recipe:\n${JSON.stringify(clean)}`,
    messages,
    schema: ChatSchema,
    effort: 'medium',
  });
}

export { AiError };
