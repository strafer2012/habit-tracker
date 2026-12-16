import { useEffect, useState } from 'react';

// Хеш-роутер: работает на GitHub Pages без настройки сервера.
export type Route =
  | 'today' | 'calendar' | 'stats' | 'habits' | 'habit' | 'rating' | 'chat' | 'settings' | 'admin';

const ROUTES: Route[] = ['today', 'calendar', 'stats', 'habits', 'habit', 'rating', 'chat', 'settings', 'admin'];

function read(): { route: Route; param: string | null } {
  const [r, p] = location.hash.replace(/^#\/?/, '').split('/');
  return { route: (ROUTES.includes(r as Route) ? r : 'today') as Route, param: p ? decodeURIComponent(p) : null };
}

export function navigate(route: Route, param?: string) {
  location.hash = `/${route}${param ? '/' + encodeURIComponent(param) : ''}`;
}

export function useRoute() {
  const [state, setState] = useState(read);
  useEffect(() => {
    const on = () => { setState(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return state;
}
