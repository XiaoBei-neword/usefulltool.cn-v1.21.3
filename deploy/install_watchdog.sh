#!/usr/bin/env bash
# deploy/install_watchdog.sh — 给 shuzhou-web 装本地健康检查看门狗。
#
# 为什么需要：服务进程可能「活着但不再 accept」（例如卡在 TLS 握手、死锁、线程耗尽）。
# systemd 的 Restart=on-failure 只在进程退出时生效，看不到这种假活。看门狗每 20 秒
# 从本机 curl 一次 443，连续 2 次拿不到 200 就 systemctl restart，宕机时间从数小时
# 缩到 1 分钟左右。
#
# 用法（服务器上 root）：
#   bash /opt/实用的工具_web/数轴动点_web/deploy/install_watchdog.sh
#
# 卸载：
#   systemctl disable --now shuzhou-web-health.timer \
#     && rm -f /etc/systemd/system/shuzhou-web-health.service \
#              /etc/systemd/system/shuzhou-web-health.timer \
#              /usr/local/bin/shuzhou-web-healthcheck.sh \
#     && systemctl daemon-reload
set -euo pipefail

SERVICE="${SHUZHOU_SERVICE:-shuzhou-web}"
URL="${SHUZHOU_HEALTH_URL:-https://127.0.0.1/}"
SCRIPT="/usr/local/bin/${SERVICE}-healthcheck.sh"
UNIT_SVC="/etc/systemd/system/${SERVICE}-health.service"
UNIT_TIMER="/etc/systemd/system/${SERVICE}-health.timer"

cat > "$SCRIPT" <<'EOF'
#!/bin/bash
# 连续 2 次非 200 才重启，避免单次抖动（例如正好赶上服务重启）误杀。
set -u
SERVICE="${SHUZHOU_SERVICE:-shuzhou-web}"
URL="${SHUZHOU_HEALTH_URL:-https://127.0.0.1/}"
STATE="/run/${SERVICE}-health.fail"
LOG="/var/log/${SERVICE}-health.log"

code=$(curl -ks -o /dev/null --max-time 5 -w '%{http_code}' "$URL" 2>/dev/null || true)
if [ "$code" = "200" ]; then
    rm -f "$STATE"
    exit 0
fi

n=$(( $(cat "$STATE" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$STATE"
echo "$(date '+%F %T') fail=$n code=${code:-timeout}" >> "$LOG"
if [ "$n" -ge 2 ]; then
    echo "$(date '+%F %T') restarting $SERVICE" >> "$LOG"
    systemctl restart "$SERVICE"
    rm -f "$STATE"
fi
EOF
chmod 755 "$SCRIPT"

cat > "$UNIT_SVC" <<EOF
[Unit]
Description=${SERVICE} local healthcheck
After=${SERVICE}.service

[Service]
Type=oneshot
Environment=SHUZHOU_SERVICE=${SERVICE}
Environment=SHUZHOU_HEALTH_URL=${URL}
ExecStart=$SCRIPT
EOF

cat > "$UNIT_TIMER" <<EOF
[Unit]
Description=Run ${SERVICE} healthcheck every 20s

[Timer]
OnBootSec=1min
OnUnitActiveSec=20s
AccuracySec=1s

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now "${SERVICE}-health.timer"
systemctl --no-pager status "${SERVICE}-health.timer" | head -8

echo
echo "完成。手动跑一次检查：systemctl start ${SERVICE}-health.service"
echo "看失败日志：cat /var/log/${SERVICE}-health.log"
echo "看定时器：systemctl list-timers ${SERVICE}-health.timer --no-pager"
