import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { containerPath, descendants } from './money';
import { putMany, useStore } from './store';
import type { Container, Item } from './types';
import { Photo, Sheet, toast, typeColor } from './ui';
import { t } from './i18n';

export type Lid = 'closed' | 'peek' | 'open' | 'shut';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The cube from the Boxes tab icon, drawn bigger like a doodle.
 * Like a real carton, its two flaps are hinged on OPPOSITE top edges (front-left and back-right) and meet along a seam
 * in the middle, so closed they cover the whole top. They stand up ("peek"), swing out sideways ("open"),
 * and "shut" is closed with a little thud.
 */
const A = [4, 8.5], B = [12, 5], R = [20, 8.5], C = [12, 12];
const FLAP: Record<Lid, { l: number[]; r: number[] }> = {
  closed: { l: [4, -1.75], r: [-4, 1.75] }, // each folds halfway across the top
  shut: { l: [4, -1.75], r: [-4, 1.75] },
  peek: { l: [-0.8, -4.6], r: [0.8, -4.6] }, // standing up
  open: { l: [-1.9, -3.3], r: [3.3, -4.1] }, // swung out to the left and right
};
const quad = (p: number[], q: number[], v: number[]) => `M${p[0]} ${p[1]} L${q[0]} ${q[1]} L${q[0] + v[0]} ${q[1] + v[1]} L${p[0] + v[0]} ${p[1] + v[1]} Z`;
const flat = (l: Lid) => l === 'closed' || l === 'shut';
export function BoxArt({ id, lid = 'closed' }: { id: string | null; lid?: Lid }) {
  // Between flat and open the flaps pass through standing up, like a real swing, instead of sliding across and going flat.
  const [shown, setShown] = useState<Lid>(lid);
  useEffect(() => {
    if ((flat(shown) && lid === 'open') || (shown === 'open' && flat(lid))) {
      setShown('peek');
      const t = setTimeout(() => setShown(lid), 160);
      return () => clearTimeout(t);
    }
    setShown(lid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lid]);
  if (id === null)
    return (
      <svg className="boxart none" viewBox="-3 -3 30 26" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12 12 8.5 20 12 12 15.5Z" strokeDasharray="1.6 1.8" />
      </svg>
    );
  const col = typeColor(id);
  const f = FLAP[shown];
  return (
    <svg className={`boxart ${shown}`} viewBox="-3 -3 30 26" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
      {/* colour laid on slightly off the lines, like marker over a sketch */}
      <path d="M4 8.5 12 12 20 8.5V15.5L12 19 4 15.5Z" fill={col} stroke="none" transform="translate(0.7 0.6)" />
      <path className="box-inside" d="M4 8.5 12 5 20 8.5 12 12Z" fill="currentColor" stroke="none" />
      <path d="M3.8 8.6 12 4.9 20.2 8.5" />
      {/* back flap first, so the box front sits in front of it */}
      <path className="flap" d={quad(B, R, f.r)} fill={col} />
      <path d="M4 8.3 3.9 15.6 12.1 19.1 20.1 15.4 20 8.3M12 12.1V19.2M4 8.5 12 12 20 8.5" />
      <path className="flap" d={quad(A, C, f.l)} fill={col} />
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
export function BoxTile({ c, count, sub, lid, on, label, tip, from, onClick }: { c: Container | null; count?: number; sub?: string; lid?: Lid; on?: boolean; label?: string; tip?: boolean; from?: string; onClick?: () => void }) {
  const [held, setHeld] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const stop = () => {
    clearTimeout(timer.current);
    setHeld(false);
  };
  const name = c ? c.name || t('Unnamed') : label ?? t('No box');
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
      {from && <span className="box-from">{from}</span>}
      {show && (
        <span className="box-tip" role="tooltip" style={at}>
          <b>{name}</b>
          {sub && <span>in {sub}</span>}
          {count !== undefined && <span>{count} {count === 1 ? 'item' : 'items'}</span>}
          {c?.notes && <span>{c.notes}</span>}
          {from && <span>{from}</span>}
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
          <Photo small id={i.photoId} tint={typeColor(i.typeId)} />
        </div>
      ))}
      {items.length > 1 && <span className="held-n">{items.length}</span>}
    </div>
  );
}

/** Moves the items in with a little show: the lid opens, they drop in, the lid shuts. */
export async function dropInto(items: Item[], boxId: string | null, setLid: (l: Lid) => void, setDropping: (b: boolean) => void) {
  const fast = calm();
  setLid('open'); // flaps swing out
  await wait(fast ? 0 : 460);
  setDropping(true); // a little hop, then the items fall in through the top
  await wait(fast ? 0 : 640);
  setLid('shut'); // flaps fold back, the box gives a small thud
  const moving = items.filter((i) => (i.containerId ?? null) !== boxId);
  await putMany('items', moving.map((i) => ({ ...i, containerId: boxId })));
  if (moving.length) toast(t('Moved {n}', { n: moving.length }), () => putMany('items', moving)); // Undo puts each back where it was
  await wait(fast ? 0 : 450);
}

/** Move sheet: tap a box and the items float over to it; Move drops them in. */
/**
 * Where the picked items are now: box id (or null for no box) → how many. Shown on those boxes as "from here",
 * so a mixed pick still says where each part came from.
 */
export function useFrom(items: Item[]) {
  const known = new Set(useStore().containers.map((c) => c.id));
  const from = new Map<string | null, number>();
  for (const i of items) {
    const k = i.containerId && known.has(i.containerId) ? i.containerId : null;
    from.set(k, (from.get(k) ?? 0) + 1);
  }
  const label = (id: string | null) => {
    const n = from.get(id);
    if (!n) return undefined;
    return from.size === 1 ? t('from here') : t('{n} from here', { n });
  };
  const only = from.size === 1 ? [...from.keys()][0] : undefined; // all came from one place
  return { from, label, only };
}

export function MoveSheet({ items, onClose, onMoved }: { items: Item[]; onClose: () => void; onMoved: () => void }) {
  const { boxes, countIn, parent } = useBoxes();
  const { label: fromLabel, only } = useFrom(items);
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const [lid, setLid] = useState<Lid>('closed');
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Float the held items to just above the picked box. Before one is picked they hang over the box they came from.
  useLayoutEffect(() => {
    const st = stage.current;
    if (!st) return;
    const at = target !== undefined ? target : only;
    if (at === undefined) return setPos(null);
    const tile = st.querySelector<HTMLElement>(`[data-box="${at ?? ''}"]`);
    if (!tile) return;
    setPos({ left: tile.offsetLeft + tile.offsetWidth / 2, top: tile.offsetTop - 18 });
  }, [target, only]);
  const already = target !== undefined && only !== undefined && target === only;

  const go = async () => {
    if (target === undefined) return;
    setBusy(true);
    await dropInto(items, target, setLid, setDropping);
    onMoved();
  };

  return (
    <Sheet
      title={items.length > 1 ? t('Move {n} items', { n: items.length }) : t('Move')}
      onClose={onClose}
      footer={
        <button className="btn primary grow" disabled={target === undefined || busy || already} onClick={go}>
          {already ? t('Already in here') : t('Drop it in')}
        </button>
      }
    >
      <div className="move-stage" ref={stage}>
        <div className={`held ${pos ? 'over' : ''}`} style={pos ? { left: pos.left, top: pos.top } : undefined}>
          <Held items={items} dropping={dropping} />
        </div>
        <div className="box-grid">
          <BoxTile c={null} on={target === null} from={fromLabel(null)} onClick={() => !busy && setTarget(null)} />
          {boxes.map((c) => (
            <BoxTile key={c.id} c={c} count={countIn(c.id)} sub={parent(c)} on={target === c.id} from={fromLabel(c.id)} lid={target === c.id ? (lid === 'closed' && !busy ? 'peek' : lid) : 'closed'} onClick={() => !busy && setTarget(c.id)} />
          ))}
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
