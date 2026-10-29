#!/bin/bash
# deploy_release.sh — OPS-B server-side release installer.
# Hard gate: refuses to touch anything unless CONFIRM_DEPLOY=1.
# Never uses scp/ssh (runs on the target host); backups before overwrite;
# rejects packages that contain any private config file.
set -euo pipefail

REL="${1:?usage: bash deploy_release.sh <release.tar>}"
TARGET="${SHUZHOU_TARGET:-/opt/实用的工具_web/数轴动点_web}"
BACKUP_DIR="${BACKUP_DIR:-/root}"
SERVICE="${SHUZHOU_SERVICE:-shuzhou-web}"

if [ "${CONFIRM_DEPLOY:-0}" != "1" ]; then
    echo "REFUSED: set CONFIRM_DEPLOY=1 to deploy (got '${CONFIRM_DEPLOY:-unset}')"
    exit 2
fi

if [ ! -f "$REL" ]; then
    echo "REFUSED: release tar not found: $REL"
    exit 4
fi

if tar -tf "$REL" | grep -qE '(^|/)(users\.json|secret_key\.txt|ai_config\.json|admin_token\.txt|admins\.txt)$'; then
    echo "REFUSED: package contains private config files"
    exit 3
fi

if [ ! -d "$TARGET" ]; then
    echo "REFUSED: target dir missing: $TARGET"
    exit 5
fi

TS="$(date +%m%d_%H%M%S)"
BACKUP="$BACKUP_DIR/shuzhou_backup_$TS.tar"
mkdir -p "$BACKUP_DIR"
tar -cf "$BACKUP" -C "$TARGET" --exclude=./.venv .
echo "backup: $BACKUP"

tar -xf "$REL" -C "$TARGET"

if command -v systemctl >/dev/null 2>&1; then
    systemctl restart "$SERVICE"
    sleep 2
    systemctl is-active "$SERVICE"
else
    echo "WARN: systemctl not available, skipped restart (manual restart required)"
fi

echo "DEPLOY DONE target=$TARGET backup=$BACKUP"
echo "rollback: tar -xf $BACKUP -C $TARGET && (systemctl restart $SERVICE || true)"
