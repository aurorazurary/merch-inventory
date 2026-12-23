import { useState } from 'react';
import { BoxPick, BoxTile } from './Boxes';
import { ItemCard } from './ItemsView';
import { containerPath, descendants } from './money';
import { deleteContainer, put, savePhoto, uid, useStore } from './store';
import type { Container, Item } from './types';
import { Field, Help, Photo, Sheet } from './ui';

export function ContainersView({ onEdit, onCapture }: { onEdit: (i: Item) => void; onCapture: (containerId: string | null) => void }) {
  const s = useStore();
  const [at, setAt] = useState<string | null>(null);
  const [edit, setEdit] = useState<Container | null>(null);
  const cur = s.containers.find((c) => c.id === at) ?? null;
  const here = cur ? cur.id : null;

  const trail: Container[] = [];
  for (let c = cur; c && trail.length < 50; c = s.containers.find((x) => x.id === c!.parentId) ?? null) trail.unshift(c);

  const children = s.containers.filter((c) => (c.parentId ?? null) === here && (here || !c.parentId || s.containers.some((x) => x.id === c.parentId) || true)).sort((a, b) => a.name.localeCompare(b.name));
  const items = s.items.filter((i) => (i.containerId ?? null) === here);
  const countIn = (id: string) => {
    const d = descendants(id, s.containers);
    return s.items.filter((i) => i.containerId && d.has(i.containerId)).length;
  };

  return (
    <div className="view">
      <header className="view-head">
        <h1>{cur ? cur.name || 'Unnamed' : 'Where things are'}</h1>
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

      {!cur && (
        <Help id="containers">
          Add places and boxes, and put boxes inside places (Home › Shelf › Box 3). When you move, change where the box is once and everything inside follows.
        </Help>
      )}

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
          <span className="box-name">{cur ? 'Box inside' : 'Place or box'}</span>
        </button>
      </div>
      {cur && (
        <button className="btn primary top-gap" onClick={() => onCapture(cur.id)}>
          Photograph items into this
        </button>
      )}

      <h3>{cur ? `Directly in here (${items.length})` : `Not in any container (${items.length})`}</h3>
      {items.length === 0 ? (
        <p className="muted">{cur ? 'Nothing directly in here.' : 'Everything has a place.'}</p>
      ) : (
        <div className="item-grid">
          {items.map((i) => (
            <ItemCard key={i.id} item={i} onClick={() => onEdit(i)} />
          ))}
        </div>
      )}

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
      title={exists ? 'Edit container' : 'New container'}
      onClose={onClose}
      footer={
        <>
          {exists && (
            <button
              className="btn danger"
              onClick={async () => {
                if (!confirm('Delete this container? What is inside moves up one level; nothing inside is deleted.')) return;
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
        <input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Hostel room, Blue box 3" />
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
