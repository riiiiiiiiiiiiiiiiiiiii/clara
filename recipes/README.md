# Simmer — recipes, meal plans & groceries

A recipe-box web app in the spirit of Crouton:

- **Import from anywhere** — paste a link to a recipe site, an Instagram post or reel, a TikTok or YouTube video, paste caption text, or upload screenshots. Each becomes a clean recipe with clear ingredients (amount · name · prep note) and short, step-by-step instructions with built-in timers.
- **Automatic tags** — flavor (🌶️ spicy, sweet, tangy, smoky, umami, herby, garlicky, creamy…), diet (vegetarian, vegan, gluten-free, dairy-free…), meal type and style, plus a 0–3 spice meter. Filter your library by any tag.
- **AI recipe assistant** — open any recipe and ask questions ("what can I use instead of fish sauce?") or ask for changes ("make it spicier", "vegan", "for 2", "no oven"). Claude rewrites the full recipe, shows what changed, and you apply it with one tap. You can always revert to the original.
- **Weekly meal plan** — breakfast / lunch / dinner / snack for each day; drag meals between days; set servings per meal.
- **Smart grocery list** — add a recipe or a whole week; ingredients are scaled, merged (2 tbsp + 1 tsp soy sauce → one line), sorted by supermarket aisle, and pantry staples are skipped. Check off, copy or share.
- **Cook mode** — full-screen, one step at a time, with the ingredients for that step and timers; keeps the screen awake.
- Servings scaler, edit everything, JSON backup/restore. Works on phone and desktop. Data is stored in your browser.

## Run it

Requires Node 18+.

```bash
cd recipes
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # or run `ant auth login` once
npm start                              # http://localhost:3000
```

Without an API key the app still works: recipe sites with structured data import fully, pasted text is parsed with simple rules, and tags come from a keyword tagger. The key turns on Instagram/TikTok caption understanding, screenshot reading, the recipe assistant and smarter tags.

Settings (environment variables): `PORT` (default 3000), `CLAUDE_MODEL` (default `claude-opus-5-5`).

## Use it on your phone

1. Start the server on your computer (above). It prints a line like `On your phone (same Wi-Fi): http://192.168.1.23:3000`.
2. With your phone on the same Wi-Fi, open that address in Safari or Chrome.
3. Add it to your home screen (Safari: Share → Add to Home Screen; Chrome: ⋮ → Add to Home screen) so it opens like an app.

If the page won't load, allow Node through your computer's firewall (macOS asks the first time; on Windows allow it for private networks).
Each device keeps its own recipes in its browser, so use Backup → Export/Restore to move them between devices.
Over plain http the phone can't keep the screen awake in cook mode or show the Share button; both work when the app is hosted with https.

## Notes

- **Instagram**: the server reads the post's public embed page to get the caption (and sends the post image to Claude, since many recipes are written on the image). Private posts, or posts Instagram refuses to serve, can't be fetched — copy the caption into "Paste text" or upload screenshots instead. Recipes that are only spoken in a video can't be read from the link.
- AI requests use structured outputs so the server always gets a valid recipe back, with server-side refusal fallbacks enabled.

## Layout

```
server.js              HTTP server: static files + /api/import, /api/chat, /api/status
lib/scrape.js          fetching pages, JSON-LD recipes, Instagram/TikTok/YouTube captions, text parsing
lib/ai.js              Claude extraction + recipe chat (Zod schemas)
public/js/app.js       the single-page app (library, recipe, cook mode, chat, plan, groceries)
public/js/store.js     localStorage data layer
public/js/ingredients.js  ingredient parsing, units, scaling, aisles, merging (shared with server)
public/js/tags.js      tag vocabulary + keyword tagger (shared with server)
```
