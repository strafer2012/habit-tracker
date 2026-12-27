import { useRef, useState } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { useStore, updateProfile, updateSettings, signOut, isAdmin, flagOn } from '../../lib/store';
import { navigate } from '../../lib/router';
import { Avatar, Field, Screen, Segmented, Sheet, Toggle, toast } from '../../lib/ui';
import { IconShield } from '../../lib/icons';
import type { Theme } from '../../lib/types';
import { exportCSV, exportJSON, importJSON } from './exportImport';
import { AboutCard } from '../about/AboutCard';
import { AvatarCropper } from './AvatarCropper';
import { RemindersCard } from './RemindersCard';

const AVATARS = ['🦁', '🐺', '🦊', '🐯', '🐻', '🦅', '🐬', '🐢', '🦉', '🐼', '🔥', '⚡', '🌊', '🌿', '☀️', '🏔️', '🥊', '🧘', '🏊', '📚'];
const ZONES = ['Asia/Bangkok', 'Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk',
  'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Vladivostok', 'Europe/Kyiv', 'Europe/Minsk', 'Asia/Almaty',
  'Asia/Tbilisi', 'Asia/Dubai', 'Asia/Bali', 'Asia/Makassar', 'Asia/Ho_Chi_Minh', 'Europe/Berlin', 'Europe/London', 'America/New_York'];

export function SettingsScreen() {
  const s = useStore();
  const p = s.profile!;
  const st = s.settings!;
  const [nick, setNick] = useState(p.nickname);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const zones = ZONES.includes(st.timezone) ? ZONES : [st.timezone, ...ZONES];

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    try { const r = await fn(); if (typeof r === 'string') toast(r); } catch (e) { toast(errText(e)); }
    setBusy(null);
  }

  async function saveAvatar(url: string) {
    if (url.length > 12000) return toast('Картинка слишком большая');
    if (await updateProfile({ avatar: url })) { setCropFile(null); toast('Аватар обновлён'); }
  }

  return (
    <Screen title="Настройки">
      <section className="card p-4 mb-4">
        <div className="flex items-center gap-4 mb-4">
          <button onClick={() => setAvatarOpen(true)} aria-label="Сменить аватар"><Avatar value={p.avatar} size={64} /></button>
          <div className="min-w-0">
            <div className="font-bold text-lg truncate">{p.nickname}</div>
            <div className="text-sm text-muted truncate">{s.email}</div>
            {p.role === 'admin' && <div className="text-xs text-goldink font-semibold mt-0.5">администратор</div>}
          </div>
        </div>
        <Field label="Ник">
          <div className="flex gap-2">
            <input className="input" value={nick} maxLength={24} onChange={(e) => setNick(e.target.value)} />
            <button className="btn-ghost shrink-0" disabled={nick.trim() === p.nickname || nick.trim().length < 2}
              onClick={async () => { if (await updateProfile({ nickname: nick.trim() })) toast('Ник сохранён'); }}>OK</button>
          </div>
        </Field>
        <span className="label">Тема</span>
        <Segmented value={p.theme} onChange={(t: Theme) => updateProfile({ theme: t })} options={[
          { value: 'dark', label: 'Тёмная' }, { value: 'light', label: 'Светлая' }, { value: 'auto', label: 'Как в системе' },
        ]} />
      </section>

      <section className="card px-4 mb-4 divide-y divide-line/60">
        <Field label="Часовой пояс (новый день начинается в полночь по нему)">
          <select className="input mt-1" value={st.timezone} onChange={(e) => updateSettings({ timezone: e.target.value })}>
            {zones.map((z) => <option key={z} value={z}>{z.replace('_', ' ')}</option>)}
          </select>
        </Field>
        <Toggle checked={st.soft_streak} onChange={(v) => updateSettings({ soft_streak: v })}
          label="Мягкая серия" hint="Можно пропустить один день, но не два подряд — серия не оборвётся." />
        {flagOn('leaderboard') && (
          <Toggle checked={p.show_in_leaderboard} onChange={(v) => { void updateProfile({ show_in_leaderboard: v }); void updateSettings({ rating_asked: true }); }}
            label="Участвовать в рейтинге" hint="Другие увидят ник, уровень, очки, серии, процент плана и сколько сделано за сегодня. Названия привычек скрыты." />
        )}
        {flagOn('chat') && flagOn('chat_auto_posts') && (
          <Toggle checked={st.auto_posts} onChange={(v) => updateSettings({ auto_posts: v })}
            label="Автопосты о достижениях" hint="Например: «Аня закрыла 21 день серии» в общем чате." />
        )}
      </section>

      <RemindersCard />

      <section className="card p-4 mb-4">
        <div className="font-bold mb-3">Данные</div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost" disabled={!!busy} onClick={() => run('json', exportJSON)}>{busy === 'json' ? '…' : 'Экспорт JSON'}</button>
          <button className="btn-ghost" disabled={!!busy} onClick={() => run('csv', exportCSV)}>{busy === 'csv' ? '…' : 'Экспорт CSV'}</button>
          <button className="btn-ghost col-span-2" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy === 'import' ? 'Импорт…' : 'Импорт из JSON'}</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f && confirm('Импортировать привычки и отметки из файла? Совпадающие отметки будут перезаписаны.')) void run('import', () => importJSON(f));
        }} />
      </section>

      <section className="flex flex-col gap-2 mb-4">
        {isAdmin() && <button className="btn-ghost" onClick={() => navigate('admin')}><IconShield size={20} /> Админ-раздел</button>}
        <button className="btn-ghost" onClick={() => setPwOpen(true)}>Сменить пароль</button>
        <button className="btn-ghost text-muted" onClick={() => { if (confirm('Выйти из аккаунта?')) void signOut(); }}>Выйти</button>
      </section>

      <AboutCard />

      <Sheet open={avatarOpen} onClose={() => setAvatarOpen(false)} title="Аватар">
        <div className="grid grid-cols-5 gap-2 mb-4">
          {AVATARS.map((a) => (
            <button key={a} className={`aspect-square rounded-2xl text-3xl ${p.avatar === a ? 'bg-sel/20 border border-sel/50' : 'bg-surface2'}`}
              onClick={async () => { if (await updateProfile({ avatar: a })) setAvatarOpen(false); }}>{a}</button>
          ))}
        </div>
        <label className="btn-ghost w-full cursor-pointer">
          Загрузить фото
          <input type="file" accept="image/*" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) { setAvatarOpen(false); setCropFile(f); }
          }} />
        </label>
      </Sheet>

      {cropFile && <AvatarCropper file={cropFile} onCancel={() => setCropFile(null)} onSave={saveAvatar} />}
      {pwOpen && <PasswordSheet onClose={() => setPwOpen(false)} />}
    </Screen>
  );
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (pw.length < 6) return toast('Минимум 6 символов');
    if (pw !== pw2) return toast('Пароли не совпадают');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) toast(errText(error));
    else { toast('Пароль изменён'); onClose(); }
  }
  return (
    <Sheet open onClose={onClose} title="Новый пароль">
      <Field label="Пароль"><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <Field label="Ещё раз"><input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
      <button className="btn-gold w-full" disabled={busy} onClick={save}>Сохранить</button>
    </Sheet>
  );
}
