# Merch Inventory

A web app for recording anime and game merchandise: what you own, where it is stored, and what you paid for it.

**Try it:** https://aurorazurary.github.io/merch-inventory/

Everything you record is kept in your own browser. Sign in under **Settings → Cloud** to sync items, boxes and photos between your devices (Supabase; each account only sees its own data). Without signing in nothing is uploaded.

## What it does

- **Items** with a photo, series, character, type of goods and notes. Search and filter by type or series.
- **In-app camera** that takes many shots in a row. Photos are kept inside the app, not in your phone's photo album, and each shot becomes an unsorted item to fill in later.
- **Quick filling-in**: what it is, which series and which character are one-tap chips (your recent ones first); price, where it goes and the rest fold away until you need them. **Save & next** walks through a whole batch of new photos.
- **Boxes and places** inside each other (Home › Shelf › Box 3). Moving a box moves everything in it.
- **Prices in any currency**, marked as estimates when you don't remember, with an exact date or a "not sure" date range.
- **Bundles**: things bought together share one total, and each item shows a suggested average (weights let one item count for more).
- **Spent page**: one total in the currency of your choice, converted at the exchange rate on the day you bought each item (or the average over the range). Rates come from [Frankfurter](https://frankfurter.dev).
- **Your own look**: dots, plain paper, or your own pictures as the background pattern or the mascot. "Keep main object" cuts the main thing out of a picture, on your device, using the [RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) model through [Transformers.js](https://huggingface.co/docs/transformers.js).

## Sorting with AI (mass sorting)

Lay a batch of goods out, take one photo, and let a vision model find and label each item:

1. **Items → Sort with AI → Export** saves the unsorted photos as `merch-sort-batch-….json`.
2. On a laptop, in this folder: `python tools/sort_with_soclaas.py merch-sort-batch-….json`
   It sends each photo to an OpenAI-style vision API (by default the NUS SoC gateway with `qwen3-vl:32b`; set `SOCLAAS_API_KEY`, or pass `--env path/to/.env`) and writes `merch-sort-results-….json`. No packages needed beyond Python 3.9+.
3. **Sort with AI → Import results.** Photos with several items are cut into one item each.
4. **Review** shows every suggestion as an editable card. The model's sure ones are ticked; fix the rest, set one series for many at once, and confirm them together.

The script runs on a laptop because the gateway can't be called from a web page.

**Signed in to the cloud?** Skip the files: `python tools/sort_with_soclaas.py --cloud` reads the unsorted photos from the cloud and sends results back, and **Review** appears in the app after its next sync. It needs `tools/.env` with the app's Supabase URL, publishable key and your account's email and password (git ignores this file). `python tools/cloud.py pull --photos DIR` / `push results.json` do the two halves on their own, e.g. for sorting by hand or in a chat.

The camera needs https (or localhost). Smart select downloads its model the first time it's used, and is much faster in browsers with WebGPU.

## Run it locally

```sh
npm install
npm run dev
```

Then open http://localhost:5183.

## Built with

React, TypeScript, Vite, IndexedDB and Supabase (schema in `supabase/schema.sql`). Pushing to `main` builds the site and publishes it to GitHub Pages.

## Licences

The RMBG-1.4 model is free for personal, non-commercial use only (see its model card). No licence has been chosen for this code yet.
