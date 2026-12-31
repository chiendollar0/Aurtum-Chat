#!/usr/bin/env bash
# Chạy migration trên một database tạm rồi kiểm tra quyền. Cần Postgres 15+; dùng biến PG* chuẩn.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
DB="autumn_test_$$"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
drop() {
  "${PSQL[@]}" -d postgres -c "drop database if exists $DB" -c 'drop role if exists anon, authenticated, service_role' >/dev/null 2>&1 || true
}
trap drop EXIT
"${PSQL[@]}" -d postgres -c "create database $DB"
"${PSQL[@]}" -d "$DB" -f tests/sql/baseline.sql
for f in supabase/migrations/{005,006,2026}*.sql; do
  echo "→ $f"
  "${PSQL[@]}" -d "$DB" -f "$f"
done
# Chạy lại migration mới nhất để chắc chắn không lỗi khi áp dụng hai lần
"${PSQL[@]}" -d "$DB" -f supabase/migrations/20261221000200_release_hardening.sql
"${PSQL[@]}" -d "$DB" -o /dev/null -f tests/sql/release_hardening_test.sql
echo "SQL: đạt"
