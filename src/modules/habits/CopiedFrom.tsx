import { useEffect } from 'react';
import { person, syncPeople, usePeopleVersion } from '../../lib/people';

/** Ник автора, у которого взята привычка (из общего кеша участников) */
export function useAuthorName(id: string | null | undefined): string | null {
  usePeopleVersion();
  useEffect(() => { if (id) void syncPeople([id]); }, [id]);
  return id ? person(id)?.nickname ?? null : null;
}

/** Золотой ярлык «↪ Ник» рядом с названием */
export function CopiedChip({ id }: { id: string | null | undefined }) {
  const name = useAuthorName(id);
  if (!name) return null;
  return (
    <span className="inline-block align-[1px] ml-1.5 px-1.5 py-px rounded-md bg-sel/15 text-sel text-[11px] font-bold whitespace-nowrap"
      title={`Взята у участника ${name}`}>↪ {name}</span>
  );
}

/** Строка в редакторе привычки */
export function CopiedFrom({ id }: { id: string }) {
  const name = useAuthorName(id);
  if (!name) return null;
  return <p className="text-sm text-muted -mt-1 mb-4">↪ Взята у участника <b className="text-sel">{name}</b></p>;
}
