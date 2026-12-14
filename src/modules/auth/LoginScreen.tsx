import { useState, type FormEvent } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { Field } from '../../lib/ui';
import { Logo } from '../../lib/Logo';

export function LoginScreen() {
  const [mode, setMode] = useState<'login' | 'register'>(() =>
    new URLSearchParams(location.search).get('invite') ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get('invite') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else {
        const nick = nickname.trim();
        if (nick.length < 2 || nick.length > 24) throw new Error('Ник: от 2 до 24 символов');
        const ok = await supabase.rpc('check_invite', { code: code.trim() });
        if (ok.error) throw ok.error;
        if (!ok.data) throw new Error('Код приглашения не найден, истёк или уже использован');
        const free = await supabase.rpc('nickname_free', { nick });
        if (free.error) throw free.error;
        if (!free.data) throw new Error('Этот ник уже занят');
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Bangkok';
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { nickname: nick, invite_code: code.trim(), timezone: tz } },
        });
        if (error) throw error;
        if (!data.session) setInfo('Готово! Подтверди email по ссылке из письма и войди.');
      }
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col justify-center px-5 py-10 pt-safe pb-safe">
      <div className="max-w-sm w-full mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <Logo size={56} />
          <span className="flex flex-col leading-[1.1]">
            <span className="text-[11px] font-bold tracking-[0.18em] text-goldink">ФОРМУЛА</span>
            <span className="text-xl font-extrabold tracking-tight">Дисциплины</span>
          </span>
        </div>
        <h1 className="h1 mb-2">{mode === 'login' ? 'Вход' : 'Регистрация'}</h1>
        <p className="text-muted mb-8">
          {mode === 'login' ? 'Отметил, закрыл. Каждый день.' : 'Регистрация только по коду приглашения.'}
        </p>
        <form onSubmit={submit} noValidate>
          <Field label="Email">
            <input className="input" type="email" autoComplete="email" inputMode="email" value={email}
              onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Пароль">
            <input className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
          </Field>
          {mode === 'register' && (
            <>
              <Field label="Ник (виден в рейтинге и чате)">
                <input className="input" autoComplete="nickname" value={nickname} maxLength={24}
                  onChange={(e) => setNickname(e.target.value)} required />
              </Field>
              <Field label="Код приглашения">
                <input className="input uppercase tracking-widest" value={code} autoCapitalize="characters"
                  onChange={(e) => setCode(e.target.value)} required />
              </Field>
            </>
          )}
          {error && <div className="text-red-400 text-sm mb-4" role="alert">{error}</div>}
          {info && <div className="text-goldink text-sm mb-4">{info}</div>}
          <button className="btn-gold w-full text-base" disabled={busy}>
            {busy ? 'Подождите…' : mode === 'login' ? 'Войти' : 'Зарегистрироваться'}
          </button>
        </form>
        <button
          className="w-full text-center text-muted mt-6 min-h-[48px]"
          onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}
        >
          {mode === 'login' ? 'Есть код приглашения? Зарегистрироваться' : 'Уже есть аккаунт? Войти'}
        </button>
      </div>
    </div>
  );
}
