import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { configured } from './lib/supabase';
import { useStore, flagOn, isAdmin, updateProfile } from './lib/store';
import { useRoute, navigate, type Route } from './lib/router';
import { nextTheme, storedTheme } from './lib/theme';
import { Avatar, ToastHost } from './lib/ui';
import { Logo } from './lib/Logo';
import {
  IconAuto, IconCalendar, IconChat, IconCloudOff, IconList, IconMoon, IconStats, IconSun, IconToday, IconTrophy,
} from './lib/icons';
import { LoginScreen } from './modules/auth/LoginScreen';
import { NewPasswordScreen } from './modules/auth/NewPasswordScreen';
import { useRecovery } from './modules/auth/recovery';
import { TodayScreen } from './modules/today/TodayScreen';
const CalendarScreen = lazy(() => import('./modules/calendar/CalendarScreen').then((m) => ({ default: m.CalendarScreen })));
const StatsScreen = lazy(() => import('./modules/stats/StatsScreen').then((m) => ({ default: m.StatsScreen })));
import { HabitsScreen } from './modules/habits/HabitsScreen';
const HabitCard = lazy(() => import('./modules/habits/HabitCard').then((m) => ({ default: m.HabitCard })));
const LeaderboardScreen = lazy(() => import('./modules/leaderboard/LeaderboardScreen').then((m) => ({ default: m.LeaderboardScreen })));
const ChatScreen = lazy(() => import('./modules/chat/ChatScreen').then((m) => ({ default: m.ChatScreen })));
import { useChatUnread } from './modules/chat/useChatUnread';
import { Bell } from './modules/notifications/Bell';
import { syncPush } from './lib/push';
const SettingsScreen = lazy(() => import('./modules/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })));
const AdminScreen = lazy(() => import('./modules/admin/AdminScreen').then((m) => ({ default: m.AdminScreen })));

export function App() {
  const s = useStore();
  const recovering = useRecovery();
  if (!configured) return <NotConfigured />;
  if (s.status === 'loading') return <Splash />;
  if (s.status === 'signedOut') return <><LoginScreen /><ToastHost /></>;
  if (recovering) return <><NewPasswordScreen email={s.email ?? null} /><ToastHost /></>;
  if (!s.profile) return <Splash text="Нет связи с сервером. Подключись к интернету для первого входа." />;
  return <Shell />;
}

function Shell() {
  const { route, param } = useRoute();
  const s = useStore();
  const unread = useChatUnread(route === 'chat');
  const chatOn = flagOn('chat');
  const ratingOn = flagOn('leaderboard');

  // пуш-напоминания: привязать устройство к аккаунту; переход по нажатию на уведомление
  const uid = useStore().userId;
  useEffect(() => { if (uid) void syncPush(); }, [uid]);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'open' && typeof e.data.url === 'string') {
        const hash = e.data.url.split('#')[1];
        if (hash) location.hash = hash;
      }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);

  useEffect(() => {
    if ((route === 'chat' && !chatOn) || (route === 'rating' && !ratingOn) || (route === 'admin' && !isAdmin())) {
      navigate('today');
    }
  }, [route, chatOn, ratingOn]);

  const screens: Record<Route, ReactNode> = {
    today: <TodayScreen />,
    calendar: <CalendarScreen param={param} />,
    stats: <StatsScreen />,
    habits: <HabitsScreen />,
    habit: <HabitCard key={param ?? ''} id={param ?? ''} />,
    rating: <LeaderboardScreen />,
    chat: <ChatScreen />,
    settings: <SettingsScreen />,
    admin: <AdminScreen />,
  };

  const tabs: { route: Route; label: string; icon: ReactNode; badge?: number }[] = [
    { route: 'today', label: 'Сегодня', icon: <IconToday /> },
    { route: 'calendar', label: 'Календарь', icon: <IconCalendar /> },
    { route: 'stats', label: 'Статистика', icon: <IconStats /> },
    { route: 'habits', label: 'Привычки', icon: <IconList /> },
    ...(ratingOn ? [{ route: 'rating' as Route, label: 'Рейтинг', icon: <IconTrophy /> }] : []),
    ...(chatOn ? [{ route: 'chat' as Route, label: 'Чат', icon: <IconChat />, badge: unread }] : []),
  ];

  const theme = s.profile?.theme ?? storedTheme();
  const ThemeIcon = theme === 'dark' ? IconMoon : theme === 'light' ? IconSun : IconAuto;
  const themeLabel = theme === 'dark' ? 'Тёмная тема' : theme === 'light' ? 'Светлая тема' : 'Тема как в системе';

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 bg-bg/60 backdrop-blur-md pt-safe">
        <div className="max-w-xl mx-auto w-full flex items-center justify-between px-4 h-14">
          <a href="#/today" className="flex items-center h-[34px] min-w-0" aria-label="Формула Дисциплины — на главную">
            <span className="block rounded-[8px] shadow-[0_0_14px_rgba(217,166,64,0.35)]"><Logo size={34} /></span>
            <span aria-hidden="true" className="mx-[10px] w-[1.5px] h-[28px] shrink-0"
              style={{ background: 'linear-gradient(180deg, transparent, rgb(var(--gold)) 30%, rgb(var(--gold)) 70%, transparent)' }} />
            <span className="flex flex-col justify-center gap-[3px] uppercase whitespace-nowrap">
              <span className="text-[7px] leading-[7px] font-extrabold tracking-[3.3px] text-gold">ФОРМУЛА</span>
              <span className="text-[16px] leading-[16px] font-black tracking-[0.4px] text-ink">ДИСЦИПЛИНЫ</span>
            </span>
          </a>
          <div className="flex items-center gap-1">
            {(s.pending.length > 0 || !s.online) && (
              <span className="flex items-center gap-1 text-xs text-muted px-2" title={s.pending.length > 0 ? 'Есть изменения, которые ещё не отправлены' : 'Нет сети'} role="status" aria-label={s.pending.length > 0 ? 'не синхронизировано' : 'офлайн'}>
                <IconCloudOff size={18} />
                <span className="hidden min-[420px]:inline">{s.pending.length > 0 ? 'не синхронизировано' : 'офлайн'}</span>
              </span>
            )}
            <Bell />
            <button
              className="w-11 h-11 grid place-items-center rounded-full text-muted hover:text-ink"
              onClick={() => updateProfile({ theme: nextTheme(theme) })}
              aria-label={`${themeLabel}. Переключить`}
              title={themeLabel}
            >
              <ThemeIcon />
            </button>
            <button className="w-11 h-11 grid place-items-center rounded-full" onClick={() => navigate('settings')} aria-label="Профиль и настройки">
              <Avatar value={s.profile?.avatar} size={32} />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 pb-[88px]">
        <Suspense fallback={<div className="p-6 text-muted">Загрузка…</div>}>{screens[route]}</Suspense>
      </main>

      <nav className="fixed bottom-0 inset-x-0 z-40 bg-nav backdrop-blur border-t border-line pb-safe">
        <div className="max-w-xl mx-auto flex">
          {tabs.map((t) => {
            const active = route === t.route || (route === 'habit' && t.route === 'habits');
            return (
              <a
                key={t.route}
                href={`#/${t.route}`}
                className={`relative flex-1 min-w-0 overflow-hidden flex flex-col items-center justify-center gap-1 h-[64px] text-[10px] min-[380px]:text-[10.5px] font-semibold tracking-tight
                  ${active ? 'text-goldink font-bold' : 'text-muted'}`}
                aria-current={active ? 'page' : undefined}
              >
                {t.icon}
                <span className="whitespace-nowrap">{t.label}</span>
                {!!t.badge && (
                  <span className="absolute top-2 left-1/2 ml-2 min-w-[18px] h-[18px] px-1 rounded-full gold-grad text-onGold text-[11px] font-bold grid place-items-center">
                    {t.badge > 99 ? '99+' : t.badge}
                  </span>
                )}
              </a>
            );
          })}
        </div>
      </nav>
      <ToastHost />
    </div>
  );
}

function Splash({ text }: { text?: string }) {
  return (
    <div className="min-h-screen grid place-items-center p-8 text-center">
      <div>
        <img src={`${import.meta.env.BASE_URL}icons/logo-dark.svg`} alt="Формула Дисциплины"
          width={112} height={112} className="mx-auto mb-5 rounded-[26px] shadow-[0_0_40px_rgba(217,166,64,0.25)]" />
        <div className="text-muted">{text ?? 'Загрузка…'}</div>
      </div>
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="min-h-screen grid place-items-center p-8">
      <div className="card p-6 max-w-md">
        <div className="h2 mb-2">Сайт ещё не подключён к базе</div>
        <p className="text-muted">Нужно задать VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY (см. SETUP.md).</p>
      </div>
    </div>
  );
}
