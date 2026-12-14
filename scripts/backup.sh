#!/usr/bin/env bash
# Бэкап данных Supabase в зашифрованный архив 7z (AES-256, имена файлов тоже скрыты).
# Использование: BACKUP_PASSPHRASE=... scripts/backup.sh <папка-вывода> [--remote]
#   --remote — связанный облачный проект (нужны SUPABASE_ACCESS_TOKEN и SUPABASE_DB_PASSWORD),
#   без флага — локальная база (для проверки).
set -euo pipefail
OUT="${1:?папка вывода}"
TARGET=()
if [[ "${2:-}" == "--remote" ]]; then TARGET=(--remote -p "$SUPABASE_DB_PASSWORD"); fi
: "${BACKUP_PASSPHRASE:?Нет BACKUP_PASSPHRASE — без шифрования бэкап не сохраняем}"

STAMP="$(date -u +%Y-%m-%d)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
DIR="$WORK/habit-tracker-backup-$STAMP"
mkdir -p "$DIR" "$OUT"

# Сессии и одноразовые токены входа не сохраняем: они не нужны и это лишний риск
EXCL=auth.sessions,auth.refresh_tokens,auth.audit_log_entries,auth.mfa_amr_claims,auth.flow_state,auth.one_time_tokens

supabase db dump "${TARGET[@]}" --data-only --use-copy --schema public,auth -x "$EXCL" -f "$DIR/data.sql"
supabase db dump "${TARGET[@]}" --schema public -f "$DIR/schema.sql"

# Санити-проверка: в выгрузке есть основные таблицы
for t in '"auth"."users"' '"public"."habits"' '"public"."habit_logs"' '"public"."profiles"'; do
  grep -q "^COPY $t" "$DIR/data.sql" || { echo "В выгрузке нет таблицы $t" >&2; exit 1; }
done

cat > "$DIR/restore-pre.sql" <<'SQL'
-- Выполнить перед data.sql на базе, где уже применены миграции (см. BACKUP.md)
set session_replication_role = replica;
truncate public.xp_config, public.badges, public.feature_flags cascade;
SQL

{
  echo "Бэкап трекера привычек, $STAMP (UTC)"
  echo "Строк в таблицах:"
  awk '/^COPY /{t=$2; n=0; next} /^\\\.$/{if(t!="" && n>0)print "  "t": "n; t=""; next} t!=""{n++}' "$DIR/data.sql"
} > "$DIR/README.txt"

ARCHIVE="$OUT/habit-tracker-backup-$STAMP.7z"
rm -f "$ARCHIVE"
7z a -t7z -mx=9 -mhe=on -p"$BACKUP_PASSPHRASE" "$ARCHIVE" "$DIR" > /dev/null
# Проверка: архив открывается этим паролем
7z t -p"$BACKUP_PASSPHRASE" "$ARCHIVE" > /dev/null
cat "$DIR/README.txt"
ls -la "$ARCHIVE"
