#!/usr/bin/env bash
# deploy/enable_gunicorn.sh — 把 shuzhou-web 从 Flask 自带服务器切到 gunicorn。
#
# 为什么必须换：
#   Werkzeug 的 ssl_context 会把监听 socket 包成 SSL，握手在 accept 线程里同步做且没有
#   超时。任何一个只建 TCP、不完成握手的连接都能把整个 accept 循环堵死；等 backlog
#   满了，所有人都是 ERR_TIMED_OUT，而进程还活着，systemd 的 Restart=on-failure 抓不到。
#   gunicorn 默认 do_handshake_on_connect=False：握手推迟到请求线程里做，主循环继续
#   accept 并给 arbiter 发心跳；worker 真卡死时 arbiter 会按 --timeout 杀掉重拉。
#
# 为什么只开 1 个 worker：
#   本项目的 users.json / 点数扣费 / 限流计数 / 优化器记录都靠进程内锁，README 明确
#   假设单进程。多 worker 会让扣点丢更新、限流翻倍。并发靠 gthread 的 16 个线程解决。
#
# 用法（服务器上 root）：
#   bash /opt/实用的工具_web/数轴动点_web/deploy/enable_gunicorn.sh
#
# 回滚（回到 Flask 自带服务器）：
#   rm -f /etc/systemd/system/shuzhou-web.service.d/gunicorn.conf \
#     && systemctl daemon-reload && systemctl restart shuzhou-web
set -euo pipefail

APP_DIR="${SHUZHOU_APP_DIR:-/opt/实用的工具_web/数轴动点_web}"
SERVICE="${SHUZHOU_SERVICE:-shuzhou-web}"
PORT="${PORT:-443}"
CERT="${SSL_CERT:-$APP_DIR/ssl/selfsigned.crt}"
KEY="${SSL_KEY:-$APP_DIR/ssl/selfsigned.key}"
DROPIN_DIR="/etc/systemd/system/${SERVICE}.service.d"
DROPIN="$DROPIN_DIR/gunicorn.conf"
PY="$APP_DIR/.venv/bin/python"
GUNICORN="$APP_DIR/.venv/bin/gunicorn"

[ -x "$PY" ] || { echo "REFUSED: venv python not found: $PY" >&2; exit 2; }
[ -f "$CERT" ] || { echo "REFUSED: cert not found: $CERT（先跑 deploy/enable_https.sh）" >&2; exit 3; }
[ -f "$KEY" ] || { echo "REFUSED: key not found: $KEY" >&2; exit 3; }

echo "== [1/4] 安装 gunicorn 到项目 venv =="
if [ ! -x "$GUNICORN" ]; then
    # 走 python -m pip，不直接调 .venv/bin/pip：venv 目录被 mv 过（旧路径 /opt/shuzhou_web），
    # 入口脚本的 shebang 还指着早已不存在的旧解释器，直接调会 bad interpreter。
    # --upgrade pip 会顺带把 pip 自己的 shebang 重写成当前路径，之后 .venv/bin/pip 才可用。
    "$PY" -m pip install -q --upgrade pip 'gunicorn>=21.2,<24'
fi
"$GUNICORN" --version

echo "== [2/4] 写 systemd drop-in（覆盖 ExecStart） =="
mkdir -p "$DROPIN_DIR"
cat > "$DROPIN" <<EOF
[Service]
# 清空基础单元里的 python app.py，再换成 gunicorn。
# workers=1 是硬约束：进程内锁守着 users.json / 点数 / 限流，多 worker 会串账。
# do_handshake_on_connect 保持 gunicorn 默认 False（TLS 握手在请求线程里做）。
ExecStart=
ExecStart=$GUNICORN --workers 1 --worker-class gthread --threads 16 --timeout 15 --graceful-timeout 10 --keep-alive 5 --worker-connections 200 --access-logfile - --bind 0.0.0.0:$PORT --certfile $CERT --keyfile $KEY app:app
EOF
cat "$DROPIN"

echo "== [3/4] 重启并确认进程 =="
systemctl daemon-reload
systemctl restart "$SERVICE"
sleep 2
systemctl is-active "$SERVICE" || true
systemctl --no-pager status "$SERVICE" | head -8
journalctl -u "$SERVICE" -n 12 --no-pager || true

echo "== [4/4] 本机自检（最多重试 5 次） =="
code=""
for _ in 1 2 3 4 5; do
    code=$(curl -ks -o /dev/null --max-time 5 -w '%{http_code}' "https://127.0.0.1:$PORT/" || true)
    [ "$code" = "200" ] && break
    sleep 2
done
echo "GET / -> ${code:-连不上}"
if [ "$code" != "200" ]; then
    echo "自检失败。回滚命令：" >&2
    echo "  rm -f $DROPIN && systemctl daemon-reload && systemctl restart $SERVICE" >&2
    exit 1
fi

echo
echo "完成：shuzhou-web 现在由 gunicorn 托管（1 worker + 16 线程 + gthread）。"
echo "回滚：rm -f $DROPIN && systemctl daemon-reload && systemctl restart $SERVICE"
