// All app data lives in localStorage, so it stays on this device.

import { groceryKey, mergeAmount, canonicalUnit, guessAisle } from './ingredients.js';

const KEY = 'simmer.v1';
const DEFAULT_PANTRY = ['water', 'ice', 'salt', 'black pepper', 'salt and pepper', 'kosher salt', 'sea salt'];

function blank() {
  return { recipes: {}, plan: {}, grocery: [], chats: {}, pantry: DEFAULT_PANTRY.slice(), version: 1 };
}

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === 'object') return { ...blank(), ...raw };
  } catch { /* ignore */ }
  return blank();
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    console.error(e);
    alert('Could not save — browser storage may be full.');
  }
  listeners.forEach((fn) => fn());
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const onChange = (fn) => listeners.add(fn);
export const getState = () => state;

// ---------- recipes ----------

export function listRecipes() {
  return Object.values(state.recipes).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}
export const getRecipe = (id) => state.recipes[id];

export function addRecipe(recipe) {
  const id = uid();
  state.recipes[id] = { ...recipe, id, created_at: Date.now() };
  save();
  return id;
}

export function updateRecipe(id, patch, { keepOriginal = false } = {}) {
  const cur = state.recipes[id];
  if (!cur) return;
  const next = { ...cur, ...patch, id, updated_at: Date.now() };
  if (keepOriginal && !cur.original) {
    const { original, ...snapshot } = cur;
    next.original = snapshot;
  }
  state.recipes[id] = next;
  save();
}

export function revertRecipe(id) {
  const cur = state.recipes[id];
  if (!cur?.original) return;
  state.recipes[id] = { ...cur.original, id, created_at: cur.created_at, updated_at: Date.now() };
  save();
}

export function deleteRecipe(id) {
  delete state.recipes[id];
  delete state.chats[id];
  for (const day of Object.values(state.plan)) {
    for (const slot of Object.keys(day)) day[slot] = day[slot].filter((e) => e.recipeId !== id);
  }
  save();
}

// ---------- chat ----------

export const getChat = (id) => state.chats[id] || [];
export function setChat(id, messages) {
  state.chats[id] = messages;
  save();
}

// ---------- meal plan ----------

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];

export function getDay(date) {
  return state.plan[date] || {};
}

export function addToPlan(date, meal, recipeId, servings) {
  const day = (state.plan[date] ||= {});
  (day[meal] ||= []).push({ id: uid(), recipeId, servings });
  save();
}

export function removeFromPlan(date, meal, entryId) {
  const list = state.plan[date]?.[meal];
  if (!list) return;
  state.plan[date][meal] = list.filter((e) => e.id !== entryId);
  save();
}

export function moveInPlan(from, to) {
  const list = state.plan[from.date]?.[from.meal];
  const entry = list?.find((e) => e.id === from.entryId);
  if (!entry) return;
  state.plan[from.date][from.meal] = list.filter((e) => e.id !== from.entryId);
  const day = (state.plan[to.date] ||= {});
  (day[to.meal] ||= []).push(entry);
  save();
}

export function clearDays(dates) {
  for (const d of dates) delete state.plan[d];
  save();
}

// ---------- groceries ----------

const inPantry = (name) => {
  const key = groceryKey(name);
  return state.pantry.some((p) => groceryKey(p) === key);
};

// Adds a recipe's ingredients (scaled) to the list, merging with what's there.
// Returns how many lines were added or merged.
export function addIngredientsToGrocery(recipe, scale = 1) {
  let n = 0;
  for (const ing of recipe.ingredients || []) {
    if (!ing.name || inPantry(ing.name)) continue;
    const key = groceryKey(ing.name);
    let item = state.grocery.find((g) => g.key === key && !g.checked);
    const qty = ing.quantity != null ? ing.quantity * scale : null;
    if (!item) {
      item = { id: uid(), key, name: ing.name, quantity: null, unit: '', extra: [], aisle: ing.aisle || guessAisle(ing.name), checked: false, sources: [] };
      state.grocery.push(item);
    }
    mergeAmount(item, qty, ing.unit);
    if (!item.sources.includes(recipe.title)) item.sources.push(recipe.title);
    n++;
  }
  save();
  return n;
}

export function addGroceryItem(text, parsed) {
  const key = groceryKey(parsed.name || text);
  const existing = state.grocery.find((g) => g.key === key && !g.checked);
  if (existing) {
    mergeAmount(existing, parsed.quantity, parsed.unit);
  } else {
    state.grocery.push({
      id: uid(), key, name: parsed.name || text, quantity: parsed.quantity, unit: canonicalUnit(parsed.unit),
      extra: [], aisle: guessAisle(parsed.name || text), checked: false, sources: [],
    });
  }
  save();
}

export function toggleGrocery(id) {
  const it = state.grocery.find((g) => g.id === id);
  if (it) { it.checked = !it.checked; save(); }
}
export function removeGrocery(id) {
  state.grocery = state.grocery.filter((g) => g.id !== id);
  save();
}
export function clearGrocery(onlyChecked) {
  state.grocery = onlyChecked ? state.grocery.filter((g) => !g.checked) : [];
  save();
}
export function setPantry(list) {
  state.pantry = list;
  save();
}

// ---------- backup ----------

export function exportData() {
  return JSON.stringify(state, null, 2);
}
export function importData(json) {
  const data = JSON.parse(json);
  if (!data || typeof data !== 'object' || !data.recipes) throw new Error('Not a Simmer backup file.');
  state = { ...blank(), ...data };
  save();
}
