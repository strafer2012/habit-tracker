import type { ISODate } from './dates';

export type ScheduleType = 'daily' | 'weekdays' | 'times_per_week' | 'monthdays';

export interface Habit {
  id: string;
  user_id: string;
  title: string;
  category: string;
  schedule_type: ScheduleType;
  weekdays: number[];
  times_per_week: number | null;
  month_days?: number[];        // числа месяца 1..31, 32 = последний день
  month_repeat?: boolean;       // false — разовая (до end_date), потом в архив
  remind_before?: number | null; // напомнить заранее за 1 / 3 / 7 дней
  end_date?: ISODate | null;    // последний день разовой привычки
  start_date: ISODate;
  archived_at: ISODate | null;
  sort_order: number;
  note: string | null;
  pause_from: ISODate | null;
  pause_to: ISODate | null;
  is_public: boolean;
  remind_at?: string | null;  // «HH:MM:SS» по местному времени, null — без напоминания
  copied_from?: string | null; // у кого взята («Взять себе»), ставит только сервер
  created_at?: string;
}

export interface HabitLog {
  habit_id: string;
  date: ISODate;
  done: boolean;
  note?: string | null;
}

export type Theme = 'dark' | 'light' | 'auto';

export interface Profile {
  user_id: string;
  nickname: string;
  avatar: string | null;
  role: 'admin' | 'member';
  theme: Theme;
  show_in_leaderboard: boolean;
  xp_total: number;
  level: number;
  blocked: boolean;
}

export interface Settings {
  user_id: string;
  timezone: string;
  soft_streak: boolean;
  auto_posts: boolean;
  chat_read_at: string;
  chat_seen_at?: string | null;
  notes_read_at?: string;
  summary_at?: string | null; // вечерняя сводка пушем, null — выключена
  chat_reply_push?: boolean;  // пуш, когда в чате ответили тебе
  rating_asked?: boolean;     // уже решал про участие в рейтинге
}

export interface Summary {
  xp_total: number;
  level: number;
  level_floor: number;
  level_next: number;
  xp_today: number;
  win_current: number;
  win_best: number;
  perfect_days: number;
}
