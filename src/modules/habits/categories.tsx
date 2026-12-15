import { useMemo } from 'react';
import type { Habit } from '../../lib/types';
import { useStore } from '../../lib/store';

export const DEFAULT_CATEGORIES = ['Тело', 'Голова', 'Блог'];

/** Группы в порядке: Тело, Голова, Блог, затем свои — по порядку привычек */
export function groupByCategory(habits: Habit[]): [string, Habit[]][] {
  const map = new Map<string, Habit[]>();
  for (const c of DEFAULT_CATEGORIES) map.set(c, []);
  for (const h of [...habits].sort((a, b) => a.sort_order - b.sort_order)) {
    if (!map.has(h.category)) map.set(h.category, []);
    map.get(h.category)!.push(h);
  }
  return [...map.entries()].filter(([, list]) => list.length > 0);
}

export function allCategories(habits: Habit[]): string[] {
  const set = new Set(DEFAULT_CATEGORIES);
  habits.forEach((h) => set.add(h.category));
  return [...set];
}

/** Сквозные номера активных привычек: по группам (Тело, Голова, Блог, свои) и порядку внутри.
 *  От дня не зависят; архивные без номера. */
export function habitNumbers(habits: Habit[]): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  for (const [, list] of groupByCategory(habits.filter((h) => !h.archived_at))) {
    for (const h of list) out.set(h.id, ++n);
  }
  return out;
}

export function useHabitNumbers(): Map<string, number> {
  const { habits } = useStore();
  return useMemo(() => habitNumbers(habits), [habits]);
}

/** Номер перед названием */
export function HabitNo({ n }: { n: number | undefined }) {
  if (!n) return null;
  return <span className="text-muted font-medium tabular-nums mr-1.5">{n}.</span>;
}

/** Номер внутри пустого кружка отметки (вариант «В»): у выполненной привычки на его месте галочка. */
export function CircleNo({ n }: { n: number | undefined }) {
  if (!n) return null;
  return <span className={`text-muted font-semibold tabular-nums leading-none ${n >= 100 ? 'text-[10px]' : 'text-xs'}`}>{n}</span>;
}
