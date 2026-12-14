import { useEffect, useState } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { toast } from '../../lib/ui';
import { IconClose } from '../../lib/icons';

/** Админ: список слов фильтра чата. Сообщения с ними (и со ссылками) видят только автор и админ. */
export function ChatFilterSection() {
  const [words, setWords] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');

  async function load() {
    const { data, error } = await supabase.from('chat_filter_words').select('pattern').order('pattern');
    if (error) return toast(errText(error));
    setWords((data ?? []).map((r) => r.pattern as string));
  }
  useEffect(() => { void load(); }, []);

  async function add() {
    const w = word.trim().toLowerCase().replace(/\s+/g, '');
    if (!/^\*?[а-яёa-z]{2,40}\*?$/.test(w)) return toast('Только буквы, от 2 символов; «*» — в начале или в конце');
    const { error } = await supabase.from('chat_filter_words').insert({ pattern: w });
    if (error) return toast(error.code === '23505' ? 'Такое слово уже есть' : errText(error));
    setWord('');
    void load();
  }
  async function remove(w: string) {
    const { error } = await supabase.from('chat_filter_words').delete().eq('pattern', w);
    if (error) return toast(errText(error));
    setWords((xs) => xs.filter((x) => x !== w));
  }

  return (
    <>
      <h2 className="h2 mb-1">Фильтр чата</h2>
      <p className="text-sm text-muted mb-3">
        Сообщения с матом и ссылками видят только автор и админ — автор об этом не знает. Твои ссылки не скрываются.
        О каждом скрытом сообщении придёт уведомление в колокольчик.
      </p>
      <div className="card p-4 mb-8">
        <div className="flex gap-2 mb-2">
          <input className="input" placeholder="Слово или корень, напр. пизд*" value={word}
            onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button className="btn-ghost shrink-0" onClick={add}>Добавить</button>
        </div>
        <p className="text-xs text-muted mb-3">
          «слово» — только целиком; «корень*» — с любыми окончаниями; «*корень*» — в любом месте слова.
          Регистр, ё/е, латинские двойники (xуй), точки внутри (х.у.й) и повторы букв учитываются сами.
        </p>
        <button className="btn-ghost w-full" onClick={() => setOpen((v) => !v)}>
          {open ? 'Скрыть список' : `Показать список (${words.length})`}
        </button>
        {open && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {words.map((w) => (
              <span key={w} className="inline-flex items-center gap-1 rounded-full bg-surface2 pl-3 pr-1 text-sm">
                {w}
                <button className="w-9 h-9 grid place-items-center text-muted hover:text-ink" aria-label={`Удалить ${w}`}
                  onClick={() => { if (confirm(`Убрать «${w}» из фильтра?`)) void remove(w); }}>
                  <IconClose size={16} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
