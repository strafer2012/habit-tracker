// Общие UI-компоненты
import { useEffect, useState, type ReactNode } from 'react';
import { IconClose } from './icons';
import { createPortal } from 'react-dom';

export function Screen({ title, subtitle, right, children }: {
  title: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="px-4 pt-2 pb-6 max-w-xl mx-auto w-full">
      <div className="flex items-end justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h1 className="h1">{title}</h1>
          {subtitle && <div className="text-muted mt-1">{subtitle}</div>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, small }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; small?: boolean;
}) {
  return (
    <div className="flex p-1 rounded-xl bg-surface2 gap-1" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-lg ${small ? 'min-h-[36px] text-[13px]' : 'min-h-[40px] text-sm'} font-semibold transition px-1
            ${value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-muted'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: {
  checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between gap-4 py-3 text-left min-h-[56px]"
      role="switch"
      aria-checked={checked}
    >
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-sm text-muted mt-0.5">{hint}</span>}
      </span>
      <span className={`shrink-0 w-12 h-7 rounded-full p-1 transition ${checked ? 'gold-grad' : 'bg-surface2 border border-line'}`}>
        <span className={`block w-5 h-5 rounded-full bg-white shadow transition ${checked ? 'translate-x-5' : ''}`} />
      </span>
    </button>
  );
}

/** Нижний лист (модальное окно для телефона) */
export function Sheet({ open, onClose, title, children }: {
  open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
  if (!open) return null;
  // Портал в body: иначе предок с backdrop-filter (шапка) становится рамкой для position:fixed
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-xl max-h-[92vh] overflow-y-auto bg-surface rounded-t-3xl sm:rounded-3xl border border-line/60 pb-safe">
        <div className="sticky top-0 z-10 bg-surface flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          <div className="h2 min-w-0 truncate">{title}</div>
          <button onClick={onClose} className="w-11 h-11 -mr-2 grid place-items-center text-muted rounded-full" aria-label="Закрыть">
            <IconClose />
          </button>
        </div>
        <div className="px-5 pb-6">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Empty({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="card p-6 text-center">
      <div className="h2 mb-1">{title}</div>
      {children && <div className="text-muted">{children}</div>}
    </div>
  );
}

export function ProgressBar({ value, max, className = '' }: { value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={`h-2.5 rounded-full bg-surface2 overflow-hidden ${className}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full gold-grad rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Avatar({ value, size = 40 }: { value: string | null | undefined; size?: number }) {
  const isImg = !!value && value.startsWith('data:');
  return (
    <span
      className="shrink-0 rounded-full bg-surface2 grid place-items-center overflow-hidden border border-line/60"
      style={{ width: size, height: size, fontSize: size * 0.5 }}
    >
      {isImg ? <img src={value!} alt="" className="w-full h-full object-cover" /> : (value || '🙂')}
    </span>
  );
}

/** Короткое уведомление внизу экрана */
let toastSetter: ((m: string | null) => void) | null = null;
export function toast(m: string) { toastSetter?.(m); }
export function ToastHost() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { toastSetter = setMsg; return () => { toastSetter = null; }; }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  return (
    <div className="fixed left-0 right-0 bottom-[92px] z-[60] flex justify-center px-4 pointer-events-none">
      <div className="card px-4 py-3 text-sm shadow-lg max-w-md">{msg}</div>
    </div>
  );
}

export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="block mb-4">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
