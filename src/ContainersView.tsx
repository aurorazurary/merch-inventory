import { useState } from 'react';
import { BoxPick, BoxTile } from './Boxes';
import { ItemCard, useGridZoom } from './ItemsView';
import { containerPath, descendants } from './money';
import { deleteContainer, put, putMany, savePhoto, uid, useStore } from './store';
import type { Container, Item } from './types';
import { ask, Field, Photo, Sheet, toast } from './ui';

export function ContainersView({ onEdit, onCapture }: { onEdit: (i: Item) => void; onCapture: (containerId: string | null) => void }) {
  const s = useStore();
  const [at, setAt] = useState<string | null>(null);
  const [edit, setEdit] = useState<Container | null>(null);
  const cur = s.containers.find((c) => c.id === at) ?? null;
  const here = cur ? cur.id : null;

  const trail: Container[] = [];
  for (let c = cur; c && trail.length < 50; c = s.containers.find((x) => x.id === c!.parentId) ?? null) trail.unshift(c);

  // A box whose parent was deleted on another device shows at the top level instead of vanishing.
  const known = new Set(s.containers.map((c) => c.id));
  const placeOf = (id: string | null | undefined) => (id && known.has(id) ? id : null);
  const children = s.containers.filter((c) => placeOf(c.parentId) === here).sort((a, b) => a.name.localeCompare(b.name));
  const items = s.items.filter((i) => placeOf(i.containerId) === here);
  const [adding, setAdding] = useState(false);
  const zoom = useGridZoom(items.length ? (here ?? 'top') : null); // re-attached when you open another box
  const countIn = (id: string) => {
    const d = descendants(id, s.containers);
    return s.items.filter((i) => i.containerId && d.has(i.containerId)).length;
  };

  return (
    <div className="view">
      <header className="view-head">
        <h1>{cur ? cur.name || 'Unnamed' : 'Boxes'}</h1>
        <span className="grow" />
        {cur && (
          <button className="btn small" onClick={() => setEdit(cur)}>
            Edit / move
          </button>
        )}
      </header>

      <nav className="crumbs" aria-label="Location">
        <button onClick={() => setAt(null)} disabled={!cur}>
          Everywhere
        </button>
        {trail.map((c, n) => (
          <span key={c.id}>
            <span className="muted"> › </span>
            <button onClick={() => setAt(c.id)} disabled={n === trail.length - 1}>
              {c.name || 'Unnamed'}
            </button>
          </span>
        ))}
      </nav>

      {cur && (cur.photoId || cur.notes) && (
        <div className="card box-hero">
          {cur.photoId && <Photo id={cur.photoId} />}
          {cur.notes && <p>{cur.notes}</p>}
        </div>
      )}

      <div className="box-grid">
        {children.map((c) => (
          <BoxTile key={c.id} c={c} count={countIn(c.id)} sub={cur ? containerPath(cur.id, s.containers) : ''} onClick={() => setAt(c.id)} />
        ))}
        <button type="button" className="box-tile add" onClick={() => setEdit({ id: uid(), name: '', parentId: here, photoId: null, notes: '', updatedAt: 0 })}>
          <span className="box-plus" aria-hidden>+</span>
          <span className="box-name">New box</span>
        </button>
      </div>
      <div className="section-head">
        <h3>{cur ? 'In here' : 'Not in a box'} <span className="count">{items.length}</span></h3>
        <span className="grow" />
        {cur && (
          <>
            <button className="btn small" onClick={() => setAdding(true)}>
              Add items
            </button>
            <button className="btn small primary" onClick={() => onCapture(cur.id)}>
              Photograph
            </button>
          </>
        )}
      </div>
      {items.length === 0 ? null : (
        <div ref={zoom.grid} className={zoom.className} style={zoom.style}>
          {items.map((i) => (
            <ItemCard key={i.id} item={i} noWhere={!!cur} onClick={() => onEdit(i)} />
          ))}
        </div>
      )}

      {adding && cur && <AddItemsSheet box={cur} onClose={() => setAdding(false)} />}
      {edit && <ContainerSheet c={edit} onClose={() => setEdit(null)} onDeleted={(parent) => setAt(parent)} />}
    </div>
  );
}

function ContainerSheet({ c, onClose, onDeleted }: { c: Container; onClose: () => void; onDeleted: (parentId: string | null) => void }) {
  const s = useStore();
  const [d, setD] = useState(c);
  const exists = s.containers.some((x) => x.id === c.id);
  return (
    <Sheet
      title={exists ? 'Edit box' : 'New box'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <button
              className="btn danger"
              onClick={async () => {
                if (!(await ask('Delete box?'))) return;
                await deleteContainer(d.id);
                onDeleted(c.parentId);
                onClose();
              }}
            >
              Delete
            </button>
          )}
          <button className="btn primary grow" disabled={!d.name.trim()} onClick={async () => { await put('containers', { ...d, name: d.name.trim() }); onClose(); }}>
            Save
          </button>
        </>
      }
    >
      <Field label="Name">
        <input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
      </Field>
      <Field label="Inside">
        <BoxPick value={d.parentId} onChange={(v) => setD({ ...d, parentId: v })} exclude={descendants(d.id, s.containers)} noneLabel="Top level" />
      </Field>
      <div className="form-photo">
        <Photo id={d.photoId} />
        <label className="btn small">
          {d.photoId ? 'Change photo' : 'Add photo'}
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setD({ ...d, photoId: await savePhoto(f) });
            }}
          />
        </label>
      </div>
      <Field label="Notes">
        <textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
      </Field>
    </Sheet>
  );
}

/** Pick items that are already recorded and put them in this box. */
function AddItemsSheet({ box, onClose }: { box: Container; onClose: () => void }) {
  const s = useStore();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<Set<string>>(new Set());
  const needle = q.trim().toLowerCase();
  const list = s.items
    .filter((i) => i.containerId !== box.id)
    .filter((i) => !needle || [i.name, i.series, i.character, i.notes].join(' ').toLowerCase().includes(needle))
    .sort((a, b) => b.createdAt - a.createdAt);
  async function putIn() {
    const moving = s.items.filter((i) => pick.has(i.id));
    await putMany('items', moving.map((i) => ({ ...i, containerId: box.id })));
    toast(`Moved ${moving.length}`, () => putMany('items', moving));
    onClose();
  }
  return (
    <Sheet
      title={`Into ${box.name || 'box'}`}
      wide
      onClose={onClose}
      footer={
        <button className="btn primary grow" disabled={!pick.size} onClick={putIn}>
          Put {pick.size || ''} in
        </button>
      }
    >
      <input type="search" placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="item-grid small top-gap">
        {list.map((i) => (
          <ItemCard
            key={i.id}
            item={i}
            selected={pick.has(i.id)}
            onClick={() =>
              setPick((p) => {
                const n = new Set(p);
                n.has(i.id) ? n.delete(i.id) : n.add(i.id);
                return n;
              })
            }
          />
        ))}
      </div>
    </Sheet>
  );
}
