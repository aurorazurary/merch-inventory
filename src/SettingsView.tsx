import { cloudEnabled, signIn, signOut, signUp, syncNow, useCloud } from './cloud';
import { useState } from 'react';
import { exportBackup, getState, importBackup, put, remove, saveSettings, uid, useStore } from './store';
import type { Look } from './types';
import { CurrencySelect, Field, Pick, typeColor, Tag } from './ui';
import { groupLabel, lang, t, typeLabel } from './i18n';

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
      <h3>{t('Look')}</h3>
      <div className="field">
        <span className="field-label">{t('Background')}</span>
        <div className="seg">
          {PATTERNS.map(([v, label]) => (
            <button key={v} type="button" className={cur === v ? 'on' : ''} aria-pressed={cur === v} onClick={() => set({ pattern: v })}>
              {t(label)}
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
        <h3>{t('Cloud')}</h3>
        <div>
          <div className="row wrap">
            <span className="grow clip">{c.session.user.email}</span>
            <span className="muted">{c.syncing ? 'Syncing…' : c.lastSync ? `Synced ${new Date(c.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          </div>
          {c.error && <p className="note">Sync failed: {c.error}</p>}
          <div className="row wrap top-gap">
            <button className="btn" disabled={c.syncing} onClick={() => syncNow()}>
              {t('Sync now')}
            </button>
            <button className="btn ghost" onClick={run(signOut)}>
              {t('Sign out')}
            </button>
          </div>
        </div>
      </section>
    );

  return (
    <section>
      <h3>{t('Cloud')}</h3>
      <form onSubmit={(e) => { e.preventDefault(); run(() => signIn(email.trim(), pw))(); }}>
        <Field label={t('Email')}>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('Password')}>
          <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        {msg && <p className="note">{msg}</p>}
        <div className="row wrap top-gap">
          <button className="btn primary" type="submit" disabled={busy || !email || !pw}>
            {t('Sign in')}
          </button>
          <button
            className="btn"
            type="button"
            disabled={busy || !email || pw.length < 6}
            onClick={run(async () => {
              if ((await signUp(email.trim(), pw)) === 'confirm-email') setMsg(t('Check your email, then sign in'));
            })}
          >
            {t('Create account')}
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
        <h1>{t('Settings')}</h1>
      </header>

      <section>
        <h3>{t('Language')}</h3>
        <div className="seg">
          {(['en', 'zh'] as const).map((l) => (
            <button key={l} type="button" className={lang() === l ? 'on' : ''} aria-pressed={lang() === l} onClick={() => saveSettings({ lang: l })}>
              {l === 'en' ? 'English' : '中文'}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>{t('Money')}</h3>
        <Field label={t('Show totals in')}>
          <CurrencySelect value={s.settings.totalCurrency} onChange={(c) => saveSettings({ totalCurrency: c })} />
        </Field>
      </section>

      {cloudEnabled && <CloudSection />}

      <LookSection />

      <section>
        <h3>{t('Types of goods')}</h3>
        {groups.map((g) => (
          <div key={g} className="type-group">
            <div className="field-label">{groupLabel(g)}</div>
            <div className="tags">
              {s.types.filter((t) => t.group === g).map((t) => {
                const used = s.items.filter((i) => i.typeId === t.id).length;
                return (
                  <Tag key={t.id} small color={typeColor(t.id)}>
                    {typeLabel(t)}
                    {used > 0 && <span className="tag-n">{used}</span>}
                    {used === 0 && (
                      <button className="tag-x" aria-label={typeLabel(t)} onClick={() => remove('types', t.id)}>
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
          <input className="grow" placeholder={t('New type')} aria-label={t('New type name')} value={name} onChange={(e) => setName(e.target.value)} />
          <Pick label={t('Group')} value={group} options={groups} show={groupLabel} onChange={setGroup} add={t('New group')} />
          <button
            className="btn"
            disabled={!name.trim()}
            onClick={async () => {
              await put('types', { id: uid(), name: name.trim(), group: group.trim() || 'Other', custom: true, updatedAt: 0 });
              setName('');
            }}
          >
            {t('Add')}
          </button>
        </div>
      </section>

      <section>
        <h3>{t('Backup')}</h3>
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
            {t('Export backup')}
          </button>
          <label className="btn">
            {t('Import backup')}
            <input
              type="file"
              accept=".zip,application/zip,application/json,.json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  setMsg(t('Imported {n}', { n: await importBackup(f) }));
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : t('Import failed'));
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
