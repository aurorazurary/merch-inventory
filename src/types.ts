/** Dates are ISO yyyy-mm-dd. An exact date has from === to. */
export interface DateRange {
  from: string;
  to: string;
}

export interface Price {
  amount: number;
  currency: string;
  estimated: boolean;
}

/** Every synced record carries updatedAt (+ deletedAt tombstone) so a cloud backend can merge later. */
interface Synced {
  id: string;
  updatedAt: number;
  deletedAt?: number;
}

/** What the sorting model thinks an item is, waiting for me to confirm or fix it in the review grid. */
export interface Suggestion {
  name: string;
  series: string;
  character: string;
  pokemon: string;
  /** Name of an existing type, or of a type the model proposes when newType is true. */
  typeName: string;
  newType: boolean;
  /** 0 to 1. */
  confidence: number;
  model: string;
  at: number;
}

/** Raw sorter output written through the cloud; the app turns it into suggestions (and cut-outs) when it arrives. */
export interface SortResult {
  model: string;
  /** Degrees the whole photo is turned clockwise first; the boxes are on the turned photo. */
  turn?: number;
  objects: { box: [number, number, number, number]; name: string; series: string; character: string; pokemon: string; type: string; newType: boolean; confidence: number; turn?: number }[];
  error?: string;
  at: number;
}

export interface Item extends Synced {
  suggestion?: Suggestion | null;
  sortResult?: SortResult | null;
  name: string;
  series: string;
  character: string;
  /** Pokémon name, if any. #23 Rotom Phone Dex sorts the shared items by this field. */
  pokemon: string;
  typeId: string | null;
  /** The cover photo, shown on cards. */
  photoId: string | null;
  /** More photos of the same item (the cover isn't repeated here). */
  photos?: string[];
  containerId: string | null;
  notes: string;
  price: Price | null;
  bundleId: string | null;
  bundleWeight: number;
  /** Purchase date (or range when unsure). */
  date: DateRange | null;
  source: string;
  place: string;
  country: string;
  createdAt: number;
}

export interface Container extends Synced {
  name: string;
  parentId: string | null;
  photoId: string | null;
  notes: string;
}

export interface GoodsType extends Synced {
  name: string;
  group: string;
  custom: boolean;
}

export interface Bundle extends Synced {
  name: string;
  total: number;
  currency: string;
  estimated: boolean;
  date: DateRange | null;
}

/** How the paper behind everything looks, and my own pictures used as decoration. */
export interface Look {
  pattern: 'dots' | 'none' | 'stickers';
  /** Left from the removed "My pictures" background; no longer used. */
  stickers: string[];
  /** Sticker size in px. */
  size: number;
  /** 0.1 (faint) to 1 (full colour). */
  strength: number;
  /** No longer used. */
  mascotId: string | null;
}

export interface Settings {
  /** UI language; unset follows the phone. */
  lang?: 'en' | 'zh';
  totalCurrency: string;
  helpSeen: Record<string, boolean>;
  look: Look;
  /** Smallest card width in the Items grid (px); pinch to change. */
  gridSize: number;
}

export interface State {
  ready: boolean;
  items: Item[];
  containers: Container[];
  types: GoodsType[];
  bundles: Bundle[];
  settings: Settings;
}

export const SOURCES = [
  'Shopping platform',
  'Shop (new)',
  'Shop (second-hand)',
  'Gift from a friend',
  'Blind box / blind bag',
  'Kuji (一番くじ) prize',
  'Gacha',
  'Event',
  'Trade',
];

/** Currencies the rates API (Frankfurter, ECB data) can convert. */
export const CURRENCIES = [
  'JPY', 'CNY', 'SGD', 'USD', 'HKD', 'KRW', 'EUR', 'GBP', 'MYR', 'THB', 'AUD', 'CAD', 'CHF', 'IDR', 'INR',
  'NZD', 'PHP', 'BRL', 'CZK', 'DKK', 'HUF', 'ILS', 'ISK', 'MXN', 'NOK', 'PLN', 'RON', 'SEK', 'TRY', 'ZAR',
];
