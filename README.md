# Merch Inventory

A web app for recording anime and game merchandise: what you own, where it is stored, and what you paid for it.

**Try it:** https://aurorazurary.github.io/merch-inventory/

Everything you record stays in your own browser on your own device. Nothing is uploaded, so there is no account to make, and data does not move between devices on its own yet (use Settings → Backup to move it).

## What it does

- **Items** with a photo, series, character, type of goods and notes. Search and filter by type or series.
- **In-app camera** that takes many shots in a row. Photos are kept inside the app, not in your phone's photo album, and each shot becomes an unsorted item to fill in later.
- **Boxes and places** inside each other (Home › Shelf › Box 3). Moving a box moves everything in it.
- **Prices in any currency**, marked as estimates when you don't remember, with an exact date or a "not sure" date range.
- **Bundles**: things bought together share one total, and each item shows a suggested average (weights let one item count for more).
- **Spent page**: one total in the currency of your choice, converted at the exchange rate on the day you bought each item (or the average over the range). Rates come from [Frankfurter](https://frankfurter.dev).
- **Your own look**: dots, plain paper, or your own pictures as the background pattern or the mascot. "Keep main object" cuts the main thing out of a picture, on your device, using the [RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) model through [Transformers.js](https://huggingface.co/docs/transformers.js).

The camera needs https (or localhost). Smart select downloads its model the first time it's used, and is much faster in browsers with WebGPU.

## Run it locally

```sh
npm install
npm run dev
```

Then open http://localhost:5183.

## Built with

React, TypeScript, Vite and IndexedDB. Pushing to `main` builds the site and publishes it to GitHub Pages.

## Licences

The RMBG-1.4 model is free for personal, non-commercial use only (see its model card). No licence has been chosen for this code yet.
