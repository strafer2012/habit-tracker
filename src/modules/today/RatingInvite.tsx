import { flagOn, updateProfile, updateSettings, useStore } from '../../lib/store';
import { toast } from '../../lib/ui';

/** Один раз предлагаем участвовать в рейтинге тем, кто ещё не решал (зарегистрировались до галочки) */
export function RatingInvite() {
  const s = useStore();
  if (!flagOn('leaderboard') || !s.profile || !s.settings) return null;
  if (s.profile.show_in_leaderboard || s.settings.rating_asked !== false) return null;
  const yes = async () => {
    await updateProfile({ show_in_leaderboard: true });
    await updateSettings({ rating_asked: true });
    toast('Ты в рейтинге 🏆');
  };
  return (
    <section className="card p-4 mb-4 border-sel/60" aria-labelledby="rating-invite">
      <div id="rating-invite" className="font-bold text-lg">🏆 Участвовать в рейтинге?</div>
      <p className="text-sm text-muted mt-1 mb-3">
        Другие участники увидят твой ник, уровень, очки, серии, процент плана и сколько сделано за сегодня. Названия привычек скрыты. Выключить можно в Настройках.
      </p>
      <div className="flex gap-2">
        <button className="btn-gold flex-1" onClick={() => void yes()}>Участвовать</button>
        <button className="btn-ghost flex-1" onClick={() => void updateSettings({ rating_asked: true })}>Не сейчас</button>
      </div>
    </section>
  );
}
