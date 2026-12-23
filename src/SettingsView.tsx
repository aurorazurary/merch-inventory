import { cloudEnabled, signIn, signOut, signUp, syncNow, useCloud } from './cloud';
import { useState } from 'react';
import { CutoutEditor } from './CutoutEditor';
import { deletePhoto, exportBackup, getState, importBackup, put, remove, savePhotoRaw, saveSettings, uid, useStore } from './store';
import type { Look } from './types';
import { CurrencySelect, Field, Help, typeColor, usePhotoUrl } from './ui';

const PATTERNS: [Look['pattern'], string][] = [
  ['dots', 'Dots'],
  ['none', 'Plain'],
  ['stickers', 'My pictures'],
];

function StickerThumb({ id, look, set }: { id: string; look: Look; set: (p: Partial<Look>) => void }) {
  const url = usePhotoUrl(id);
  const isMascot = look.mascotId === id;
  return (
    <div className="sticker">
      <div className="sticker-pic">
        {url && <img src={url} alt="" />}
        <button
          aria-label="Remove picture"
          onClick={async () => {
            set({ stickers: look.stickers.filter((x) => x !== id), mascotId: isMascot ? null : look.mascotId });
            await deletePhoto(id);
          }}
        >
          ×
        </button>
      </div>
      <button className={`btn small ${isMascot ? 'on' : ''}`} aria-pressed={isMascot} onClick={() => set({ mascotId: isMascot ? null : id })}>
        {isMascot ? 'Mascot ✓' : 'As mascot'}
      </button>
    </div>
  );
}

function LookSection() {
  const { look } = useStore().settings;
  const [picked, setPicked] = useState<File | null>(null);
  const set = (p: Partial<Look>) => saveSettings({ look: { ...getState().settings.look, ...p } });
  return (
    <section>
      <h3>Look</h3>
      <Help id="look">
        Choose what sits behind everything: the dots, plain paper, or your own pictures repeated as a pattern. When you add a picture you can keep just the
        main object in it. Any picture can also replace the little box mascot.
      </Help>
      <div className="field">
        <span className="field-label">Background</span>
        <div className="seg">
          {PATTERNS.map(([v, label]) => (
            <button key={v} type="button" className={look.pattern === v ? 'on' : ''} aria-pressed={look.pattern === v} onClick={() => set({ pattern: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <span className="field-label">My pictures</span>
      <div className="sticker-row">
        {look.stickers.map((id) => (
          <StickerThumb key={id} id={id} look={look} set={set} />
        ))}
        <label className="btn">
          + Add picture
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              setPicked(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {look.pattern === 'stickers' && look.stickers.length > 0 && (
        <>
          <label className="row slider">
            <span className="field-label">Size</span>
            <input type="range" min="28" max="120" value={look.size} onChange={(e) => set({ size: Number(e.target.value) })} />
          </label>
          <label className="row slider">
            <span className="field-label">Strength</span>
            <input type="range" min="10" max="100" value={Math.round(look.strength * 100)} onChange={(e) => set({ strength: Number(e.target.value) / 100 })} />
          </label>
        </>
      )}
      {look.pattern === 'stickers' && look.stickers.length === 0 && <p className="muted">Add a picture to use it as the background pattern.</p>}

      {picked && (
        <CutoutEditor
          file={picked}
          onClose={() => setPicked(null)}
          onSave={async (png) => {
            const id = await savePhotoRaw(png);
            const cur = getState().settings.look;
            // The first picture switches the background over, so the result is visible straight away.
            await set({ stickers: [...cur.stickers, id], pattern: cur.stickers.length ? cur.pattern : 'stickers' });
            setPicked(null);
          }}
        />
      )}
    </section>
  );
}

function CloudSection() {
  const c = useCloud();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setMsg('');
    try {
      await fn();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  if (c.session)
    return (
      <section>
        <h3>Cloud</h3>
        <div className="card pad">
          <div className="row wrap">
            <span className="grow clip">{c.session.user.email}</span>
            <span className="muted">{c.syncing ? 'Syncing…' : c.lastSync ? `Synced ${new Date(c.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          </div>
          {c.error && <p className="note">Sync failed: {c.error}</p>}
          <div className="row wrap top-gap">
            <button className="btn" disabled={c.syncing} onClick={() => syncNow()}>
              Sync now
            </button>
            <button className="btn ghost" onClick={run(signOut)}>
              Sign out
            </button>
          </div>
        </div>
      </section>
    );

  return (
    <section>
      <h3>Cloud</h3>
      <form className="card pad" onSubmit={(e) => { e.preventDefault(); run(() => signIn(email.trim(), pw))(); }}>
        <Field label="Email">
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        {msg && <p className="note">{msg}</p>}
        <div className="row wrap top-gap">
          <button className="btn primary" type="submit" disabled={busy || !email || !pw}>
            Sign in
          </button>
          <button
            className="btn"
            type="button"
            disabled={busy || !email || pw.length < 6}
            onClick={run(async () => {
              if ((await signUp(email.trim(), pw)) === 'confirm-email') setMsg('Confirm via the email, then sign in.');
            })}
          >
            Create account
          </button>
        </div>
      </form>
    </section>
  );
}

export function SettingsView() {
  const s = useStore();
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [msg, setMsg] = useState('');
  const groups = [...new Set(s.types.map((t) => t.group))].sort();

  return (
    <div className="view">
      <header className="view-head">
        <h1>Settings</h1>
      </header>

      <section className="card pad">
        <Field label="Show totals in">
          <CurrencySelect value={s.settings.totalCurrency} onChange={(c) => saveSettings({ totalCurrency: c })} />
        </Field>
      </section>

      {cloudEnabled && <CloudSection />}

      <LookSection />

      <section>
        <h3>Types of goods</h3>
        {groups.map((g) => (
          <div key={g} className="type-group">
            <div className="muted">{g}</div>
            <div className="tags">
              {s.types.filter((t) => t.group === g).map((t) => {
                const used = s.items.filter((i) => i.typeId === t.id).length;
                return (
                  <span key={t.id} className="tag" style={{ background: typeColor(t.id) }}>
                    {t.name}
                    {used > 0 && <span className="tag-n">{used}</span>}
                    {used === 0 && (
                      <button aria-label={`Remove ${t.name}`} onClick={() => remove('types', t.id)}>
                        ×
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
        <div className="row top-gap">
          <input className="grow" placeholder="New type" aria-label="New type name" value={name} onChange={(e) => setName(e.target.value)} />
          <input placeholder="Group" aria-label="Group" list="set-groups" value={group} onChange={(e) => setGroup(e.target.value)} />
          <button
            className="btn"
            disabled={!name.trim()}
            onClick={async () => {
              await put('types', { id: uid(), name: name.trim(), group: group.trim() || 'Other', custom: true, updatedAt: 0 });
              setName('');
            }}
          >
            Add
          </button>
          <datalist id="set-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        </div>
      </section>

      <section>
        <h3>Backup</h3>
        <div className="row wrap">
          <button
            className="btn"
            onClick={async () => {
              const url = URL.createObjectURL(await exportBackup());
              const a = document.createElement('a');
              a.href = url;
              a.download = `merch-backup-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            Export backup
          </button>
          <label className="btn">
            Import backup
            <input
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  setMsg(`Imported ${await importBackup(f)} record(s).`);
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : 'Import failed.');
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {msg && <p role="status">{msg}</p>}
      </section>
    </div>
  );
}
