import { useEffect } from 'react';
import { photoUrl, useStore } from './store';
import type { Look } from './types';

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = url;
  });

/** Draws my cut-out pictures into one repeating tile: two staggered rows, like the polka dots. */
async function buildTile(look: Look): Promise<{ url: string; w: number; h: number } | null> {
  const imgs: HTMLImageElement[] = [];
  for (const id of look.stickers) {
    const url = await photoUrl(id);
    if (url) imgs.push(await loadImage(url).catch(() => null as never));
  }
  const pics = imgs.filter(Boolean);
  if (!pics.length) return null;
  const n = pics.length;
  const cell = Math.round(look.size * 1.9);
  const w = n * cell;
  const h = 2 * cell;
  const k = 2; // draw at 2x so stickers stay crisp on phone screens
  const canvas = document.createElement('canvas');
  canvas.width = w * k;
  canvas.height = h * k;
  const c = canvas.getContext('2d')!;
  c.scale(k, k);
  c.globalAlpha = look.strength;
  const draw = (img: HTMLImageElement, cx: number, cy: number) => {
    const f = look.size / Math.max(img.naturalWidth, img.naturalHeight);
    const iw = img.naturalWidth * f;
    const ih = img.naturalHeight * f;
    c.drawImage(img, cx - iw / 2, cy - ih / 2, iw, ih);
  };
  for (let i = 0; i < n; i++) {
    draw(pics[i], i * cell + cell / 2, cell / 2);
    const second = pics[(i + Math.ceil(n / 2)) % n];
    const x = i * cell + cell; // half a cell across, so the rows are staggered
    draw(second, x, cell * 1.5);
    if (x + look.size / 2 > w) draw(second, x - w, cell * 1.5); // wrap around the tile edge
  }
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  return blob ? { url: URL.createObjectURL(blob), w, h } : null;
}

/** Applies the chosen background to the whole app through CSS variables. */
export function useApplyLook() {
  const { look } = useStore().settings;
  const key = look.stickers.join(',');
  useEffect(() => {
    const root = document.documentElement.style;
    let on = true;
    let url: string | undefined;
    document.documentElement.dataset.paper = look.pattern === 'stickers' && look.stickers.length ? 'stickers' : look.pattern === 'dots' ? 'dots' : 'none';
    if (look.pattern === 'dots') {
      root.removeProperty('--paper-image');
      root.removeProperty('--paper-size');
    } else if (look.pattern === 'none' || !look.stickers.length) {
      root.setProperty('--paper-image', 'none');
    } else {
      buildTile(look).then((t) => {
        if (!t) return;
        if (!on) return URL.revokeObjectURL(t.url);
        url = t.url;
        root.setProperty('--paper-image', `url(${t.url})`);
        root.setProperty('--paper-size', `${t.w}px ${t.h}px`);
      });
    }
    return () => {
      on = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [look.pattern, key, look.size, look.strength]);
}
