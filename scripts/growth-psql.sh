#!/usr/bin/env bash
# Run SQL on Contabo postgres. Stdin is the SQL. Prints tuples only.
set -euo pipefail
SSH_KEY="${SSH_KEY:-${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}}"
CONTABO_HOST="${CONTABO_HOST:-root@84.247.147.205}"
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=20 -o BatchMode=yes "$CONTABO_HOST" \
  "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -t -A"
