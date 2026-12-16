import { useEffect, useState } from 'react';
import { Toggle } from '../../lib/ui';
import { navigate } from '../../lib/router';
import { pushState, type PushState } from '../../lib/push';

/** Напоминание о привычке: время по местному часовому поясу */
export function ReminderField({ on, setOn, time, setTime }: {
  on: boolean; setOn: (v: boolean) => void; time: string; setTime: (t: string) => void;
}) {
  const [push, setPush] = useState<PushState>('loading');
  useEffect(() => { void pushState().then(setPush); }, []);
  return (
    <div className="card px-4 mb-4">
      <Toggle checked={on} onChange={setOn} label="⏰ Напоминание"
        hint="Придёт пушем на телефон, только если привычка ещё не отмечена." />
      {on && (
        <div className="pb-4">
          <label className="flex items-center justify-between gap-3">
            <span className="text-muted">Во сколько</span>
            <input type="time" className="input !w-40 text-center font-bold text-lg tabular-nums" value={time}
              onChange={(e) => setTime(e.target.value)} required aria-label="Время напоминания" />
          </label>
          {push !== 'on' && push !== 'loading' && (
            <p className="text-xs text-muted mt-3">
              На этом устройстве напоминания пока не включены.{' '}
              <button type="button" className="text-sel font-semibold underline" onClick={() => navigate('settings')}>Включить в Настройках</button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
