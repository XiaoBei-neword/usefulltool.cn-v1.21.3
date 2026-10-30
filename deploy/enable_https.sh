#!/usr/bin/env bash
# ============================================================================
# enable_https.sh — 给现网 shuzhou-web 开自签 HTTPS（Flask 直接跑 TLS，:5000 原地转 https）
# 2026-10-19 首版，2026-10-30 改：目录用 systemctl 定位、打印证书指纹、自检更严。
#
# 服务器上 root 执行：
#   bash enable_https.sh                  # 默认公网 IP 47.116.140.253
#   bash enable_https.sh 1.2.3.4          # 换 IP
#   FORCE=1 bash enable_https.sh          # 重签（换了 IP 或证书快过期时）
#
# 幂等：证书已存在且覆盖当前 IP 就跳过签发，只确保 drop-in + 重启。
# 回退纯 HTTP（一条命令）：
#   rm -f /etc/systemd/system/shuzhou-web.service.d/https.conf && systemctl daemon-reload && systemctl restart shuzhou-web
# ============================================================================
set -euo pipefail

IP="${1:-47.116.140.253}"
SVC=shuzhou-web
PORT="${PORT:-5000}"
DAYS=397   # 397 天是各种浏览器/客户端对新签证书的常见上限，留够又不越界
# —— 定位应用目录：优先问 systemd（中文路径手打容易出错，别猜）——
APP_DIR="${SHUZHOU_APP_DIR:-$(systemctl show -p WorkingDirectory --value "$SVC" 2>/dev/null || true)}"
if [ -z "$APP_DIR" ] || [ ! -d "$APP_DIR" ]; then
  APP_DIR=""
  for d in /opt/实用的工具_web/数轴动点_web /opt/shuzhou_web; do
    [ -d "$d" ] && APP_DIR="$d" && break
  done
fi
[ -n "$APP_DIR" ] || { echo "错误：找不到应用目录（用 SHUZHOU_APP_DIR=.. 指定）" >&2; exit 1; }

SSL_DIR="$APP_DIR/ssl"
CRT="$SSL_DIR/selfsigned.crt"
KEY="$SSL_DIR/selfsigned.key"
UNIT_DIR="${SHUZHOU_UNIT_DIR:-/etc/systemd/system/${SVC}.service.d}"
DROPIN="$UNIT_DIR/https.conf"

echo "== 应用目录: $APP_DIR =="

# —— 已有证书是否有用：覆盖当前 IP？快过期了没？——
need_sign=1
if [ -f "$CRT" ] && [ -f "$KEY" ] && [ "${FORCE:-0}" != "1" ]; then
  if openssl x509 -in "$CRT" -noout -ext subjectAltName 2>/dev/null | grep -qF "IP Address:$IP"; then
    need_sign=0
    echo "== [1/4] 已有证书覆盖 IP:$IP，跳过签发（要重签：FORCE=1 bash $0）=="
  else
    echo "== [1/4] 已有证书不含 IP:$IP，重新签发（FORCE=1 等效）=="
  fi
fi

if [ "$need_sign" = "1" ]; then
  echo "== [1/4] 签发自签证书 =="
  command -v openssl >/dev/null || { echo "  错误：缺 openssl（apt-get install -y openssl）" >&2; exit 1; }
  mkdir -p "$SSL_DIR"; chmod 700 "$SSL_DIR"
  # 本机回环和 localhost 总要能连；IP 本身是 127.0.0.1 时不重复写
  SAN="IP:$IP,DNS:localhost"
  [ "$IP" = "127.0.0.1" ] || SAN="$SAN,IP:127.0.0.1"
  openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days "$DAYS" \
    -keyout "$KEY" -out "$CRT" \
    -subj "/CN=$IP" \
    -addext "subjectAltName=$SAN" \
    -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
    -addext "extendedKeyUsage=serverAuth" 2>/dev/null
  chmod 600 "$KEY"; chmod 644 "$CRT"
  echo "  已签 $CRT / $KEY（SAN=$SAN，$DAYS 天）"
fi

# —— 过期与指纹：指纹要拿去和「查服」首次连接弹窗里的那串逐段比对 ——
NOT_AFTER=$(openssl x509 -in "$CRT" -noout -enddate | cut -d= -f2)
if openssl x509 -in "$CRT" -noout -checkend 2592000 >/dev/null 2>&1; then
  echo "  有效期至 $NOT_AFTER"
else
  echo "  ⚠️ 证书 30 天内到期（$NOT_AFTER）：FORCE=1 bash $0"
fi
FP_COLON=$(openssl x509 -in "$CRT" -noout -fingerprint -sha256 | cut -d= -f2)
FP_RAW=$(printf '%s' "$FP_COLON" | tr -d ':' | tr 'A-F' 'a-f')

echo "== [2/4] systemd drop-in 注入 SSL 环境 =="
mkdir -p "$UNIT_DIR"
cat > "$DROPIN" <<EOF
[Service]
Environment=SSL_CERT=$CRT
Environment=SSL_KEY=$KEY
EOF
systemctl daemon-reload
echo "  写入 $DROPIN 并 daemon-reload"

echo "== [3/4] 重启 =="
systemctl restart "$SVC"; sleep 3
if ! systemctl is-active "$SVC" >/dev/null; then
  echo "  ❌ 服务未起。先看日志：journalctl -u $SVC -n 30 --no-pager" >&2
  echo "  回退纯 HTTP：rm -f $DROPIN && systemctl daemon-reload && systemctl restart $SVC" >&2
  exit 1
fi
systemctl show -p Environment --value "$SVC" | grep -qF "SSL_CERT=$CRT" \
  && echo "  服务 active，且已带上 SSL_CERT/SSL_KEY" \
  || echo "  ⚠️ 服务 active，但 systemd 里没看到 SSL_CERT（drop-in 可能没生效）"

echo "== [4/4] 自检（本机回环，-k 跳过自签校验）=="
ok=1
code_home() { curl -ks -o /dev/null --max-time 10 -w "%{http_code}" "https://127.0.0.1:$PORT/" 2>/dev/null || true; }
code_po()   { curl -ks -o /dev/null --max-time 10 -w "%{http_code}" "https://127.0.0.1:$PORT/prompt-optimizer" 2>/dev/null || true; }
c1=$(code_home); c2=$(code_po)
[ "$c1" = "200" ] && echo "  ✅ https://127.0.0.1:$PORT/ -> 200" || { echo "  ❌ https://127.0.0.1:$PORT/ -> ${c1:-连不上}（期望 200）" >&2; ok=0; }
[ "$c2" = "302" ] && echo "  ✅ /prompt-optimizer 未登录 -> 302" || { echo "  ❌ /prompt-optimizer -> ${c2:-连不上}（期望 302）" >&2; ok=0; }
# 同一端口现在只接 TLS：明文请求必须失败，否则说明还在服务 http
plain=$(curl -s -o /dev/null --max-time 5 -w "%{http_code}" "http://127.0.0.1:$PORT/" 2>/dev/null || true)
if [ -z "$plain" ] || [ "$plain" = "000" ]; then
  echo "  ✅ 明文 http://127.0.0.1:$PORT/ 已被拒绝（端口只剩 TLS）"
else
  echo "  ❌ 明文 http 还通（$plain）：TLS 没真正接管这个端口" >&2; ok=0
fi

if [ "$ok" != "1" ]; then
  echo
  echo "===== HTTPS 未就绪 =====" >&2
  echo "  看日志：journalctl -u $SVC -n 40 --no-pager" >&2
  echo "  回退：rm -f $DROPIN && systemctl daemon-reload && systemctl restart $SVC" >&2
  exit 1
fi

cat <<EOF

===== HTTPS 已开启 =====
外网访问：https://$IP:$PORT/
浏览器首访会报「证书不受信」（自签就是这样），点「高级 → 继续访问」；
站点安全上下文成立后，提示词优化器的语音输入/剪贴板复制才可用。

证书指纹（SHA-256）——「查服」第一次连会弹窗显示同一串，逐段对得上再点「是」：
  $FP_COLON
（在服务器上随时可复查：openssl x509 -in "$CRT" -noout -fingerprint -sha256）

「查服」客户端：地址改成 https://$IP:$PORT ，账号密码那栏照旧。
旧的 http://$IP:$PORT 收藏/外链已失效（同一端口只接 TLS），要改 https:// 。

回退纯 HTTP：
  rm -f $DROPIN && systemctl daemon-reload && systemctl restart $SVC
EOF
