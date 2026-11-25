#!/usr/bin/env bash
# Apply cloudsql/migrations/*.sql to a PostgreSQL database with psql.
#
#   DB_URL=postgresql://user:pass@host:5432/db  cloudsql/migrate.sh plan|apply
#
#   plan  — list the migrations that are not yet recorded; runs no migration SQL.
#   apply — run each pending migration in its own transaction (psql -1) and record
#           it in the SAME transaction, so a failed file leaves nothing behind.
#
# History lives in rc_migrations.schema_migrations (version, name, statements).
# Files run in filename order; the version is the part before the first underscore.
# A recorded version with no file is reported as drift and fails the run.
set -euo pipefail

MODE="${1:-plan}"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/migrations"
: "${DB_URL:?DB_URL is not set}"

case "$MODE" in plan|apply) ;; *) echo "usage: $0 plan|apply" >&2; exit 2 ;; esac

q() { psql "$DB_URL" -X -v ON_ERROR_STOP=1 -tAq "$@"; }

shopt -s nullglob
files=("$DIR"/*.sql)
[ "${#files[@]}" -gt 0 ] || { echo "no migrations in $DIR" >&2; exit 1; }

# The schema the history lives in.
HIST="rc_migrations"

# Read-only until we know there is something to apply.
if [ "$(q -c "select to_regclass('$HIST.schema_migrations') is not null")" = "t" ]; then
  recorded="$(q -c "select version from $HIST.schema_migrations order by version")"
else
  recorded=""
fi

# Drift: recorded on the target but no longer in the repo.
local_versions="$(for f in "${files[@]}"; do basename "$f" | cut -d_ -f1; done | sort)"
drift="$(comm -23 <(printf '%s\n' "$recorded" | sed '/^$/d' | sort) <(printf '%s\n' "$local_versions"))"
if [ -n "$drift" ]; then
  echo "::error::Recorded on the target but missing from cloudsql/migrations: $(echo $drift)" >&2
  exit 1
fi

pending=()
for f in "${files[@]}"; do
  v="$(basename "$f" | cut -d_ -f1)"
  if ! printf '%s\n' "$recorded" | grep -qx "$v"; then pending+=("$f"); fi
done

echo "migrations in repo: ${#files[@]}, already applied: $((${#files[@]} - ${#pending[@]})), pending: ${#pending[@]}"
for f in ${pending[@]+"${pending[@]}"}; do echo "  • $(basename "$f")"; done
[ "$MODE" = "apply" ] && [ "${#pending[@]}" -gt 0 ] || exit 0

q -c "create schema if not exists $HIST;
      create table if not exists $HIST.schema_migrations (
        version text primary key, statements text[], name text);"

for f in "${pending[@]}"; do
  base="$(basename "$f" .sql)"
  v="${base%%_*}"
  name="${base#*_}"
  case "$v$name" in *[!A-Za-z0-9_]*) echo "unsafe migration file name: $base" >&2; exit 1 ;; esac
  echo "Applying $base ..."
  psql "$DB_URL" -X -v ON_ERROR_STOP=1 -q --single-transaction \
    -f "$f" \
    -c "insert into $HIST.schema_migrations (version, name) values ('$v', '$name')" \
    >/dev/null
done
echo "Applied ${#pending[@]} migration(s)."
