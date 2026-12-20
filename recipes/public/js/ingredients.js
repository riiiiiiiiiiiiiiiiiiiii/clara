// Ingredient parsing, scaling, aisle sorting and grocery merging.
// Shared by the browser and the Node server (plain ES module, no deps).

export const AISLES = [
  'Produce',
  'Meat & Seafood',
  'Dairy & Eggs',
  'Bakery',
  'Grains, Pasta & Rice',
  'Canned & Jarred',
  'Condiments & Sauces',
  'Spices & Seasonings',
  'Baking',
  'Oils & Vinegars',
  'Nuts, Seeds & Dried Fruit',
  'Frozen',
  'Beverages',
  'Other',
];

// canonical unit -> { family, factor to base (ml or g), aliases }
const UNIT_DEFS = {
  tsp: { family: 'volume', factor: 4.92892, aliases: ['tsp', 'tsps', 'teaspoon', 'teaspoons', 't'] },
  tbsp: { family: 'volume', factor: 14.7868, aliases: ['tbsp', 'tbsps', 'tbs', 'tbl', 'tablespoon', 'tablespoons', 'T'] },
  'fl oz': { family: 'volume', factor: 29.5735, aliases: ['fl oz', 'fl. oz.', 'fluid ounce', 'fluid ounces'] },
  cup: { family: 'volume', factor: 236.588, aliases: ['cup', 'cups', 'c'] },
  pint: { family: 'volume', factor: 473.176, aliases: ['pint', 'pints', 'pt'] },
  quart: { family: 'volume', factor: 946.353, aliases: ['quart', 'quarts', 'qt'] },
  gallon: { family: 'volume', factor: 3785.41, aliases: ['gallon', 'gallons', 'gal'] },
  ml: { family: 'volume', factor: 1, aliases: ['ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres'] },
  l: { family: 'volume', factor: 1000, aliases: ['l', 'liter', 'liters', 'litre', 'litres'] },
  g: { family: 'weight', factor: 1, aliases: ['g', 'gs', 'gram', 'grams', 'gr'] },
  kg: { family: 'weight', factor: 1000, aliases: ['kg', 'kgs', 'kilogram', 'kilograms'] },
  oz: { family: 'weight', factor: 28.3495, aliases: ['oz', 'ozs', 'ounce', 'ounces'] },
  lb: { family: 'weight', factor: 453.592, aliases: ['lb', 'lbs', 'pound', 'pounds'] },
  clove: { family: 'count', aliases: ['clove', 'cloves'] },
  can: { family: 'count', aliases: ['can', 'cans', 'tin', 'tins'] },
  pinch: { family: 'count', aliases: ['pinch', 'pinches'] },
  dash: { family: 'count', aliases: ['dash', 'dashes'] },
  bunch: { family: 'count', aliases: ['bunch', 'bunches'] },
  slice: { family: 'count', aliases: ['slice', 'slices'] },
  piece: { family: 'count', aliases: ['piece', 'pieces', 'pc', 'pcs'] },
  stick: { family: 'count', aliases: ['stick', 'sticks'] },
  sprig: { family: 'count', aliases: ['sprig', 'sprigs'] },
  handful: { family: 'count', aliases: ['handful', 'handfuls'] },
  package: { family: 'count', aliases: ['package', 'packages', 'pkg', 'packet', 'packets', 'pack', 'packs'] },
  jar: { family: 'count', aliases: ['jar', 'jars'] },
  head: { family: 'count', aliases: ['head', 'heads'] },
  stalk: { family: 'count', aliases: ['stalk', 'stalks'] },
};

const ALIAS_TO_UNIT = new Map();
for (const [unit, def] of Object.entries(UNIT_DEFS)) {
  for (const a of def.aliases) ALIAS_TO_UNIT.set(a === 'T' ? a : a.toLowerCase(), unit);
}

export function canonicalUnit(raw) {
  if (!raw) return '';
  const s = String(raw).trim().replace(/\.$/, '');
  if (s === 'T') return 'tbsp';
  return ALIAS_TO_UNIT.get(s.toLowerCase()) || s.toLowerCase();
}

const UNICODE_FRACTIONS = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5',
  '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};

function normalizeFractions(s) {
  return s.replace(/(\d)?\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (_, whole, frac) =>
    (whole ? whole + ' ' : '') + UNICODE_FRACTIONS[frac]);
}

function parseNumber(token) {
  token = token.trim();
  let m = token.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return +m[1] + +m[2] / +m[3];
  m = token.match(/^(\d+)\/(\d+)$/);
  if (m) return +m[1] / +m[2];
  const n = parseFloat(token.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// "2 1/2 cups flour, sifted" -> { quantity: 2.5, unit: 'cup', name: 'flour', note: 'sifted' }
export function parseIngredient(line) {
  let s = normalizeFractions(String(line || ''))
    .replace(/^[\s•\-*–·▪●◦✓✔️]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const out = { quantity: null, unit: '', name: s, note: '', group: '', aisle: 'Other' };
  if (!s) return out;

  const qtyRe = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?))?\s*/;
  const qm = s.match(qtyRe);
  if (qm) {
    out.quantity = parseNumber(qm[1]);
    s = s.slice(qm[0].length);
    if (qm[2]) out.note = `${qm[1]}–${qm[2]}`;
  } else if (/^(a|an|one)\s/i.test(s)) {
    out.quantity = 1;
    s = s.replace(/^(a|an|one)\s/i, '');
  }

  // "(14 oz) can" style size prefix
  let sizeNote = '';
  const size = s.match(/^\(([^)]+)\)\s*/);
  if (size) { sizeNote = size[1]; s = s.slice(size[0].length); }

  const um = s.match(/^(fl\.? oz\.?|fluid ounces?|[A-Za-z]+\.?)(?=\s|$)/);
  if (um) {
    const candidate = um[1];
    const canon = candidate === 'T' ? 'tbsp' : ALIAS_TO_UNIT.get(candidate.toLowerCase().replace(/\.$/, ''));
    // a lone "t"/"c" only counts as a unit after a number
    if (canon && (candidate.length > 1 || out.quantity != null)) {
      out.unit = canon;
      s = s.slice(um[0].length).trim();
    }
  }
  s = s.replace(/^of\s+/i, '');

  const notes = [];
  if (sizeNote) notes.push(sizeNote);
  const paren = s.match(/\(([^)]*)\)/);
  if (paren) { notes.push(paren[1]); s = s.replace(paren[0], '').replace(/\s+/g, ' ').trim(); }
  const comma = s.indexOf(',');
  if (comma > 0) { notes.push(s.slice(comma + 1).trim()); s = s.slice(0, comma).trim(); }
  if (out.note) notes.unshift(out.note);
  out.note = notes.filter(Boolean).join(', ');
  out.name = s || out.name;
  out.aisle = guessAisle(out.name);
  return out;
}

const AISLE_KEYWORDS = [
  ['Spices & Seasonings', ['salt', 'pepper flakes', 'black pepper', 'peppercorn', 'cumin', 'paprika', 'chili powder', 'chilli powder', 'cayenne', 'turmeric', 'oregano', 'dried thyme', 'dried basil', 'dried parsley', 'dried rosemary', 'cinnamon', 'nutmeg', 'clove', 'cardamom', 'coriander seed', 'garam masala', 'curry powder', 'za\'atar', 'sumac', 'bay lea', 'seasoning', 'allspice', 'red pepper flakes', 'chili flakes', 'chilli flakes', 'five spice', 'msg', 'saffron', 'fennel seed', 'mustard seed', 'smoked paprika', 'italian seasoning', 'onion powder', 'garlic powder']],
  ['Meat & Seafood', ['chicken', 'beef', 'pork', 'lamb', 'turkey', 'bacon', 'sausage', 'chorizo', 'ham', 'steak', 'mince', 'ground meat', 'salmon', 'tuna steak', 'shrimp', 'prawn', 'fish', 'cod', 'tilapia', 'scallop', 'crab', 'lobster', 'mussel', 'clam', 'anchov', 'duck', 'veal', 'brisket', 'thigh', 'breast', 'pancetta', 'prosciutto', 'salami', 'pepperoni']],
  ['Dairy & Eggs', ['milk', 'butter', 'cream', 'cheese', 'parmesan', 'mozzarella', 'cheddar', 'feta', 'ricotta', 'yogurt', 'yoghurt', 'egg', 'sour cream', 'crème', 'creme', 'ghee', 'halloumi', 'mascarpone', 'buttermilk', 'labneh', 'paneer', 'burrata', 'gruyere', 'pecorino']],
  ['Bakery', ['bread', 'baguette', 'bun', 'tortilla', 'pita', 'naan', 'wrap', 'brioche', 'sourdough', 'roll', 'croissant', 'bagel', 'english muffin', 'focaccia', 'ciabatta']],
  ['Grains, Pasta & Rice', ['rice', 'pasta', 'spaghetti', 'penne', 'noodle', 'quinoa', 'couscous', 'oats', 'oat', 'barley', 'bulgur', 'farro', 'linguine', 'fettuccine', 'macaroni', 'rigatoni', 'orzo', 'lasagna', 'ramen', 'udon', 'soba', 'polenta', 'gnocchi', 'breadcrumb', 'panko']],
  ['Canned & Jarred', ['canned', 'tinned', 'beans', 'chickpea', 'lentil', 'tomato paste', 'crushed tomato', 'diced tomato', 'tomato sauce', 'passata', 'coconut milk', 'broth', 'stock', 'olives', 'capers', 'artichoke', 'sun-dried', 'roasted pepper', 'pickle', 'jalapeños jar', 'chipotle']],
  ['Condiments & Sauces', ['soy sauce', 'tamari', 'fish sauce', 'oyster sauce', 'hoisin', 'sriracha', 'hot sauce', 'ketchup', 'mustard', 'mayo', 'mayonnaise', 'worcestershire', 'gochujang', 'miso', 'tahini', 'pesto', 'salsa', 'bbq sauce', 'harissa', 'chili oil', 'chilli oil', 'sambal', 'teriyaki', 'jam', 'peanut butter', 'honey', 'maple syrup', 'agave', 'chili crisp']],
  ['Oils & Vinegars', ['oil', 'vinegar', 'cooking spray']],
  ['Baking', ['flour', 'sugar', 'baking powder', 'baking soda', 'bicarbonate', 'yeast', 'vanilla', 'cocoa', 'chocolate', 'cornstarch', 'corn starch', 'cornflour', 'icing', 'powdered sugar', 'brown sugar', 'molasses', 'gelatin', 'sprinkles', 'condensed milk', 'evaporated milk']],
  ['Nuts, Seeds & Dried Fruit', ['almond', 'walnut', 'pecan', 'cashew', 'pistachio', 'peanut', 'hazelnut', 'pine nut', 'sesame', 'chia', 'flax', 'sunflower seed', 'pumpkin seed', 'raisin', 'date', 'dried', 'cranberr', 'apricot dried', 'coconut flakes', 'shredded coconut']],
  ['Frozen', ['frozen', 'ice cream', 'puff pastry', 'phyllo', 'filo']],
  ['Beverages', ['wine', 'beer', 'juice', 'coffee', 'espresso', 'tea', 'sparkling water', 'soda', 'rum', 'vodka', 'tequila', 'bourbon', 'whiskey', 'sake', 'mirin']],
  ['Produce', ['onion', 'garlic', 'shallot', 'scallion', 'green onion', 'spring onion', 'leek', 'tomato', 'potato', 'sweet potato', 'carrot', 'celery', 'pepper', 'chili', 'chilli', 'jalapeño', 'jalapeno', 'serrano', 'habanero', 'lettuce', 'spinach', 'kale', 'arugula', 'rocket', 'cabbage', 'broccoli', 'cauliflower', 'zucchini', 'courgette', 'eggplant', 'aubergine', 'mushroom', 'cucumber', 'avocado', 'lemon', 'lime', 'orange', 'apple', 'banana', 'berries', 'berry', 'strawberr', 'blueberr', 'raspberr', 'mango', 'pineapple', 'peach', 'pear', 'grape', 'ginger', 'cilantro', 'coriander', 'parsley', 'basil', 'mint', 'dill', 'rosemary', 'thyme', 'sage', 'chive', 'lemongrass', 'corn', 'peas', 'green bean', 'asparagus', 'beet', 'radish', 'squash', 'pumpkin', 'bok choy', 'herbs', 'fennel', 'tomatillo', 'okra', 'sprouts', 'watermelon', 'pomegranate', 'fig', 'plum', 'cherry', 'kiwi', 'melon']],
];

const AISLE_ORDER = [
  'Frozen', 'Canned & Jarred', 'Condiments & Sauces', 'Spices & Seasonings', 'Baking',
  'Meat & Seafood', 'Dairy & Eggs', 'Grains, Pasta & Rice', 'Bakery', 'Oils & Vinegars',
  'Nuts, Seeds & Dried Fruit', 'Produce', 'Beverages',
];
const AISLE_OVERRIDES = [
  [/\b(eggplant|green beans?|lemon juice|lime juice|orange juice|fresh herbs?|bell peppers?)\b/, 'Produce'],
  [/\b(chicken|beef|vegetable|veggie|bone) (broth|stock)\b/, 'Canned & Jarred'],
];
const AISLE_MATCHERS = AISLE_ORDER.map((aisle) => {
  const words = AISLE_KEYWORDS.find((a) => a[0] === aisle)[1];
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return [aisle, new RegExp('\\b(' + esc.join('|') + ')')];
});

export function guessAisle(name) {
  const n = String(name || '').toLowerCase();
  for (const [re, aisle] of AISLE_OVERRIDES) if (re.test(n)) return aisle;
  for (const [aisle, re] of AISLE_MATCHERS) if (re.test(n)) return aisle;
  return 'Other';
}

// ---------- formatting ----------

const NICE_FRACTIONS = [
  [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
  [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'],
];

export function formatQuantity(q, unit = '') {
  if (q == null || !Number.isFinite(q) || q <= 0) return '';
  const metric = ['g', 'kg', 'ml', 'l'].includes(unit);
  if (metric || q >= 20) {
    const r = q >= 100 ? Math.round(q / 5) * 5 : q >= 10 ? Math.round(q) : Math.round(q * 10) / 10;
    return String(r);
  }
  const whole = Math.floor(q);
  const frac = q - whole;
  if (frac < 0.06) return String(whole || (q > 0 ? '⅛' : ''));
  if (frac > 0.94) return String(whole + 1);
  let best = NICE_FRACTIONS[0];
  for (const f of NICE_FRACTIONS) if (Math.abs(f[0] - frac) < Math.abs(best[0] - frac)) best = f;
  return (whole ? whole : '') + best[1];
}

const PLURAL_UNITS = new Set(['cup', 'clove', 'can', 'pinch', 'dash', 'bunch', 'slice', 'piece', 'stick', 'sprig', 'handful', 'package', 'jar', 'head', 'stalk', 'pint', 'quart', 'gallon']);

export function formatUnit(unit, q) {
  if (!unit) return '';
  if (q != null && q > 1 && PLURAL_UNITS.has(unit)) {
    if (unit === 'pinch' || unit === 'dash' || unit === 'bunch') return unit + 'es';
    return unit + 's';
  }
  return unit;
}

export function formatIngredient(ing, scale = 1) {
  const q = ing.quantity != null ? ing.quantity * scale : null;
  const qty = formatQuantity(q, ing.unit);
  const unit = formatUnit(ing.unit, q);
  return { amount: [qty, unit].filter(Boolean).join(' '), name: ing.name, note: ing.note || '' };
}

// ---------- grocery merging ----------

function singular(name) {
  let n = String(name || '').toLowerCase().trim()
    .replace(/\b(fresh|large|small|medium|chopped|minced|diced|sliced|finely|roughly|thinly|grated|peeled)\b/g, '')
    .replace(/\s+/g, ' ').trim();
  if (n.endsWith('oes')) n = n.slice(0, -2);
  else if (n.endsWith('ies')) n = n.slice(0, -3) + 'y';
  else if (n.endsWith('s') && !n.endsWith('ss')) n = n.slice(0, -1);
  return n;
}

export function groceryKey(name) {
  return singular(name);
}

// Add qty+unit into an existing grocery item; returns true if merged.
export function mergeAmount(item, quantity, unit) {
  const u = canonicalUnit(unit);
  if (quantity == null) return true; // "salt to taste" just joins the item
  if (item.quantity == null) {
    item.quantity = quantity; item.unit = u; return true;
  }
  if (item.unit === u) { item.quantity += quantity; return true; }
  const a = UNIT_DEFS[item.unit], b = UNIT_DEFS[u];
  if (a && b && a.family === b.family && a.factor && b.factor) {
    item.quantity += (quantity * b.factor) / a.factor;
    return true;
  }
  item.extra = item.extra || [];
  const existing = item.extra.find((e) => e.unit === u);
  if (existing) existing.quantity += quantity;
  else item.extra.push({ quantity, unit: u });
  return true;
}

// Tidy a quantity like 18 tsp -> 6 tbsp, 16 tbsp -> 1 cup.
export function tidyAmount(quantity, unit) {
  if (quantity == null) return { quantity, unit };
  if (unit === 'tsp' && quantity >= 3) return tidyAmount(quantity / 3, 'tbsp');
  if (unit === 'tbsp' && quantity >= 8) return tidyAmount(quantity / 16, 'cup');
  if (unit === 'g' && quantity >= 1000) return { quantity: quantity / 1000, unit: 'kg' };
  if (unit === 'ml' && quantity >= 1000) return { quantity: quantity / 1000, unit: 'l' };
  if (unit === 'oz' && quantity >= 16) return { quantity: quantity / 16, unit: 'lb' };
  return { quantity, unit };
}
