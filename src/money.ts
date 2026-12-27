import { kvGet, kvSet } from './store';
import type { Container, DateRange, Item, State } from './types';
import { t } from './i18n';

export interface Cost {
  amount: number;
  currency: string;
  estimated: boolean;
  /** Suggested average share of a bundle, not a fixed price. */
  shared: boolean;
  bundleSize: number;
  date: DateRange | null;
}

export function itemCost(item: Item, s: Pick<State, 'items' | 'bundles'>): Cost | null {
  if (item.bundleId) {
    const b = s.bundles.find((x) => x.id === item.bundleId);
    if (b) {
      const members = s.items.filter((i) => i.bundleId === b.id);
      const sum = members.reduce((a, i) => a + (i.bundleWeight || 1), 0) || 1;
      return {
        amount: (b.total * (item.bundleWeight || 1)) / sum,
        currency: b.currency,
        estimated: b.estimated,
        shared: true,
        bundleSize: members.length,
        date: b.date ?? item.date,
      };
    }
  }
  if (item.price) return { ...item.price, shared: false, bundleSize: 1, date: item.date };
  return null;
}

export function fmt(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: amount >= 1000 ? 0 : 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function fmtDate(d: DateRange | null): string {
  if (!d) return '';
  return d.from === d.to ? d.from : `${d.from} – ${d.to}`;
}

// ---------- exchange rates: rate on the purchase date; average over the range when unsure ----------
const API = 'https://api.frankfurter.dev/v1';
const inflight = new Map<string, Promise<Rate | null>>();
export interface Rate {
  rate: number;
  /** True when the rate is an average over a date range, or today's rate because no date was given. */
  approx: boolean;
}

async function fetchRate(from: string, to: string, date: DateRange | null): Promise<Rate | null> {
  const today = new Date().toISOString().slice(0, 10);
  const q = `?base=${from}&symbols=${to}`;
  if (!date || date.from > today) {
    const j = await (await fetch(`${API}/latest${q}`)).json();
    return j.rates?.[to] ? { rate: j.rates[to], approx: true } : null;
  }
  if (date.from === date.to) {
    const j = await (await fetch(`${API}/${date.from}${q}`)).json();
    return j.rates?.[to] ? { rate: j.rates[to], approx: false } : null;
  }
  const end = date.to > today ? today : date.to;
  const j = await (await fetch(`${API}/${date.from}..${end}${q}`)).json();
  const vals = Object.values((j.rates ?? {}) as Record<string, Record<string, number>>).map((r) => r[to]).filter(Boolean);
  if (!vals.length) return null;
  return { rate: vals.reduce((a, b) => a + b, 0) / vals.length, approx: true };
}

export function getRate(from: string, to: string, date: DateRange | null): Promise<Rate | null> {
  if (from === to) return Promise.resolve({ rate: 1, approx: false });
  const key = `rate:${from}:${to}:${date ? `${date.from}:${date.to}` : 'latest'}`;
  let p = inflight.get(key);
  if (!p) {
    p = (async () => {
      // Past rates never change, so they are cached for good. "Latest" is only kept for this session.
      const cached = date ? await kvGet<Rate>(key) : undefined;
      if (cached) return cached;
      try {
        const r = await fetchRate(from, to, date);
        if (r && date) await kvSet(key, r);
        return r;
      } catch {
        inflight.delete(key);
        return null;
      }
    })();
    inflight.set(key, p);
  }
  return p;
}

// ---------- containers ----------
export function containerPath(id: string | null, containers: Container[]): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur = containers.find((c) => c.id === id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name || t('Unnamed'));
    cur = containers.find((c) => c.id === cur!.parentId);
  }
  return parts.join(' › ');
}

/** The container itself plus everything nested inside it. */
export function descendants(id: string, containers: Container[]): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of containers) {
      if (c.parentId && out.has(c.parentId) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}
