import { useState, type FormEvent } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { Field, toast } from '../../lib/ui';
import { Logo } from '../../lib/Logo';
import { endRecovery } from './recovery';

/** Экран после перехода по ссылке «Сброс пароля» из письма */
export function NewPasswordScreen({ email }: { email: string | null }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (pw.length < 6) return setError('Минимум 6 символов');
    if (pw !== pw2) return setError('Пароли не совпадают');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(errText(error));
    endRecovery();
    toast('Пароль изменён. Ты в приложении');
  }

  return (
    <div className="min-h-screen flex flex-col justify-center px-5 py-10 pt-safe pb-safe">
      <div className="max-w-sm w-full mx-auto">
        <div className="mb-6"><Logo size={56} /></div>
        <h1 className="h1 mb-2">Новый пароль</h1>
        <p className="text-muted mb-8">{email ? <>Для <b className="text-ink">{email}</b>. </> : null}Придумай новый пароль — старый перестанет работать.</p>
        <form onSubmit={submit} noValidate>
          {email && <input type="email" autoComplete="username" value={email} readOnly hidden />}
          <Field label="Новый пароль">
            <input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
          <Field label="Ещё раз">
            <input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </Field>
          {error && <div className="text-red-400 text-sm mb-4" role="alert">{error}</div>}
          <button className="btn-gold w-full text-base" disabled={busy}>{busy ? 'Подождите…' : 'Сохранить и войти'}</button>
        </form>
        <button className="w-full text-center text-muted mt-6 min-h-[48px]" onClick={() => { endRecovery(); void supabase.auth.signOut(); }}>
          Отмена
        </button>
      </div>
    </div>
  );
}
