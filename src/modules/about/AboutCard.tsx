import { checkForUpdate } from '../../lib/update';
import { toast } from '../../lib/ui';
import { Logo } from '../../lib/Logo';

const AUTHOR_URL = 'https://t.me/strafer2027';

const LINKS: { name: string; full: string; href: string; d: string }[] = [
  { name: 'Shorts', full: 'YouTube: Формула Дисциплины (Shorts)', href: 'https://youtube.com/@formula_discipline',
    d: 'M8 2.5h8a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-13a3 3 0 0 1 3-3zM10.5 9.5v5l4-2.5z' },
  { name: 'Live', full: 'YouTube: Александр Жаврид (Live)', href: 'https://youtube.com/@aleksandr.zhavrid',
    d: 'M6.5 5.5h11a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4h-11a4 4 0 0 1-4-4v-5a4 4 0 0 1 4-4zM10 9.5v5l4.5-2.5z' },
  { name: 'Telegram', full: 'Telegram-канал «Формула Дисциплины»', href: 'https://t.me/+UmegmK12KeoyNjZi',
    d: 'M21.5 4.5L2.5 11.5l6 2 2 6.5 3.5-4.5 5 3.5 2.5-14.5zM8.5 13.5l9-6.5' },
  { name: 'Instagram', full: 'Instagram', href: 'https://www.instagram.com/strafer2012',
    d: 'M8 3.5h8A4.5 4.5 0 0 1 20.5 8v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM17 6.6v.01' },
  { name: 'TikTok', full: 'TikTok', href: 'https://www.tiktok.com/@strafer2027',
    d: 'M14 3.5v11a3.5 3.5 0 1 1-3.5-3.5M14 3.5c.6 2.6 2.4 4.2 5 4.5' },
  { name: 'Facebook', full: 'Facebook', href: 'https://www.facebook.com/share/1JWiJg7Sqq',
    d: 'M14.5 21v-7.5h2.7l.4-3.2h-3.1V8.4c0-.9.3-1.6 1.6-1.6h1.6V4a21 21 0 0 0-2.4-.1c-2.4 0-4 1.4-4 4.1v2.3H8.6v3.2h2.7V21' },
];

/** «О проекте» — в самом низу настроек: тихая подпись автора, без баннеров */
export function AboutCard() {
  return (
    <section className="mb-4" aria-labelledby="about-title">
      <div className="text-xs font-bold tracking-[0.12em] text-muted px-1 mb-2">О ПРОЕКТЕ</div>
      <div className="card p-5 flex flex-col gap-4">
        <div className="flex items-center gap-3.5">
          <Logo size={52} />
          <div className="min-w-0">
            <div id="about-title" className="text-lg font-extrabold tracking-tight">Опора</div>
            <div className="text-sm text-muted">Трекер привычек от «Формулы Дисциплины» · версия {__APP_VERSION__}</div>
            <button className="text-sm text-sel font-semibold underline min-h-[32px]" onClick={() => {
              checkForUpdate(true);
              toast('Проверяю… Если есть новая версия, приложение перезапустится само');
            }}>Проверить обновление</button>
          </div>
        </div>
        <p className="text-[15px] leading-relaxed text-ink/85">
          Я сделал этот трекер для себя и для сообщества «Формулы Дисциплины». Он бесплатный и без рекламы.
          Если хочешь следить за проектом — я здесь:
        </p>
        <div className="grid grid-cols-3 gap-x-2 gap-y-3">
          {LINKS.map((l) => (
            <a key={l.name} href={l.href} target="_blank" rel="noopener noreferrer" aria-label={l.full}
              className="flex flex-col items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
              <span className="w-12 h-12 rounded-2xl bg-surface2 grid place-items-center text-goldink">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={l.d} /></svg>
              </span>
              {l.name}
            </a>
          ))}
        </div>
        <div className="flex items-center gap-2.5 pt-3.5 border-t border-line/60 text-sm text-muted">
          Автор —
          <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline decoration-gold/60 underline-offset-4 hover:text-goldink min-h-[44px] inline-flex items-center">
            Александр Жаврид
          </a>
        </div>
      </div>
    </section>
  );
}
