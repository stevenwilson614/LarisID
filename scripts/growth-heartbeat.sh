#!/usr/bin/env bash
# Record that a growth-loop job ran. Uses the same SSH+psql path as fetch-coverage.sh.
# Usage: bash scripts/growth-heartbeat.sh <job_name> <true|false> [detail]
set -euo pipefail
JOB="${1:-}"
OK="${2:-}"
DETAIL="${3:-}"
if [[ -z "$JOB" || -z "$OK" ]]; then
  echo "Usage: bash scripts/growth-heartbeat.sh <job_name> <true|false> [detail]" >&2
  exit 1
fi
SSH_KEY="${SSH_KEY:-${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}}"
CONTABO_HOST="${CONTABO_HOST:-root@84.247.147.205}"
SQL="$(python3 - "$JOB" "$OK" "$DETAIL" <<'PY'
import sys
job, ok, detail = sys.argv[1], sys.argv[2], sys.argv[3]
def lit(s):
    return "'" + s.replace("'", "''") + "'"
flag = "true" if ok.lower() in ("1", "true", "ok", "yes") else "false"
print(f"select public.growth_record_job({lit(job)}, {flag}, {lit(detail)});")
PY
)"
printf '%s\n' "$SQL" | ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=20 -o BatchMode=yes "$CONTABO_HOST" \
  "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1"
