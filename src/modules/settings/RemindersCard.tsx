import { useEffect, useState } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { updateSettings, useStore } from '../../lib/store';
import { Toggle, toast } from '../../lib/ui';
import { isAndroid, kickPush, usePush } from '../../lib/push';

/** Настройки → Напоминания: включить пуши на этом устройстве, тест, вечерняя сводка */
export function RemindersCard() {
  const s = useStore();
  const st = s.settings!;
  const { state, enable, disable } = usePush();
  const [devices, setDevices] = useState<number | null>(null);
  const reminded = s.habits.filter((h) => !h.archived_at && h.remind_at).length;

  useEffect(() => {
    supabase.from('push_subscriptions').select('id', { count: 'exact', head: true })
      .then(({ count }) => setDevices(count ?? 0));
  }, [state]);

  const act = (fn: () => Promise<void>) => () => { fn().catch((e) => toast(errText(e))); };

  async function test() {
    const { data, error } = await supabase.rpc('push_test');
    if (error) throw error;
    kickPush();
    toast(data ? 'Отправили — уведомление придёт в течение минуты' : 'Нет устройств с включёнными напоминаниями');
  }

  return (
    <section className="card p-4 mb-4">
      <div className="font-bold mb-1">Напоминания</div>
      <p className="text-sm text-muted mb-3">
        Время напоминания задаётся в каждой привычке. Пуш приходит, только если привычка ещё не отмечена.
        {reminded > 0 && <> Сейчас с напоминанием: {reminded}.</>}
      </p>

      {state === 'loading' && <div className="text-muted text-sm mb-3">Подожди…</div>}

      {state === 'on' && (
        <>
          <div className="rounded-xl bg-sel/10 border border-sel/40 px-3 py-2.5 text-sm font-semibold mb-3">
            ✅ Включены на этом устройстве{devices && devices > 1 ? ` (всего устройств: ${devices})` : ''}
          </div>
          <div className="grid grid-cols-2 gap-2 mb-1">
            <button className="btn-ghost" onClick={act(test)}>Тест</button>
            <button className="btn-ghost text-muted" onClick={act(async () => { await disable(); toast('Напоминания на этом устройстве выключены'); })}>Выключить</button>
          </div>
        </>
      )}

      {state === 'off' && (
        <>
          {!!devices && <p className="text-xs text-muted mb-2">Включены на других устройствах: {devices}.</p>}
          <button className="btn-gold w-full" onClick={act(async () => {
            await enable();
            toast('Готово! Проверь кнопкой «Тест»');
          })}>🔔 Включить на этом устройстве</button>
        </>
      )}

      {state === 'denied' && (
        <div className="text-sm rounded-xl bg-surface2 p-3">
          <b>Уведомления запрещены для трекера.</b>{' '}
          {isAndroid()
            ? 'Разреши их: значок замка слева от адреса → «Уведомления» → «Разрешить». Если трекер установлен на экран — Настройки телефона → Приложения → Формула (или Chrome) → Уведомления.'
            : 'Разреши их в настройках браузера или телефона для этого сайта и обнови страницу.'}
        </div>
      )}

      {state === 'ios-install' && (
        <div className="text-sm rounded-xl bg-surface2 p-3">
          <b>На iPhone напоминания работают, когда трекер добавлен на экран «Домой».</b>
          <ol className="list-decimal ml-5 mt-2 flex flex-col gap-1 text-muted">
            <li>Открой трекер в Safari.</li>
            <li>Нажми «Поделиться» (квадрат со стрелкой) → «На экран Домой».</li>
            <li>Запусти трекер со значка и включи напоминания здесь.</li>
          </ol>
          <p className="text-xs text-muted mt-2">Нужна iOS 16.4 или новее.</p>
        </div>
      )}

      {state === 'unsupported' && (
        <div className="text-sm rounded-xl bg-surface2 p-3">
          Этот браузер не умеет показывать уведомления. Открой трекер в Chrome на Android или добавь его на экран «Домой» на iPhone.
        </div>
      )}

      <div className="border-t border-line/60 mt-4">
        <Toggle checked={!!st.summary_at} onChange={(v) => updateSettings({ summary_at: v ? '21:00' : null })}
          label="🌙 Вечерняя сводка" hint="В выбранное время: сколько сделано за день и что осталось. Если всё сделано — не придёт." />
        {st.summary_at && (
          <label className="flex items-center justify-between gap-3 pb-2">
            <span className="text-muted">Во сколько</span>
            <input type="time" className="input !w-40 text-center font-bold text-lg tabular-nums" value={st.summary_at.slice(0, 5)}
              onChange={(e) => e.target.value && updateSettings({ summary_at: e.target.value })} aria-label="Время сводки" />
          </label>
        )}
      </div>

      <div className="border-t border-line/60">
        <Toggle checked={st.chat_reply_push !== false} onChange={(v) => updateSettings({ chat_reply_push: v })}
          label="💬 Ответы в чате" hint="Пуш, когда кто-то ответил именно тебе. Если чат открыт, не придёт. В колокольчике ответ останется в любом случае." />
      </div>

      {isAndroid() && state === 'on' && (
        <p className="text-xs text-muted mt-2">Если напоминания опаздывают — сними для Chrome ограничения экономии батареи в настройках телефона.</p>
      )}
    </section>
  );
}
