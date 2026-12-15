import type { Theme } from './types';

const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: light)') : null;

export function resolveTheme(t: Theme): 'dark' | 'light' {
  if (t === 'auto') return mq?.matches ? 'light' : 'dark';
  return t;
}

export function applyTheme(t: Theme) {
  localStorage.setItem('theme', t);
  const r = resolveTheme(t);
  document.documentElement.dataset.theme = r;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', r === 'light' ? '#f4f8f5' : '#0b2a1f');
}

export function storedTheme(): Theme {
  return (localStorage.getItem('theme') as Theme) || 'dark';
}

mq?.addEventListener?.('change', () => {
  if (storedTheme() === 'auto') applyTheme('auto');
});

/** Цикл переключателя в шапке: тёмная → светлая → как в системе */
export function nextTheme(t: Theme): Theme {
  return t === 'dark' ? 'light' : t === 'light' ? 'auto' : 'dark';
}
