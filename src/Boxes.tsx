import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { descendants } from './money';
import { put, useStore } from './store';
import type { Container, Item } from './types';
import { Photo, Sheet, typeColor } from './ui';

export type Lid = 'closed' | 'peek' | 'open';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A little cardboard box. The two lid flaps lift a bit ("peek") or swing right open. */
export function BoxArt({ id, count, lid = 'closed' }: { id: string | null; count?: number; lid?: Lid }) {
  if (id === null)
    return (
      <svg className="boxart none" viewBox="0 0 100 90" aria-hidden>
        <rect x="12" y="40" width="76" height="44" rx="8" fill="none" stroke="currentColor" strokeWidth="3.5" strokeDasharray="7 6" />
      </svg>
    );
  return (
    <svg className={`boxart ${lid}`} viewBox="0 0 100 90" aria-hidden stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round">
      <path className="box-inside" d="M14 40h72v10H14z" fill="#5d4037" stroke="none" />
      <rect x="12" y="38" width="76" height="46" rx="6" fill={typeColor(id)} />
      <rect x="31" y="56" width="38" height="18" rx="4" fill="#fffdf7" strokeWidth="2.5" />
      {count !== undefined && (
        <text x="50" y="70" textAnchor="middle" fontSize="14" fontWeight="800" fill="currentColor" stroke="none">
          {count}
        </text>
      )}
      <g className="lid lid-l">
        <rect x="8" y="28" width="43" height="12" rx="3" fill={typeColor(id)} />
      </g>
      <g className="lid lid-r">
        <rect x="49" y="28" width="43" height="12" rx="3" fill={typeColor(id)} />
      </g>
    </svg>
  );
}

/** Every box, for picking where things go. Places with boxes inside show where they sit. */
export function useBoxes() {
  const s = useStore();
  const countIn = (id: string) => {
    const d = descendants(id, s.containers);
    return s.items.filter((i) => i.containerId && d.has(i.containerId)).length;
  };
  const parent = (c: Container) => s.containers.find((x) => x.id === c.parentId)?.name ?? '';
  const boxes = [...s.containers].sort((a, b) => (parent(a) + a.name).localeCompare(parent(b) + b.name));
  return { boxes, countIn, parent };
}

export function BoxTile({ c, count, sub, lid, on, label, onClick }: { c: Container | null; count?: number; sub?: string; lid?: Lid; on?: boolean; label?: string; onClick?: () => void }) {
  return (
    <button type="button" className={`box-tile ${on ? 'on' : ''}`} data-box={c?.id ?? ''} onClick={onClick}>
      <BoxArt id={c?.id ?? null} count={count} lid={lid} />
      <span className="box-name clip">{c ? c.name || 'Unnamed' : label ?? 'No box'}</span>
      {sub && <span className="muted clip box-sub">{sub}</span>}
    </button>
  );
}

/** The picked items, hanging and swinging gently, as if held over the boxes. */
export function Held({ items, dropping }: { items: Item[]; dropping?: boolean }) {
  return (
    <div className={`held-swing ${dropping ? 'dropping' : ''}`}>
      {items.slice(0, 3).map((i, n) => (
        <div key={i.id} className="held-card" style={{ '--n': n } as CSSProperties}>
          <Photo id={i.photoId} tint={typeColor(i.typeId)} />
        </div>
      ))}
      {items.length > 1 && <span className="held-n">{items.length}</span>}
    </div>
  );
}

/** Moves the items in with a little show: the lid opens, they drop in, the lid shuts. */
export async function dropInto(items: Item[], boxId: string | null, setLid: (l: Lid) => void, setDropping: (b: boolean) => void) {
  const fast = calm();
  setLid('open');
  await wait(fast ? 0 : 220);
  setDropping(true);
  await wait(fast ? 0 : 420);
  setLid('closed');
  for (const i of items) if ((i.containerId ?? null) !== boxId) await put('items', { ...i, containerId: boxId });
  await wait(fast ? 0 : 380);
}

/** Move sheet: tap a box and the items float over to it; Move drops them in. */
export function MoveSheet({ items, onClose, onMoved }: { items: Item[]; onClose: () => void; onMoved: () => void }) {
  const { boxes, countIn, parent } = useBoxes();
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const [lid, setLid] = useState<Lid>('closed');
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Float the held items to just above the picked box.
  useLayoutEffect(() => {
    const st = stage.current;
    if (!st) return;
    if (target === undefined) return setPos(null);
    const tile = st.querySelector<HTMLElement>(`[data-box="${target ?? ''}"]`);
    if (!tile) return;
    setPos({ left: tile.offsetLeft + tile.offsetWidth / 2, top: tile.offsetTop - 18 });
  }, [target]);

  const go = async () => {
    if (target === undefined) return;
    setBusy(true);
    await dropInto(items, target, setLid, setDropping);
    onMoved();
  };

  return (
    <Sheet
      title={items.length > 1 ? `Move ${items.length} items` : 'Move'}
      onClose={onClose}
      footer={
        <button className="btn primary grow" disabled={target === undefined || busy} onClick={go}>
          Drop it in
        </button>
      }
    >
      <div className="move-stage" ref={stage}>
        <div className={`held ${pos ? 'over' : ''}`} style={pos ? { left: pos.left, top: pos.top } : undefined}>
          <Held items={items} dropping={dropping} />
        </div>
        <div className="box-grid">
          {boxes.map((c) => (
            <BoxTile key={c.id} c={c} count={countIn(c.id)} sub={parent(c)} on={target === c.id} lid={target === c.id ? (lid === 'closed' && !busy ? 'peek' : lid) : 'closed'} onClick={() => !busy && setTarget(c.id)} />
          ))}
          <BoxTile c={null} on={target === null} onClick={() => !busy && setTarget(null)} />
        </div>
      </div>
    </Sheet>
  );
}

/** Picking where something goes, by tapping the box itself; the picked one opens its lid. */
export function BoxPick({ value, onChange, exclude, noneLabel }: { value: string | null; onChange: (v: string | null) => void; exclude?: Set<string>; noneLabel?: string }) {
  const { boxes, parent } = useBoxes();
  return (
    <div className="box-grid mini">
      {boxes
        .filter((c) => !exclude?.has(c.id))
        .map((c) => (
          <BoxTile key={c.id} c={c} sub={parent(c)} on={value === c.id} lid={value === c.id ? 'open' : 'closed'} onClick={() => onChange(value === c.id ? null : c.id)} />
        ))}
      <BoxTile c={null} label={noneLabel} on={!value} onClick={() => onChange(null)} />
    </div>
  );
}
