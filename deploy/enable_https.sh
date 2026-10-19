#!/usr/bin/env bash
# deploy/enable_https.sh — 一键给现网 shuzhou-web 开自签 HTTPS（Flask 直接跑 TLS，:5000 转 https）
# Q-coding 出具 2026-10-19。在服务器上以 root 执行：
#   bash enable_https.sh [公网IP]        # 默认 47.116.140.253
# 幂等：证书已存在则跳过签发，只确保 drop-in + 重启。
# 回退纯 HTTP：删 drop-in 文件 + daemon-reload + restart 即可（见文末）。
set -euo pipefail

IP="${1:-47.116.140.253}"
SVC=shuzhou-web
APP_DIR="${SHUZHOU_APP_DIR:-}"
[ -z "$APP_DIR" ] && for d in /opt/实用的工具_web/数轴动点_web /opt/shuzhou_web; do [ -d "$d" ] && APP_DIR="$d" && break; done
[ -n "$APP_DIR" ] || { echo "错误：找不到应用目录（/opt/… ），用 SHUZHOU_APP_DIR=.. 指定" >&2; exit 1; }

SSL_DIR="$APP_DIR/ssl"
CRT="$SSL_DIR/selfsigned.crt"
KEY="$SSL_DIR/selfsigned.key"
DAYS=397   # 浏览器对新签证书常见上限内，自签虽不受信仍稳妥
UNIT_DIR="/etc/systemd/system/${SVC}.service.d"

echo "== [1/4] 证书目录与自签证书 =="
mkdir -p "$SSL_DIR"; chmod 700 "$SSL_DIR"
if [ -f "$CRT" ] && [ -f "$KEY" ]; then
  echo "  已存在 $CRT，跳过签发（如需重签先删 $SSL_DIR 下两文件）"
else
  command -v openssl >/dev/null || { echo "  错误：缺 openssl（apt-get install -y openssl）" >&2; exit 1; }
  openssl req -x509 -newkey rsa:2048 -nodes -days "$DAYS" \
    -keyout "$KEY" -out "$CRT" \
    -subj "/CN=$IP" \
    -addext "subjectAltName=IP:$IP,DNS:localhost" \
    -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
    -addext "extendedKeyUsage=serverAuth" 2>/dev/null
  chmod 600 "$KEY"; chmod 644 "$CRT"
  echo "  已签 $CRT / $KEY（SAN=IP:$IP，$DAYS 天）"
fi

echo "== [2/4] systemd drop-in 注入 SSL 环境 =="
mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/https.conf" <<EOF
[Service]
Environment=SSL_CERT=$CRT
Environment=SSL_KEY=$KEY
EOF
systemctl daemon-reload
echo "  写入 $UNIT_DIR/https.conf 并 daemon-reload"

echo "== [3/4] 重启 =="
systemctl restart "$SVC"; sleep 3
systemctl is-active "$SVC" >/dev/null && echo "  服务 active" || { echo "  ❌ 服务未起，回退：见脚本末尾；journalctl -u $SVC -n 20" >&2; exit 1; }

echo "== [4/4] 自检 =="
code=$(curl -sk -o /dev/null -w "%{http_code}" "https://127.0.0.1:5000/")
echo "  curl -k https://127.0.0.1:5000/ -> $code  (期望 200)"
code2=$(curl -sk -o /dev/null -w "%{http_code}" "https://127.0.0.1:5000/prompt-optimizer")
echo "  /prompt-optimizer -> $code2  (期望 302 未登录跳转)"
[ "$code" = "200" ] || { echo "  ❌ https 未就绪，检查上面日志" >&2; exit 1; }
echo
echo "✅ HTTPS 已开启：请用 https://$IP:5000/ 访问"
echo "   浏览器首访会提示证书不受信（自签所致），点「高级→继续访问」即可；"
echo "   https 安全上下文成立后，提示词优化器的语音输入/剪贴板复制将可用（此前 http 下被浏览器禁用）。"
echo "   旧的 http://$IP:5000 已不再服务（5000 现为 https-only），收藏与外链需改 https。"
echo
echo "回退纯 HTTP：rm -f $UNIT_DIR/https.conf && systemctl daemon-reload && systemctl restart $SVC"
