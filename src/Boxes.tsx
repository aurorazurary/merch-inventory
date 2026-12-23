import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { containerPath, descendants } from './money';
import { put, useStore } from './store';
import type { Container, Item } from './types';
import { Photo, Sheet, typeColor } from './ui';

export type Lid = 'closed' | 'peek' | 'open';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The cube from the Boxes tab icon, drawn bigger like a doodle; its two front flaps fold flat, stand up ("peek") or splay open. */
const FLAPS: Record<Lid, [number, number, number, number]> = { closed: [4, -1.75, -4, -1.75], peek: [-1, -4.5, 1, -4.5], open: [-5, -2.6, 5, -2.6] };
export function BoxArt({ id, lid = 'closed' }: { id: string | null; lid?: Lid }) {
  if (id === null)
    return (
      <svg className="boxart none" viewBox="-3 -3 30 26" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12 12 8.5 20 12 12 15.5Z" strokeDasharray="1.6 1.8" />
      </svg>
    );
  const col = typeColor(id);
  const [vx, vy, wx, wy] = FLAPS[lid];
  const left = `M4 8.5 L12 12 L${12 + vx} ${12 + vy} L${4 + vx} ${8.5 + vy} Z`;
  const right = `M12 12 L20 8.5 L${20 + wx} ${8.5 + wy} L${12 + wx} ${12 + wy} Z`;
  return (
    <svg className={`boxart ${lid}`} viewBox="-3 -3 30 26" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
      {/* colour laid on slightly off the lines, like marker over a sketch */}
      <path d="M4 8.5 12 12 20 8.5V15.5L12 19 4 15.5Z" fill={col} stroke="none" transform="translate(0.7 0.6)" />
      <path className="box-inside" d="M4 8.5 12 5 20 8.5 12 12Z" fill="currentColor" stroke="none" />
      <path d="M3.8 8.6 12 4.9 20.2 8.5" />
      <path d="M4 8.3 3.9 15.6 12.1 19.1 20.1 15.4 20 8.3M12 12.1V19.2" />
      <path className="flap" d={left} fill={col} />
      <path className="flap" d={right} fill={col} />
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
  const parent = (c: Container) => (c.parentId ? containerPath(c.parentId, s.containers) : '');
  const boxes = [...s.containers].sort((a, b) => (parent(a) + a.name).localeCompare(parent(b) + b.name));
  return { boxes, countIn, parent };
}

/** One box: drawing, name and count. Hold it (or hover it while dragging) to see the full name and what it's in. */
export function BoxTile({ c, count, sub, lid, on, label, tip, onClick }: { c: Container | null; count?: number; sub?: string; lid?: Lid; on?: boolean; label?: string; tip?: boolean; onClick?: () => void }) {
  const [held, setHeld] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const stop = () => {
    clearTimeout(timer.current);
    setHeld(false);
  };
  const name = c ? c.name || 'Unnamed' : label ?? 'No box';
  const show = (tip || held) && !!c;
  const me = useRef<HTMLButtonElement>(null);
  // Placed on the screen itself, above the box, or below it when the top is too close; kept inside the screen sideways.
  const [at, setAt] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    if (!show || !me.current) return;
    const r = me.current.getBoundingClientRect();
    const x = Math.min(innerWidth - 118, Math.max(118, r.left + r.width / 2));
    setAt(r.top > 150 ? { left: x, bottom: innerHeight - r.top + 2 } : { left: x, top: r.bottom + 4 });
  }, [show]);
  return (
    <button
      ref={me}
      type="button"
      className={`box-tile ${on ? 'on' : ''}`}
      data-box={c?.id ?? ''}
      onPointerDown={() => {
        fired.current = false;
        timer.current = window.setTimeout(() => {
          fired.current = true;
          setHeld(true);
        }, 400);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (fired.current) {
          fired.current = false;
          e.preventDefault();
          return;
        }
        onClick?.();
      }}
    >
      <BoxArt id={c?.id ?? null} lid={lid} />
      <span className="box-name clip">{name}</span>
      {count !== undefined && <span className="muted box-sub">{count}</span>}
      {show && (
        <span className="box-tip" role="tooltip" style={at}>
          <b>{name}</b>
          {sub && <span>in {sub}</span>}
          {count !== undefined && <span>{count} {count === 1 ? 'item' : 'items'}</span>}
          {c?.notes && <span>{c.notes}</span>}
        </span>
      )}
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
  const { boxes, parent, countIn } = useBoxes();
  return (
    <div className="box-grid mini">
      {boxes
        .filter((c) => !exclude?.has(c.id))
        .map((c) => (
          <BoxTile key={c.id} c={c} sub={parent(c)} count={countIn(c.id)} on={value === c.id} lid={value === c.id ? 'open' : 'closed'} onClick={() => onChange(value === c.id ? null : c.id)} />
        ))}
      <BoxTile c={null} label={noneLabel} on={!value} onClick={() => onChange(null)} />
    </div>
  );
}
