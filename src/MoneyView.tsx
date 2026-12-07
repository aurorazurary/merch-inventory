import { useEffect, useState } from 'react';
import { fmt, getRate, itemCost, type Cost } from './money';
import { useStore } from './store';
import type { Item } from './types';
import { Help, Mascot, typeColor } from './ui';

interface Row {
  item: Item;
  cost: Cost;
  converted: number | null;
  approx: boolean;
}

function groupSum(rows: Row[], key: (r: Row) => string): [string, number, number][] {
  const m = new Map<string, [number, number]>();
  for (const r of rows) {
    if (r.converted == null) continue;
    const k = key(r) || 'Not set';
    const v = m.get(k) ?? [0, 0];
    m.set(k, [v[0] + r.converted, v[1] + 1]);
  }
  return [...m].map(([k, v]) => [k, v[0], v[1]] as [string, number, number]).sort((a, b) => b[1] - a[1]);
}

export function MoneyView() {
  const s = useStore();
  const cur = s.settings.totalCurrency;
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let on = true;
    const priced = s.items.map((item) => ({ item, cost: itemCost(item, s) })).filter((x): x is { item: Item; cost: Cost } => !!x.cost);
    Promise.all(
      priced.map(async ({ item, cost }) => {
        const r = await getRate(cost.currency, cur, cost.date);
        return { item, cost, converted: r ? cost.amount * r.rate : null, approx: r?.approx ?? false };
      }),
    ).then((x) => on && setRows(x));
    return () => {
      on = false;
    };
  }, [s.items, s.bundles, cur]);

  if (!rows) return <div className="view"><p className="muted pad">Adding things up…</p></div>;

  const ok = rows.filter((r) => r.converted != null);
  const total = ok.reduce((a, r) => a + r.converted!, 0);
  const est = ok.filter((r) => r.cost.estimated || r.cost.shared).reduce((a, r) => a + r.converted!, 0);
  const approx = ok.filter((r) => r.approx).reduce((a, r) => a + r.converted!, 0);
  const failed = rows.filter((r) => r.converted == null);
  const paid = new Map<string, number>();
  for (const r of rows) paid.set(r.cost.currency, (paid.get(r.cost.currency) ?? 0) + r.cost.amount);
  const typeName = (id: string | null) => s.types.find((t) => t.id === id)?.name ?? '';
  const pct = (x: number) => (total ? Math.round((x / total) * 100) : 0);

  return (
    <div className="view">
      <header className="view-head">
        <h1>What I've spent</h1>
      </header>
      <Help id="money">
        Each price stays in the currency you paid in. The total converts every item at the exchange rate on the day you bought it (or the average over the
        range, if you weren't sure).
      </Help>

      <div className="card total">
        <div className="row">
          <div className="grow">
            <div className="muted">Total, in {cur}</div>
            <div className="total-num">{fmt(total, cur)}</div>
          </div>
          <Mascot />
        </div>
        <div className="muted">
          {rows.length} of {s.items.length} items have a price
        </div>
        {est > 0 && (
          <div className="flag-line">
            <span className="dot" /> {fmt(est, cur)} ({pct(est)}%) is estimated or a bundle average
          </div>
        )}
        {approx > 0 && (
          <div className="flag-line">
            <span className="dot" /> {fmt(approx, cur)} ({pct(approx)}%) uses an approximate rate (date range or no date)
          </div>
        )}
        {failed.length > 0 && <div className="flag-line">{failed.length} item(s) couldn't be converted (offline, or no rate for that currency) and are left out.</div>}
      </div>

      {rows.length > 0 && (
        <div className="breakdowns">
          <Breakdown title="Paid in each currency" rows={[...paid].sort().map(([c, v]) => [c, fmt(v, c), ''])} />
          <Breakdown title="By type" rows={groupSum(rows, (r) => typeName(r.item.typeId)).map(([k, v, n]) => [k, fmt(v, cur), `${n}`, typeColor(s.types.find((t) => t.name === k)?.id)])} />
          <Breakdown title="By series" rows={groupSum(rows, (r) => r.item.series).map(([k, v, n]) => [k, fmt(v, cur), `${n}`])} />
          <Breakdown title="By source" rows={groupSum(rows, (r) => r.item.source).map(([k, v, n]) => [k, fmt(v, cur), `${n}`])} />
        </div>
      )}
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: [string, string, string, string?][] }) {
  return (
    <section>
      <h3>{title}</h3>
      <ul className="list card table">
        {rows.map(([k, v, n, color]) => (
          <li key={k} className="list-row">
            {color && <span className="swatch" style={{ background: color }} />}
            <span className="grow">{k}</span>
            {n && <span className="count">{n}</span>}
            <span className="num">{v}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
