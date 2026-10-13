#!/usr/bin/env bash
# deploy/server_setup.sh — 在服务器（Ubuntu 22.04, root）上执行
# 作用：停止旧 Flask 服务（不备份）→ 安装依赖 → 部署本项目到 /opt/实用的工具_web/数轴动点_web → systemd 托管 5000 端口
# 用法：bash server_setup.sh   （项目文件需已上传到 $APP_DIR）
# 旧版路径 /opt/shuzhou_web 已迁移；升级时先在服务器 mv 过去（见 README「部署」节）
set -euo pipefail

APP_DIR="${SHUZHOU_APP_DIR:-/opt/实用的工具_web/数轴动点_web}"
SERVICE=shuzhou-web
PORT=5000

echo "== [1/6] 排查旧服务占用端口 =="
ss -lntp | grep -E ':(80|5000|8000|8080)\b' || echo "（上述端口当前无监听）"
echo "-- 疑似 flask/python/gunicorn 的 systemd 单元（如有请记下，脚本会尝试停止）--"
systemctl list-units --type=service --state=running --no-pager \
  | grep -Ei 'flask|gunicorn|uwsgi|app|web' || echo "（未发现疑似单元）"

echo "== [2/6] 停止旧的 Web 进程（仅停止，不删除文件） =="
for p in 80 5000 8000 8080; do
  pids=$(ss -lntp 2>/dev/null | awk -v port=":$p" '$4 ~ port"$"' \
         | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u || true)
  for pid in $pids; do
    cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)
    case "$cmd" in
      *python*|*flask*|*gunicorn*|*uwsgi*)
        echo "停止 pid=$pid : $cmd"
        kill "$pid" 2>/dev/null || true
        ;;
    esac
  done
done
# 若旧服务是 systemd 单元，按名字停止（常见命名，不存在则跳过）
for unit in flask app web myapp flaskapp; do
  if systemctl list-unit-files --type=service | grep -q "^${unit}.service"; then
    echo "停止 systemd 单元 ${unit}.service"
    systemctl disable --now "${unit}.service" || true
  fi
done
sleep 1

echo "== [3/6] 安装系统依赖与虚拟环境 =="
apt-get update -y
apt-get install -y python3-venv python3-pip
if [ ! -d "$APP_DIR" ]; then
  echo "错误：$APP_DIR 不存在，请先在本地执行上传命令（scp）再运行本脚本" >&2
  exit 1
fi
python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install --upgrade pip
"$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/requirements.txt"

echo "== [4/6] 写入 systemd 单元（0.0.0.0:$PORT，关闭 debug） =="
cat > /etc/systemd/system/${SERVICE}.service <<EOF
[Unit]
Description=Shuzhou Dongdian Simulator (Flask)
After=network.target

[Service]
WorkingDirectory=$APP_DIR
Environment=HOST=0.0.0.0
Environment=PORT=$PORT
Environment=FLASK_DEBUG=0
ExecStart=$APP_DIR/.venv/bin/python app.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now ${SERVICE}.service

echo "== [5/6] 防火墙放行 $PORT（ufw 若启用） =="
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow $PORT/tcp
else
  echo "ufw 未启用，跳过；请确认阿里云控制台防火墙/安全组已放行 $PORT/tcp"
fi

echo "== [6/6] 本机验证 =="
sleep 2
systemctl --no-pager status ${SERVICE}.service | head -5
curl -s -o /dev/null -w "GET / -> %{http_code}\n" "http://127.0.0.1:$PORT/"
echo
echo "完成。外网访问：http://<公网IP>:$PORT/ （首次使用请先注册账号）"
