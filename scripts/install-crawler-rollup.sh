#!/usr/bin/env bash
# Install the nightly crawler roll-up on Contabo. Safe to re-run.
set -euo pipefail
KEY="${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}"
HOST="${LARISID_SSH_HOST:-root@84.247.147.205}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
INFRA="${LARISID_INFRA:-$HOME/larisid-infra}"
SRC="$INFRA/scripts/crawler-rollup.py"
if [[ ! -f "$SRC" ]]; then
  echo "Missing $SRC" >&2
  exit 1
fi
ssh -i "$KEY" -o ConnectTimeout=20 -o BatchMode=yes "$HOST" "mkdir -p /root/larisid-infra/scripts /root/larisid-infra/docker/volumes/logs/caddy"
scp -i "$KEY" -o BatchMode=yes "$SRC" "$HOST:/root/larisid-infra/scripts/crawler-rollup.py"
ssh -i "$KEY" -o BatchMode=yes "$HOST" bash -s <<'REMOTE'
set -euo pipefail
chmod 755 /root/larisid-infra/scripts/crawler-rollup.py
# 18:10 UTC = 01:10 WIB
(crontab -l 2>/dev/null | grep -v crawler-rollup.py; echo '10 18 * * * /usr/bin/python3 /root/larisid-infra/scripts/crawler-rollup.py >> /var/log/crawler-rollup.log 2>&1') | crontab -
crontab -l | grep crawler-rollup
REMOTE
echo "OK — crawler roll-up installed"
