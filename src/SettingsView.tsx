import { cloudEnabled, signIn, signOut, signUp, syncNow, useCloud } from './cloud';
import { useState } from 'react';
import { exportBackup, getState, importBackup, put, remove, saveSettings, uid, useStore } from './store';
import type { Look } from './types';
import { CurrencySelect, Field, Pick, typeColor, Tag } from './ui';

const PATTERNS: [Look['pattern'], string][] = [
  ['dots', 'Dots'],
  ['none', 'Plain'],
];

function LookSection() {
  const { look } = useStore().settings;
  const set = (p: Partial<Look>) => saveSettings({ look: { ...getState().settings.look, ...p } });
  const cur = look.pattern === 'none' ? 'none' : 'dots';
  return (
    <section>
      <h3>Look</h3>
      <div className="field">
        <span className="field-label">Background</span>
        <div className="seg">
          {PATTERNS.map(([v, label]) => (
            <button key={v} type="button" className={cur === v ? 'on' : ''} aria-pressed={cur === v} onClick={() => set({ pattern: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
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
        <div>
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
      <form onSubmit={(e) => { e.preventDefault(); run(() => signIn(email.trim(), pw))(); }}>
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
    <div className="view settings">
      <header className="view-head">
        <h1>Settings</h1>
      </header>

      <section>
        <h3>Money</h3>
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
            <div className="field-label">{g}</div>
            <div className="tags">
              {s.types.filter((t) => t.group === g).map((t) => {
                const used = s.items.filter((i) => i.typeId === t.id).length;
                return (
                  <Tag key={t.id} small color={typeColor(t.id)}>
                    {t.name}
                    {used > 0 && <span className="tag-n">{used}</span>}
                    {used === 0 && (
                      <button className="tag-x" aria-label={`Remove ${t.name}`} onClick={() => remove('types', t.id)}>
                        ×
                      </button>
                    )}
                  </Tag>
                );
              })}
            </div>
          </div>
        ))}
        <div className="row top-gap">
          <input className="grow" placeholder="New type" aria-label="New type name" value={name} onChange={(e) => setName(e.target.value)} />
          <Pick label="Group" value={group} options={groups} onChange={setGroup} add="New group" />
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
              a.download = `merch-backup-${new Date().toISOString().slice(0, 10)}.zip`;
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
              accept=".zip,application/zip,application/json,.json"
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
