/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'rgb(var(--bg) / <alpha-value>)',
        // у поверхностей и линий своя прозрачность (в тёмной теме — «стекло» поверх градиента)
        surface: 'rgb(var(--surface) / calc(var(--surface-a) * <alpha-value>))',
        surface2: 'rgb(var(--surface2) / calc(var(--surface2-a) * <alpha-value>))',
        line: 'rgb(var(--line) / calc(var(--line-a) * <alpha-value>))',
        panel: 'rgb(var(--panel) / <alpha-value>)',
        nav: 'rgb(var(--nav) / calc(var(--nav-a) * <alpha-value>))',
        backdrop: 'rgb(var(--backdrop) / <alpha-value>)',
        sel: 'rgb(var(--sel) / <alpha-value>)', // выделение: золото в тёмной, изумруд в светлой
        done: 'rgb(var(--done) / <alpha-value>)',
        onDone: 'rgb(var(--on-done) / <alpha-value>)',
        danger: 'rgb(var(--danger) / <alpha-value>)',
        soft: 'rgb(var(--soft) / <alpha-value>)',
        ink: 'rgb(var(--ink) / <alpha-value>)',
        muted: 'rgb(var(--muted) / <alpha-value>)',
        gold: 'rgb(var(--gold) / <alpha-value>)',
        goldink: 'rgb(var(--goldink) / <alpha-value>)',
        onGold: 'rgb(var(--on-gold) / <alpha-value>)',
      },
      fontFamily: { sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'] },
      borderRadius: { xl2: '1.25rem' },
    },
  },
  plugins: [],
};
