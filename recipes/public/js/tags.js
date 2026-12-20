// Tag vocabulary and a keyword-based tagger.
// Claude picks tags from the same vocabulary when the AI is on; this tagger is
// the fallback (and a second opinion) when it is not.

export const TAG_GROUPS = {
  Flavor: ['spicy', 'sweet', 'savory', 'tangy', 'smoky', 'umami', 'herby', 'citrusy', 'garlicky', 'cheesy', 'creamy', 'nutty', 'fresh', 'rich', 'bitter'],
  Diet: ['vegetarian', 'vegan', 'gluten-free', 'dairy-free', 'high-protein', 'low-carb'],
  Meal: ['breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'drink', 'side', 'salad', 'soup', 'baking'],
  Style: ['quick', 'one-pot', 'meal-prep', 'comfort', 'healthy', 'kid-friendly', 'party'],
};

export const ALL_TAGS = Object.values(TAG_GROUPS).flat();

export const TAG_EMOJI = {
  spicy: '🌶️', sweet: '🍯', savory: '🧂', tangy: '🍋', smoky: '🔥', umami: '🍄', herby: '🌿',
  citrusy: '🍊', garlicky: '🧄', cheesy: '🧀', creamy: '🥛', nutty: '🥜', fresh: '🥒', rich: '🧈', bitter: '☕',
  vegetarian: '🥕', vegan: '🌱', 'gluten-free': '🚫🌾', 'dairy-free': '🚫🥛', 'high-protein': '💪', 'low-carb': '🥩',
  breakfast: '🍳', lunch: '🥪', dinner: '🍽️', snack: '🍿', dessert: '🍰', drink: '🥤', side: '🥗', salad: '🥗', soup: '🍲', baking: '🧁',
  quick: '⚡', 'one-pot': '🫕', 'meal-prep': '📦', comfort: '🛋️', healthy: '💚', 'kid-friendly': '🧒', party: '🎉',
};

const has = (text, words) => words.some((w) => new RegExp(`\\b${w}`, 'i').test(text));

const MEAT = ['chicken', 'beef', 'pork', 'lamb', 'turkey', 'bacon', 'sausage', 'chorizo', 'ham\\b', 'steak', 'salmon', 'tuna', 'shrimp', 'prawn', 'fish\\b', 'cod\\b', 'anchov', 'duck', 'veal', 'pancetta', 'prosciutto', 'salami', 'pepperoni', 'crab', 'lobster', 'scallop', 'mussel', 'clam', 'fish sauce', 'oyster sauce', 'gelatin', 'mince'];
const ANIMAL = ['egg', 'milk', 'butter\\b', 'cream', 'cheese', 'parmesan', 'mozzarella', 'feta', 'yogurt', 'yoghurt', 'honey', 'ghee', 'ricotta', 'mayo'];
const GLUTEN = ['flour', 'bread', 'pasta', 'spaghetti', 'noodle', 'couscous', 'barley', 'bulgur', 'farro', 'tortilla', 'pita', 'naan', 'breadcrumb', 'panko', 'soy sauce', 'beer', 'cracker', 'biscuit', 'wheat', 'semolina', 'orzo', 'penne', 'linguine', 'lasagna', 'gnocchi', 'udon', 'ramen', 'brioche', 'bun', 'rigatoni', 'fusilli', 'farfalle', 'macaroni', 'fettuccine', 'tagliatelle', 'pappardelle', 'ziti', 'rotini', 'spaghetti', 'bucatini', 'ravioli', 'tortellini', 'dumpling wrapper', 'wonton', 'pastry', 'pizza dough', 'seitan', 'malt'];
const DAIRY = ['milk', 'butter\\b', 'cream', 'cheese', 'parmesan', 'mozzarella', 'feta', 'yogurt', 'yoghurt', 'ghee', 'ricotta', 'mascarpone', 'halloumi', 'paneer', 'buttermilk', 'pecorino', 'gruyere', 'burrata'];

// Returns { tags, spice_level }
export function autoTag(recipe) {
  const ingText = (recipe.ingredients || []).map((i) => `${i.name} ${i.note || ''}`).join(' | ').toLowerCase();
  const ingNames = (recipe.ingredients || []).map((i) => i.name).join(' | ').toLowerCase();
  const all = `${recipe.title || ''} ${recipe.description || ''} ${ingText} ${(recipe.steps || []).map((s) => s.text).join(' ')}`.toLowerCase();
  const tags = new Set();

  // spice: count heat sources, weighted
  let heat = 0;
  const heatWords = [
    ['habanero', 3], ['scotch bonnet', 3], ['ghost pepper', 3], ['thai chil', 2], ['bird.?s eye', 2],
    ['cayenne', 2], ['chipotle', 1.5], ['jalape', 1.5], ['serrano', 2], ['sriracha', 1.5], ['gochujang', 1.5],
    ['gochugaru', 1.5], ['harissa', 1.5], ['sambal', 1.5], ['chil(l)?i (oil|crisp|flakes|powder|paste|sauce)', 1.5],
    ['red pepper flakes', 1], ['hot sauce', 1.5], ['crushed red pepper', 1], ['fresh chil', 1.5], ['chil(l)?i(es)?\\b', 1],
    ['peri.?peri', 2], ['buffalo sauce', 1.5], ['wasabi', 1], ['horseradish', 0.5], ['curry paste', 1], ['spicy', 1.5], ['szechuan|sichuan', 1.5],
  ];
  for (const [w, weight] of heatWords) if (new RegExp(w, 'i').test(all)) heat += weight;
  const spice_level = heat >= 4 ? 3 : heat >= 2 ? 2 : heat > 0 ? 1 : 0;
  if (spice_level >= 1) tags.add('spicy');

  const sugary = (all.match(/\b(sugar|honey|maple|caramel|chocolate|syrup|agave|jam|condensed milk|molasses)\b/g) || []).length;
  if (sugary >= 2 || /\b(cake|cookie|brownie|pie|tart|pudding|ice cream|frosting|muffin|dessert)\b/.test(all)) tags.add('sweet');
  if (has(all, ['lemon', 'lime', 'orange zest', 'orange juice', 'yuzu', 'grapefruit', 'zest'])) tags.add('citrusy');
  if (has(all, ['vinegar', 'lemon juice', 'lime juice', 'pickle', 'tamarind', 'sumac', 'sour cream', 'kimchi', 'yogurt', 'capers', 'buttermilk'])) tags.add('tangy');
  if (has(all, ['smoked', 'smoky', 'chipotle', 'liquid smoke', 'bacon', 'grill', 'charred', 'bbq', 'barbecue'])) tags.add('smoky');
  if (has(all, ['soy sauce', 'miso', 'fish sauce', 'parmesan', 'mushroom', 'anchov', 'tomato paste', 'worcestershire', 'msg', 'oyster sauce', 'dashi', 'nutritional yeast', 'tamari', 'seaweed', 'nori'])) tags.add('umami');
  if (has(all, ['basil', 'cilantro', 'parsley', 'mint', 'dill', 'rosemary', 'thyme', 'oregano', 'sage', 'chive', 'tarragon', 'pesto', 'chimichurri'])) tags.add('herby');
  const garlicCount = (ingNames.match(/garlic/g) || []).length;
  const garlicQty = (recipe.ingredients || []).filter((i) => /garlic/i.test(i.name)).reduce((s, i) => s + (i.quantity || 1), 0);
  if (garlicCount && (garlicQty >= 4 || /garlic/i.test(recipe.title || ''))) tags.add('garlicky');
  if ((ingNames.match(/cheese|parmesan|mozzarella|cheddar|feta|ricotta|gruyere|pecorino|halloumi|burrata|paneer/g) || []).length >= 1 && /chees|parm|mozz|cheddar|mac/.test(`${recipe.title} ${ingNames}`)) tags.add('cheesy');
  if (has(all, ['cream', 'coconut milk', 'mascarpone', 'cream cheese', 'creamy', 'tahini'])) tags.add('creamy');
  if (has(all, ['almond', 'walnut', 'pecan', 'cashew', 'pistachio', 'peanut', 'hazelnut', 'pine nut', 'tahini', 'sesame'])) tags.add('nutty');
  if (has(all, ['cucumber', 'salad', 'fresh herbs', 'raw', 'slaw', 'salsa', 'ceviche', 'mint', 'radish'])) tags.add('fresh');
  if (has(all, ['heavy cream', 'double cream', 'butter', 'braise', 'short rib', 'confit', 'gravy', 'pork belly'])) tags.add('rich');
  if (!tags.has('sweet') && (has(all, ['salt', 'soy sauce', 'stock', 'broth', 'onion', 'garlic']))) tags.add('savory');

  const hasMeat = MEAT.some((w) => new RegExp(`\\b${w}`, 'i').test(ingNames));
  if (!hasMeat && recipe.ingredients?.length) {
    tags.add('vegetarian');
    if (!ANIMAL.some((w) => new RegExp(`\\b${w}`, 'i').test(ingNames.replace(/(peanut|almond|oat|soy|coconut|cashew|nut) (butter|milk|cream|yogurt)/g, '')))) tags.add('vegan');
  }
  if (recipe.ingredients?.length && !GLUTEN.some((w) => new RegExp(`\\b${w}`, 'i').test(ingNames.replace(/gluten.free \w+/g, '').replace(/(rice|almond|coconut|chickpea|oat) (flour|noodle)/g, '')))) tags.add('gluten-free');
  if (recipe.ingredients?.length && !DAIRY.some((w) => new RegExp(`\\b${w}`, 'i').test(ingNames.replace(/(peanut|almond|oat|soy|coconut|cashew|nut|apple) (butter|milk|cream|yogurt|cheese)/g, '').replace(/cream of tartar|butternut|butter bean/g, '')))) tags.add('dairy-free');

  const title = `${recipe.title || ''}`.toLowerCase();
  if (/\b(pancake|waffle|oatmeal|porridge|granola|omelet|omelette|frittata|french toast|breakfast|smoothie bowl|scrambl)/.test(title)) tags.add('breakfast');
  if (/\b(cake|cookie|brownie|pie|tart|pudding|ice cream|cheesecake|mousse|crumble|dessert|truffle|blondie)/.test(title)) tags.add('dessert');
  if (/\b(soup|stew|chowder|bisque|broth|ramen|pho)\b/.test(title)) tags.add('soup');
  if (/\bsalad\b/.test(title)) tags.add('salad');
  if (/\b(smoothie|lemonade|cocktail|latte|juice|tea|margarita|spritz)\b/.test(title)) tags.add('drink');
  if (/\b(bread|muffin|scone|loaf|focaccia|biscuit|cookie|cake)/.test(title)) tags.add('baking');
  if (/\b(one.pot|one.pan|sheet.pan|skillet)\b/.test(all)) tags.add('one-pot');
  if (recipe.total_minutes && recipe.total_minutes <= 30) tags.add('quick');
  if (!['breakfast', 'dessert', 'drink', 'snack'].some((t) => tags.has(t)) && hasMeat) tags.add('dinner');

  return { tags: [...tags].filter((t) => ALL_TAGS.includes(t)), spice_level };
}

export function spiceLabel(level) {
  return ['Not spicy', 'Mild', 'Medium', 'Hot'][Math.max(0, Math.min(3, level || 0))];
}
