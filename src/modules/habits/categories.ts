import type { Habit } from '../../lib/types';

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
