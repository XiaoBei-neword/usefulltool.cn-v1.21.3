# 数轴动点模拟器（数轴动点_web）

用于解决初中（初一~初三）数轴动点问题的 Web 可视化工具。
用户在模板选择页（/solver）选择"运动模板"（按住 ALT 可多选并融合成复合运动），
在模拟器中看到动点在直线 / 折线上真实连续移动的过程。
本项目现归属父目录 `实用的工具_web/`（面板站「那些实用工具们」的源码根），作为其子文件夹 `数轴动点_web`。

## 部署到 Linux 服务器（Ubuntu 22.04 示例）

> 服务器布局已迁移到嵌套路径 `/opt/实用的工具_web/数轴动点_web`（旧路径 `/opt/shuzhou_web`）。
> 首次迁移在服务器上执行一次：`mkdir -p /opt/实用的工具_web && mv /opt/shuzhou_web /opt/实用的工具_web/数轴动点_web`
> ，再按下节更新 systemd。`.venv` 跟着目录整体搬迁后**解释器仍可用**（`bin/python*` 是指向系统 python 的软链，
> 靠同目录的 `pyvenv.cfg` 定位自己），但 **`bin/pip`、`bin/gunicorn` 这类入口脚本的 shebang 写死了旧的绝对路径**，
> mv 后一调就 `bad interpreter: /opt/shuzhou_web/.venv/bin/python3`。在服务器上修一次即可：
> `"/opt/实用的工具_web/数轴动点_web/.venv/bin/python" -m pip install --upgrade pip`
> （走 `python -m pip` 不读 shebang，重装会把 `bin/pip` 的 shebang 改回当前路径）。

1. 本地打包（在 `数轴动点_web` 目录内，见「OPS」节 `release.ps1`）→ 上传（父目录路径）：
   `scp <release.tar> root@<公网IP>:/root/`
2. 服务器上部署代码（保留 `.venv` 与全部私有配置，先自动备份）：
   `CONFIRM_DEPLOY=1 bash /opt/实用的工具_web/数轴动点_web/deploy_release.sh /root/<release.tar>`
   （`deploy_release.sh` 默认目标即 `/opt/实用的工具_web/数轴动点_web`，可用 `SHUZHOU_TARGET` 覆盖）
3. 全新机器（无 `/opt/…` 与 venv）才用 `bash /opt/实用的工具_web/数轴动点_web/deploy/server_setup.sh`
   （`SHUZHOU_APP_DIR` 可覆盖路径）；脚本建 venv 装 Flask → 写 systemd 单元 `shuzhou-web`
   （`HOST=0.0.0.0 PORT=5000 FLASK_DEBUG=0`）→ 开机自启 → ufw 放行 5000（若启用）→ 本机 curl 验证。
4. 迁移后需刷新一次单元路径：编辑 `/etc/systemd/system/shuzhou-web.service` 的 `WorkingDirectory=`/`ExecStart=`
   为 `/opt/实用的工具_web/数轴动点_web`（见 `deploy/shuzhou-web.service`），再 `systemctl daemon-reload && systemctl restart shuzhou-web`。
5. 阿里云轻量服务器控制台 → 防火墙 → 放行 **TCP 5000**（控制台防火墙独立于 ufw）。
6. 访问 `https://<公网IP>/`（默认 443；早期部署若仍是 `:5000` 就带端口），先注册账号再使用。
- **生产进程用 gunicorn**（`deploy/enable_gunicorn.sh`，1 worker + 16 线程 + gthread），
  不再用 Flask 自带服务器：Werkzeug 的 TLS 握手是在 accept 线程里同步做的、没有超时，
  一个半开连接就能把整个站点堵成 `ERR_TIMED_OUT`（2026-11-08 实际故障）。
- 再装一层本地看门狗（`deploy/install_watchdog.sh`）：每 20 秒 curl 本机 443，连续 2 次
  非 200 自动重启，进程「假活」也能在 1 分钟内恢复。
- 查看日志：`journalctl -u shuzhou-web -f`；重启：`systemctl restart shuzhou-web`。

### HTTPS（自签，2026-10-30 起为默认形态）

裸 IP 没有域名/备案，拿不到受信证书（阿里云对未备案站点还封 80/443），所以本项目用**自签证书 + Flask
直接跑 TLS**（`ssl` 属标准库，零新增依赖），:5000 由 http **原地转 https**——同一端口只接 TLS，旧的
`http://` 会直接被拒。一条命令（服务器上 root）：

```bash
bash /opt/实用的工具_web/数轴动点_web/deploy/enable_https.sh [公网IP]
```

脚本做：openssl 自签含 `IP:<公网IP>,IP:127.0.0.1,DNS:localhost` SAN 的证书到 `ssl/`（已 gitignore，
私钥 600、不入库；已有证书覆盖当前 IP 就跳过，`FORCE=1` 重签）→ systemd drop-in 注入 `SSL_CERT/SSL_KEY`
→ `daemon-reload` + `restart` → 打印 **SHA-256 指纹** → `curl -k` 自检（https 200 / 302，且明文必须失败）。

`app.py` 侧两个开关：

- `_ssl_context()`：`SSL_CERT` + `SSL_KEY` 都指向存在的文件才走 https，否则纯 http；路径写错只告警并回退
  http，不会让服务起不来。
- `SESSION_COOKIE_SECURE`：跟着 **这次真的跑没跑 TLS** 走——`__main__` 里拿到 ssl_context 才置 True，
  并在 `journalctl -u shuzhou-web` 打一行 `HTTPS 已启用…`。写死 True 会让纯 http 部署登不上；
  写死 False 则 https 下的票据还能被 http 拽出去。

**自签 = 没有第三方签章，只能靠指纹认人**，所以两端各自处理：

- 浏览器：首访提示证书不受信，点「高级 → 继续访问」。安全上下文成立后，提示词优化器的语音输入/剪贴板复制
  解除「需 HTTPS」限制。
- 「查服」桌面端：**证书指纹固定（TOFU）**。TLS 握手一完成、还没发出任何字节就先比 SHA-256；第一次连接
  弹窗显示指纹并让你去服务器上核对（`openssl x509 -in "$APP/ssl/selfsigned.crt" -noout -fingerprint -sha256`），
  指纹变了会拦下来问清楚。存的是地址 + 指纹 + 票据，密码仍不落盘。
- 刻意**没加 HSTS**：自签证书配 HSTS 会让「点高级继续访问」这条唯一的出路消失，站点直接进不去。

回退纯 HTTP（一条命令，不改代码）：

```bash
rm -f /etc/systemd/system/shuzhou-web.service.d/https.conf && systemctl daemon-reload && systemctl restart shuzhou-web
```

日后再拿到已备案域名，可换 Let's Encrypt/阿里云受信证书；那时才值得上 nginx 反代做 80→443 跳转
（届时查账节流的 `remote_addr` 要改读本机代理给的 `X-Forwarded-For`）。

### 生产进程守护（gunicorn + 看门狗，2026-11-08 起）

Flask 自带的 Werkzeug 服务器把 `ssl_context` 直接包在**监听 socket** 上，TLS 握手在
accept 线程里同步执行且没有超时。线上出现过「systemd active、443 在 listen，但外网
TCP 连不上」的假活：一个只建 TCP、不完成握手的连接就能把 accept 循环堵死，backlog
满了以后所有请求都是 `ERR_TIMED_OUT`；`Restart=on-failure` 抓不到，因为进程没退出。

一条命令切到 gunicorn（服务器上 root）：

```bash
bash /opt/实用的工具_web/数轴动点_web/deploy/enable_gunicorn.sh
```

- `--workers 1 --worker-class gthread --threads 16`：**必须是单 worker**，因为
  `users.json`、点数扣费、限流计数、优化器记录都用进程内锁（当前实现按单进程设计），
  多 worker 会串账；并发靠线程解决。
- 不传 `--do-handshake-on-connect`：gunicorn 默认 `False`，握手推迟到请求线程，
  主循环继续 accept 并给 arbiter 发心跳；worker 真卡死时按 `--timeout 15` 杀掉重拉。
- 脚本写 drop-in `/etc/systemd/system/shuzhou-web.service.d/gunicorn.conf`，
  保留已有的 `https.conf` / `port443.conf` / `aimodel.conf`；自检失败时打印回滚命令。

再装看门狗（服务器上 root）：

```bash
bash /opt/实用的工具_web/数轴动点_web/deploy/install_watchdog.sh
```

- 每 20 秒 `curl -k https://127.0.0.1/`，连续 2 次非 200 → `systemctl restart shuzhou-web`
- 失败与重启记录：`/var/log/shuzhou-web-health.log`
- 查看定时器：`systemctl list-timers shuzhou-web-health.timer --no-pager`

回滚到 Flask 自带服务器：

```bash
rm -f /etc/systemd/system/shuzhou-web.service.d/gunicorn.conf \
  && systemctl daemon-reload && systemctl restart shuzhou-web
```

## 安装与运行

```bash
pip install -r requirements.txt
python app.py
```

浏览器打开 <http://127.0.0.1:5000> 即可。要求 Python 3.10+、Flask 2.x。

- 零外部前端依赖（原生 HTML/CSS/JS + Canvas 2D），无构建工具。
- 后端仅 Flask + Jinja2，无数据库、无 ORM。

### 私有配置（不入库，需自行生成）

`config/users.json`、`config/secret_key.txt`、`config/ai_config.json`、`config/admin_token.txt`、
`config/admins.txt` 已在 .gitignore 中排除，克隆仓库后按下述方式生成：

- `config/secret_key.txt`：无需手工创建，首次启动自动生成（也可用环境变量 `SECRET_KEY` 覆盖）。
- `config/users.json`：复制 `config/users.example.json` 后改用户名，hash 字段用
  `python -c "from werkzeug.security import generate_password_hash; print(generate_password_hash('你的密码'))"` 生成；
  也可以先放一个任意 hash，再通过登录页"注册账号"正常注册（注册会自动创建/追加该文件）。
- `config/ai_config.json`：复制 `config/ai_config.example.json`，把 `apiKey` 换成真实 DashScope Key；
  缺该文件时 AI 解题/问答接口返回 503，其余功能不受影响。
- `config/admin_token.txt`：**只读查账接口（`GET /api/admin/accounts`）的令牌，刻意不自动生成**。
  文件不存在 = 该能力未开启 = 接口对外 404；文件存在但为空 → 401。生成方式（服务器本机执行）：
  `python3 -c "import secrets,os;from pathlib import Path;p=Path('config/admin_token.txt');p.write_text(secrets.token_urlsafe(32));os.chmod(p,0o600)"`。
  换令牌＝重写该文件，接口每次请求都重读，无需重启；临时关停 `chmod 000` 或删文件即可。
  **它不会被 `deploy_release.sh` / `release.ps1` 带进包、也不随包覆盖**，只在服务器上存在。
  桌面端改走账号登录后，这个文件只留给 curl / 脚本用；不要它就直接删掉（令牌模式随之关闭）。
- `config/admins.txt`：**有查账权限的站内账号名单**，一行一个，`#` 开头是注释。刻意不自动生成：
  文件不存在（或只有注释）＝ 会话模式未开启。写谁就有谁，加人踢人都是改这个文件，**不用重启**：
  `printf '你的用户名\n' > config/admins.txt && chmod 600 config/admins.txt`。
  账号本身仍要在 `config/users.json` 里（就是网站上能登录的那个账号）；普通用户即使登录也拿不到
  账本（403）。同样不入库、不随包覆盖。

## 账号系统（登录/注册门禁）

- `/` 为纯认证页：未登录显示**登录页**（用户名+密码），登录表单下方有**注册账号**按钮切换注册表单；
  注册成功即自动登录。登录后（或已登录访问 `/`）302 到面板主页 `/portal`。
- 模板选择页整体迁至 `/solver`（需登录），内容与原首页已登录态一致；面板主页 `/portal`
  的卡片清单由 `config/portal.json`（可入库公开配置）驱动，缺失/损坏时内置兜底单卡，不崩。
- 未登录访问 `/simulator`、`/portal`、`/solver` 会 302 回登录页；未登录访问 `/api/*` 返回 401 JSON。
- **无数据库**（遵守项目约束）：用户存 `config/users.json`，密码用 werkzeug 加盐哈希；
  会话密钥存 `config/secret_key.txt`（首次启动自动生成，可用环境变量 `SECRET_KEY` 覆盖）。
- 校验规则：用户名 2~20 字符不含空白；密码 ≥6 位；两次输入一致；用户名唯一。
  错误以中文提示回显在登录页（如"用户名或密码错误"）。

## 功能说明

### 全站外壳（左侧栏，`templates/base.html` + `css/shell.css` + `js/shell.js`）
- 除模拟器外的所有页面共用一层外壳：248px 固定侧栏（品牌 → 导航 → 底部功能区），
  正文 `body.has-side` 让出等宽内边距；`portal.json` 里启用的站内卡片直接生成导航项，
  外链（如 AI膳食管家）在导航里带 ↗ 标，不进侧栏正文。
- 侧栏底部固定五件事：主题（皮肤切换）、账户中心、点数与方案、昼夜切换（`#sz-theme-host`）、
  用户胶囊 + 退出登录。用户胶囊悬停仍出账户预览卡（`account.js`，卡变高后会重新定位，
  不会掉出视口）。
- ≤1023px 收进抽屉：56px 顶栏 + 汉堡按钮，`body.is-nav-open` 控制，遮罩点击/Esc 关闭。
- **模拟器不套壳**（全屏工作台），顶栏第一个按钮是 `← 主页`（`.sim-back`）回主页。

### 面板主页（/portal）
- 登录后的家：居中标题 + 一张大号提问卡（贴题目直接 AI 解题，右下角圆形发送键），
  下方「工具」区是柔和色块图标卡网格（2 列，↗ 进入），再下面是凹槽「从这里开始」引导条；
  `portal.json` 中 `enabled:false` 的卡渲染为「即将上线」占位灰卡；无可用卡片时显示空态提示。
- 外链站点单独一行放在最下方，不与站内工具卡混排。
- 视觉规格见 Designing P-B（portal.html/portal.css，M-coding 落地）；模板未就位前
  后端以内置极简页兜底渲染，不崩。

### 新拟态（立体感）皮肤：/portal 与 /login
- 依据 `DESIGN.md` §1 Neumorphism：单一底色 + 左上亮 / 右下暗双向投影，按下改内阴影。
  默认只作用于主页与登录页（`css/neu.css`，用 `#page-portal` / `#page-login` 限定），
  其余内页保持原扁平外壳（§5 允许 Neu + Minimal 组合）；在 /theme 里选「新拟态」可把它扩到全站，
  见下节。
- 颜色全部走局部变量：浅色 `#e8e8e8` 底、`#ffffff` 亮、`#c6c6c6` 暗；夜间 `#252525` /
  `#2e2e2e` / `#141414`。改这两组即可换肤色，不必逐条改组件。
- 语义色保留：蓝色主按钮仍是 `--primary` 抬起块，图标卡保留原色块，只加一层内高光。
- 可访问性：正文对比度 ≥4.5:1；所有可聚焦控件有实心 `focus-visible` 描边（不只是阴影）；
  触摸目标 ≥44px；`prefers-reduced-motion` 下关掉过渡与位移动效。

### 主题页与三套 UI 皮肤（/theme，2026-11-08 起）
- 侧栏底部「主题」进页面：三张预览卡点一下就全站换肤，另有「恢复默认」。真源 `css/skin.css`，
  读写在 `js/skin.js`（`window.szSkin`），交互在 `js/theme-page.js`。
- **预览卡就是真皮肤**：皮肤规则一律写成 `[data-skin="x"]`（不是 `html[data-skin]`），
  卡里那个带 `data-skin` 的 `.tp-mock` 因此只把该皮肤的 token 套到自己子树上。
  改皮肤不用改预览，预览也不会画成"示意图"。
- 三套皮肤各自只做**token 重映射**（`--bg/--panel/--primary/--radius-*/--shadow-*` +
  `neu.css` 的 `--neu-*`），组件级规则只补三处：Claude 的衬线标题、玻璃的 `backdrop-filter`
  与虹彩底层、新拟态的双向阴影。`main.css`/`shell.css`/`neu.css`/`portal.css` 一行未动。
  - `neu`：把新拟态从主页/登录页扩到全站（含模拟器工作台）。
  - `claude`：羊皮纸 `#f5f4ed` + 衬线标题（无 Anthropic Serif，落 Georgia/宋体系）+ 赤陶 `#c96442`。
    品牌色只做图形与描边；实心按钮压深到 `#b04f30`（夜间 `#a94d2e`），否则白字只有 3.9:1 过不了 AA。
  - `glass`：半透表面 + 背景模糊 + 虹彩底层漂移。
- **默认态零回归**：不选皮肤时 `html` 上没有 `data-skin`，`skin.css` 里每条规则都被属性选择器
  门控，一条都不生效——站点就是 2026-11-08 之前的样子。
- 偏好存 `localStorage('sz_skin')`，与昼夜 `sz_theme` 正交（皮肤管材质与字形，昼夜管明暗），
  每套皮肤都有夜间档。**刻意不进 users.json**：换设备不同步，代价换的是不给纯样式加一份服务端账本。
- 防闪靠 `<head>` 内联片段同时定 `data-theme`、`data-skin` 与 `--gl-a/--gl-a2`。这样的片段有三份，
  因为三个页面不套 `base.html`：`login.html`、`simulator.html` 各一份，`base.html` 一份——
  **改皮肤清单或加偏好键，要三处一起改**。
- **玻璃透明度可在页上调**（老板要的：与其替他定 alpha，不如给旋钮）。选中「液态玻璃」时卡片下方
  出现一条滑块，20%–80%，拖动即时生效（连预览卡一起变，因为 `[data-skin]` 的作用域规则同样命中它）。
  实现是把表面色拆成两支变量：`--gl-rgb`（色相，浅=白 / 夜=深蓝灰）与 `--gl-a`（alpha），
  滑块只写后者，所以**在夜间拖到底也不会把深色玻璃调成白雾**；小表面按 0.7 比例跟随（`--gl-a2`）。
  默认值不写死在 JS 里，而是回读 CSS（浅 .44 / 夜 .50）——样式改了界面不用跟着改。
  存 `localStorage('sz_glass_a')`，「回到默认」清掉它并交回样式表决定。
- 无障碍与性能实测（token 层，WCAG 相对亮度公式）：正文对画布 neu 10.3 / claude 11.6 / glass 15.1，
  说明文字对卡片 ≥4.7，强调面上的字 ≥5.2（各档）。透明度滑块全量程都过 AA：最坏一处是夜间 20%
  压在色斑上，正文仍 7.6:1。玻璃另给两条兜底：`@supports not (backdrop-filter)` 时退成实色并撤掉
  虹彩层，`prefers-reduced-motion` 时关掉漂移与位移。低端机上模糊有实际渲染成本，嫌卡就切前两套。
- 已知（非本次引入）：夜间档主按钮白字 3.2:1——`main.css` 既有 `--primary: #4c8dff` 的老问题，
  皮肤层没改它。要修得连默认夜间一起改，属另一笔决策。

### 模板选择页（/solver）
- 单击模板卡片 = 单选并直接进入模拟器。
- **按住 ALT + 单击 = 追加选中**（多选），卡片右上角显示融合顺序序号；
  再次 ALT+单击取消。页面顶部有"已选 N 个模板"提示条与"清空 / 进入模拟器"按钮。
- 属于同一冲突组（如 t_fold 的 `path` 组，即"路径形状"类模板）的卡片不可同时选中，
  尝试同时选择会弹出中文提示。
- **千问解题帮手（模板卡片正下方）**：旋转起伏的千问抽象标 + 拖拽/点击/Ctrl+V 三种给题方式
  （大图自动压缩并提示前后体积）+ 多行题目输入框。点「AI 解题并生成演示」后先展示
  **方案摘要**（每个模板绑哪个动点、动点名、结束点），确认无误点「进入模拟演示」跳转模拟器。

### 模拟器
- **顶部工具栏**：播放/暂停、单步前进/后退（步长可调 0.1/0.5/1s）、
  倍速 0.25/0.5/1/2/4、循环播放开关、总时长 T 设置、AutoFit 自适应、重置视图、
  导出 JSON。标注开关分档（界面精简）：默认只开「字母+坐标」，
  「距离/中点」「原点距离」「折线刻度」默认关闭、按需打开；轨迹与网格默认开。
- **直接拖拽折点**：按住 **`（反引号/~）键** 进入拖拽模式（画布左下有提示条），
  拖动折线上的紫色方块即可移动折点 c，参数表单、摘要、数据面板与画面实时同步；
  折点靠近整数时自动磁吸并停顿约 0.2 秒（类似 PPT 对齐手感），继续拖动才离开。
- **结束点（所有模板支持）**：每个模板可勾选「启用结束点」并填坐标 endX 与名称 endName
  （默认"终点"）。任一动点到达其结束点坐标时**停止所有动点运动**：总时长自动截断到
  最早到达时刻、循环播放被禁用；画布上结束点画空心方标+名称，停止后变实心并显示"已停止"。
- **动点命名（所有模板支持）**：融合栈每个模板有「动点名」输入框（t_meet 另有第二动点名），
  默认等于槽位字母（A/B/C）；画布标签、右侧数据面板、底部讲解、距离标注统一使用自定义名称。
- **时间轴**：拖拽滑块可任意定位（正放、倒放、回放结果完全一致，见"数学正确性"）。
- **左侧**：融合栈面板（每个模板的绑定槽位、参数摘要、启用/禁用、上下调序、删除）
  与由 params schema 自动生成的参数表单（number 类型为滑块+数字框联动；
  t_state 提供可视化分段增删编辑器）。任意修改实时重算，无需刷新页面。
- **中间**：Canvas 主画布（devicePixelRatio 适配、滚轮缩放、拖拽平移、刻度密度自适应）。
- **右侧**：实时数据面板（各动点坐标、距原点距离、两点距离 |A−B|、中点）
  与事件日志（折返、相遇/追及、状态切换自动追加中文记录，拖回时间轴会自动同步增删）。
- **底部**：文字讲解区，随 t 调用各模板 `describe(t)` 生成中文描述。
- **千问讲解区（AI 解题后出现）**：交叉验证表、**关键帧巡演控制条**（上一帧/下一帧/
  自动巡演/退出；自动巡演播放到下一关键帧自动暂停定格，并在该动点外画脉动高亮环，
  教学步骤同步高亮当前步）、分步讲解、分段函数与最终答案、整合讲解富文本；
  讲解末尾的**引导追问**渲染为可点击 chip，点击后在讲解区内展开问答气泡（千问小讲堂），
  问答带阶段进度（审题/建模/求解/验证）与后续引导问题按钮。

### 五个运动模板
| 模板 | 说明 | 核心公式 |
| --- | --- | --- |
| t_uniform 匀速直线 | 起点 a、速度 v（可负）、起始时刻 t0、时长 T、边界行为（停止/循环） | x(t) = a + v·(t−t0) |
| t_bounce 往返折返 | 区间 [L,R]、起点、速度、有限次/无限折返 | 弧长参数化 + 三角波折叠，折返点连续 |
| t_fold 数轴折线 | 凹槽形四段：数轴上前进 → 斜下/上（θ、h）→ 斜回数轴（内角 φ，0=自动镜像回轴）→ 沿数轴继续；折点 c 可拖拽 | 弧长参数化 S=(a−L)+v(t−t0) 分段定位；读数=L+S，投影=水平坐标；特例不落轴时末端停止 |
| t_state 状态改变 | 分段列表（速度/加速度/继续/停留/反向/跳变），UI 可增删段 | 每段 x(τ)=x_in+v0·τ+½a·τ²，逐段累计 |
| t_meet 相遇/追及 | 双点 A、B 各自起点与速度 | t* = (b−a)/(v_a−v_b)，除零已处理；实时 d(t) |

## 模板融合规则（核心交互）

1. 每个被选模板绑定到**动点槽位**（A–Z 共 26 个，颜色 A–F 为固定品牌色、G–Z 按黄金角生成）。
   默认第 1 个模板控制 A、第 2 个控制 B；t_meet 是双点模板，占用**本槽与下一字母**两个槽位
   （主槽只允许 A–X，Y/Z 留给单槽模板）。槽位合法性统一由后端 `normalize_slots` 裁定：
   `/api/preset` 接受可选 slots 数组并把非法/冲突槽位按 A–Z 顺序改分后回传；
   `/api/export` 对用户显式选择的非法/冲突槽位直接报 400。AI 可按题目动点数量自由使用更多槽位。
2. 同一槽位上有多个模板时的接管规则（在左侧面板中也有文字说明）：
   **当前时刻 t 由"起始时刻 ≤ t 的、融合顺序最靠后的模板"接管**。
   - 时间区间不重叠 → 前后**拼接**（前一段结束后动点停留在原地等待后一段开始）；
   - 时间区间重叠 → **后选模板从其起始时刻起完全接管**该点，左侧面板显示黄色警告
     "时间区间冲突，后者覆盖前者"；
   - conflictGroup 相同（路径形状类，如 t_fold）→ 模板选择页直接禁止同时选中。
3. 融合后总时长 T = max(各启用模板时长)；无限时长的模板（t_fold、无限往返的 t_bounce）
   用默认 30s 补齐，用户也可在工具栏手动修改总时长（结构性变更后会重新自动计算）。
4. 融合顺序即接管优先级，可用融合栈的 ↑↓ 按钮调整。

## AI 解题（拍题 → 方案 → 演示 → 讲解 → 追问）

- **入口**：模板选择页（/solver）模板卡片正下方的「千问解题帮手」面板。支持三种给题方式：文件选择、拖入、
  **Ctrl+V 粘贴截图**；也可只填题目文字。大图先在客户端压缩（>200KB 才压，保留小截图清晰度）。
- **模型接入**：服务器共用一把 Key（`config/ai_config.json`，环境变量 `AI_API_KEY` /
  `AI_BASE_URL` / `AI_MODEL` 优先），默认 DashScope OpenAI 兼容模式 `qwen3-vl-plus`；
  **模型名以 `config/ai_config.json` 实际值为准**（模拟器讲解区标题实时显示当前模型）；
  注意：DashScope 模型 id 会变动，`qwen3-vl-flash` 已返回 `model_not_found`，账号实测可用的是
  `qwen3-vl-plus`（带视觉，solve 传图需 VL 模型）；配置里写死无效模型会让 solve/tutor/优化器全部 502。
  前端无需也不可填写 Key。后端 `/api/ai/solve`、`/api/ai/tutor` 用 Python 标准库 urllib
  代理调用，**零新增依赖**。模型偶发输出非法 JSON 时后端会自动追加纠正消息重试一次，
  并容忍代码块/尾逗号/前后杂散文字。
- **模型清单与用户自选**：候选模型放在 `config/ai_models.json`（**入库公开配置**，随包发布），
  每条 `id / name / vision / tier / note`。阿里云批量下线模型时（2026-10-10 一次下了 179 个）
  **改这个文件就行，不用动代码**；文件缺失或写成坏 JSON 时退回代码里的 `AI_MODEL_FALLBACK`，
  请求不会 500。清单每次调用都重读，所以改完即生效、不需要重启服务。
  模型分**两个槽**：`vision`（拍照/视觉解题，固定走这个槽，即使本次只发文字）与
  `text`（小讲堂纯文字追问、提示词优化两步）。每个用户在 `/account`「模型设置」里各选一个，
  存进 `config/users.json` 的 `ai` 字段；不选就是「跟随服务器默认」（`AI_MODEL` / `AI_SEARCH_MODEL`）。
  解析优先级：**用户选择 → 服务器默认 → 清单里第一个满足槽位要求的**
  （`_resolve_model`）。硬约束：`vision=false` 的模型**永远进不了视觉槽**，即使用户手上有这个选项
  （前端置灰、后端再复核一次并回 400）——否则拍照解题会静默退化成"看不见图瞎答"，比报错难查得多。
  **侵权初诊不参与自选**：它依赖 `enable_search` 联网检索，而并非所有模型支持联网；换成不能联网的
  模型不会报错，只会凭记忆编出一句「未检索到相似作品」，所以这一路固定用服务器配的 `AI_SEARCH_MODEL`。
  探活工具：`deploy/probe_ai_models.py`（只发一句 ping、不打印 Key、只读不改配置），逐个确认清单里的
  id 在当前 Key 上是否还存在。它只做纯文本探活，`vision=true` 能否真读图仍要用一次真实拍照解题确认。
- **调用保护（点数池）**：额度不再是"每日多少次"，而是**按模型扣点的点数池**。
  每用户滑动窗口频控照旧（默认 60 秒 10 次，`AI_RATE_LIMIT` / `AI_RATE_WINDOW` 可调，
  超限返回 429 并提示剩余秒数），在此之上叠三道闸：**余额**（不足 → 429「点数不足」）、
  **每人每日扣点上限**（防一人一天梭光，`config/pricing.json` 里各 plan 的 `daily_points`）、
  **全站每日扣点总闸**（`pricing.json` 的 `global_daily_points`，默认 3000 点 ≈ ¥42/日 最坏情况；
  环境变量 `AI_GLOBAL_DAILY_POINTS` 可覆盖，部署时临时调不用重新打包）。
  请求体上限 12MB（超限返回 413 JSON）；模型超时 `AI_SOLVE_TIMEOUT`（默认 90s）/
  `AI_TUTOR_TIMEOUT`（默认 60s）；每次调用追加一行用量审计到 `logs/ai_usage.log`
  （时间/用户/路由/模型/耗时/状态码，该目录已 gitignore，且绝不出现在接口响应里）。
  为什么用点数而不是次数：Max 系列单价是现用模型的几十倍（qwen3.8-max 12/36 元每百万 tokens，
  qwen-flash 0.15/1.5），按次数封顶等于"选哪个模型都一个价"，切到 Max 就把共享 Key 的
  烧钱速度乘几十倍。**1 点 ≈ 标准档一次调用 ≈ 0.0142 元**（`pricing.json` 的 `point_value_yuan`），
  各模型扣几点写在 `config/ai_models.json` 的 `points` 字段（按官方单价 × 本站实测 token 画像算：
  解题画像 ≈ 4178 入 / 1000 出，文本画像 ≈ 1568 入 / 600 出）。这样**用户怎么混着用，毛利率都不动**。
  **闸门只查不扣，扣点在拿到回包之后**（`_points_charge` 紧跟 `_chat_completion` 成功分支）：
  上游 502 / 超时 / 被频控拦下都不扣点，扣点写盘失败也只记日志不反手给用户 500——模型已经答完了。
  拦截与面板读同一份结算（`_points_state`），不会出现「显示还剩 3 点、点下去说点数不足」。
- **System Prompt**：`config/ai_system_prompt.md`（可直接编辑）。其中参数 schema 与
  `config/templates.json` 完全一致；槽位列表（A–Z）以占位符动态注入。AI 返回的 entries
  会先经 `/api/preset` 归一化校验再灌入融合栈，非法参数会显示后端中文错误而不会污染画布。
- **交叉验证**：前端对 AI 给出的每个关键时刻用模拟器 `position(t)` 纯函数重算并比对：
  偏差 ≤ 1e-6 记「✓ 通过」；≤ 5e-3 记「△ 仅四舍五入后吻合」；否则「✗ 失败」，
  并列出每个锚点的 AI 值 / 模拟器值 / 偏差表格。**验证失败通常意味着模型自己算错了锚点**，
  表格可直接定位是哪一帧错。
- **演示与讲解**：进入模拟器后自动建栈并启动**关键帧巡演**（逐帧暂停+高亮+步骤同步），
  讲解区给出验证表、分步讲解（teaching_script，支持步骤式与对话式两种格式）、
  分段函数、最终答案与 Markdown 整合讲解。
- **追问问答（千问小讲堂）**：讲解末尾的 `followup_question` 渲染为 chip；点击后带着
  「解题结果摘要 + 题目图」调用 `/api/ai/tutor` 展开多轮引导式问答（每轮只问一个问题、
  按审题→建模→求解→验证推进），回复中的引导问题继续渲染为可点按钮。
- 信息缺失时模型返回 `missing_info`，面板提示具体缺失内容，不会编造填参。

### 提示词优化器（/prompt-optimizer）

- 面向 AI 编程 / Vibecoding 人群。**2026-10-25 起改成对话式**（老板直令"照 tutor 对话式做"）：
  页面是一条消息流 + 底部常驻输入条（`Enter` 发送、`Shift+Enter` 换行；触屏只认发送键，回车换行），
  原来的三步 Stepper 已删除。全程走文本槽模型（用户在 `/account` 选的「讲解/优化」槽）。
- **第一轮 · 提取与澄清**（`POST /api/ai/optimize_extract`）：用户气泡 = 原始提示词；AI 气泡给出
  目标摘要 / 关键词 chips / 「已写清楚 vs 待明确」折叠 / 至多 5 道**选择题**（每题 3 个预置选项 +
  强制「其他（我自己填）」，选「其他」才显示自填框）。铁律：只提问、不替用户拍板、不臆造需求
  （`config/ai_prompt_optimizer_extract.md`）。气泡内点「生成优化提示词」出稿；**也可以直接在输入框
  打字发送** = 把这句话当补充说明连同已选答案一起出稿。
- **出稿**（`POST /api/ai/optimize_refine`）：合并原始提示词 + 澄清回答，产出结构化 `.md`
  （`config/ai_prompt_optimizer_refine.md`）。结果气泡**只显示优化后**，改动说明列在下面，
  操作行是「复制 / 下载 .md / 看对比」——「看对比」才展开「你最初给的 vs 这一版」两栏（窄屏堆叠）。
- **多轮续问**（`POST /api/ai/optimize_revise`，本轮新增）：出稿后直接说「再精简一点」「技术栈改成
  Vue3」「补一条错误处理要求」，AI 以**当前版本为基线**只改本轮要求涉及的部分，重出整篇并追加一条
  新结果气泡（标「第 N 版」）。系统提示词 `config/ai_prompt_optimizer_revise.md` 里写死三条：
  没被要求改的小节不许顺手重写；本轮要求与原始提示词冲突时以本轮为准但必须在 notes 点名"这会覆盖 X"；
  **绝不反问**（这一步没有问答环节，必须直接给成品）。模型不吐 JSON 时按裸 markdown 兜底。
  入参 `prompt`/`current`/`instruction` 任一缺失或超长（`instruction` 上限 2000 字）都 400 且**不打上游**；
  限流前置、上游成功才扣点，与另两步同一红线次序。
- **对话记录（仅优化器）**：一条记录 = **一段完整对话**（新增 `turns` 数组：用户轮 / AI 轮交替，
  AI 轮带该轮 notes 与模型）。首次出稿新建，续问**并回同一条**（追加 turns + 覆盖 `optimized_markdown`
  + 写 `updated_at`），所以列表里一段对话只占一行。`history_id` 缺失、不属于本人或记录已过期被清时
  **退化成新建一条**，绝不静默丢掉这一轮。改版前的老记录没有 `turns`，续问时按 `original` +
  `optimized_markdown` 补出两段骨架再追加。单条记录轮次封顶 `OPT_HIST_MAX_TURNS=60`（超出丢中间、
  留首条用户输入与最近若干轮）。其余口径不变：存 `config/optimizer_history.json`（私有、已 gitignore、
  原子写 + 锁 + 0600），每用户最近 50 条、超 10 天自动删（`OPT_HIST_KEEP_DAYS`），脏 `created_at`
  不按过期删；`GET /api/optimizer/history` 列表摘要新增 `turn_count`/`updated_at`；点记录可把整段对话
  **重放回气泡流**并继续追问。这些是文件读写、不调模型，故不占额度、不进 AI 用量审计；
  写失败只记日志、绝不影响本次返回（best-effort）。
- 语音输入/剪贴板复制需 HTTPS；启用自签 HTTPS（见「启用 HTTPS」节 `enable_https.sh`）后即可用，纯 http 下浏览器会禁用。

### 文本处理（/text-tools）

- 纯前端小工具，**不占 AI 额度**，无需联网。
- 功能：实时字数/词数/行数/非空行统计；首尾去空、删除空行、折叠连续空行、去重行、行排序（升/降）；
  全大写/全小写/首字母大写、文本反转；查找替换；复制结果、下载 `.txt`。
- 双栏布局：左侧输入，右侧结果；全部在浏览器本地完成，不上传服务器。

### 日期换算（/date-tools）

- 纯前端小工具，**不占 AI 额度**。日期用原生 `<input type="date">` 选取，直接调起系统日历。
- **① 日期间隔**：相差天数（可选「算头也算尾」）、按年月日拆解、折合周数/月数、
  工作日（周一~周五）与周末天数、合计小时、途经闰年个数；起始晚于结束会自动对调并提示。
- **② 日期推算**：基准日期 ± N 天/周/月/年 → 目标日期、星期几、实际相差天数、生肖与星座。
- **③ 距今**：目标日期离今天还剩/已过多久、年月日拆解、下一次同期（含天数）、今年已过的百分比。
- **日历正确性**：所有天数运算走 `Date.UTC` 零点，不受本机时区与夏令时影响（否则跨夏令时
  会把「相差几天」算错一天）；月/年加减按「同号对齐、月末落到该月最后一天」处理
  （1/31 + 1 个月 = 2/28 或 2/29）；年月日拆解与加减共用同一套规则，保证「起日 + 拆解 = 止日」
  一定成立；`2/30`、`2023-02-29` 这类不存在的日期直接判为无效并提示，不会静默进位。

### 24点计算器（/point24）

- 纯前端小工具，**不占 AI 额度**：四个数字框 + 一个「计算」按钮，列出所有能凑成 24 的算式，
  求解全在 `static/js/point24.js` 里穷举，后端只负责发页面。
- **精确算术**：全程 BigInt 分数（分子/分母各自约分），不走浮点——`0.1+0.2`、`8÷3` 这类
  都不会因为误差把有解判成无解或反之；除以 0 的分支直接丢弃。
- **穷举口径**：递归枚举「任取两个数合并」的全部顺序与四则运算（含 a−b/b−a、a÷b/b÷a），
  等价于 5 种括号形状 × 全排列 × 4³ 运算的完整解空间，四个数规模下 20–40ms 出结果。
- **去重按等价类**：交换顺序（a+b / b+a）、多余括号（(1+2)+3 / (1+3)+2）、
  恒等写法（×1、÷1、+0、−0）算同一种，每类只留最短的那种写法。
  例：`3,3,8,8` → 1 种 `8÷(3-(8÷3))`；`1,2,3,4` → 21 种；`1,1,1,1` → 明确提示无解。
- 输入支持整数与小数（含负数），空框或非法数字给行内提示，不静默按 0 算。

### 作品交流区（/works）

登录用户之间互相上传/下载作品的区域（老板 2026-10-21 拍板：站内共享、单文件 5MB、每人 50MB）。

- **上传格式**：`POST /api/works/upload`（multipart）。清单单一真源是 `app.py` 的 `WORKS_EXT_ALLOW`
  （约 100 项：压缩包 / 文档 / 图片 / 源码 / 配置 / 程序包），随 `GET /api/works` 的 `ext_allow` 下发，
  **页面与接口都不再各自硬编一份**（旧 `works.html` 就漏过 `tar.gz/tgz/jpeg`）。
  需要新增格式时只改 `WORKS_EXT_ALLOW` 一处。
  明确挡掉的只有两类，且各自给拒绝原因（`WORKS_EXT_BLOCK`）：
  ① `html htm xhtml svg` —— 浏览器会当文档渲染，是存储型 XSS 正脸载体，即使强制附件下载、
  用户存到本地双击仍在本地源里执行；② `exe dll msi com bat cmd hta` 等 —— 纯可执行载荷，对本站无交流价值。
  其余源码/脚本（`py js ts sh php …`）在服务器上都是惰性字节（从不执行、从不解压、强制附件），
  故 2026-10-22 起全部放行——挡它们换不来实质安全，只会削弱功能。
  ⚠️ 扩展名长度上限是 12 字符：卡在 5 会让 `.properties`/`.editorconfig`/`.dockerfile`
  写进白名单却永远匹配不上（静默收不了），`_works_ext` 与 `_WORKS_STORED_RE` 两处要一起改。
- **存储**：文件落在 `uploads/`（已 gitignore、在 `static/` 与代码树**之外**，Flask 不会当静态文件直接吐出去）。
  磁盘名一律是 `<16位hex>.<ext>`，客户端给的文件名只进 `uploads/manifest.json` 存档、**绝不参与拼路径**；
  清单用与账号 store 同源的原子写 + 锁（0600），读坏了一律 503 而不静默清空。
- **下载**：`GET /api/works/<id>/download`，需登录，`send_from_directory` + `Content-Disposition: attachment`
  + `X-Content-Type-Options: nosniff` → 浏览器只会当附件收下，不会渲染成页面。
- **删除**：`DELETE /api/works/<id>`，仅上传者本人。顺序刻意是「先删文件、再改清单」——
  反过来做时一旦 `unlink` 失败（文件被占用），清单已不含该条，blob 就变成永远没人引用的孤儿，
  而配额按清单统计，磁盘会被悄悄吃满；现在删不掉就整体报 500 让用户重试。
- **压缩包在服务端永不解压**。凡是 zip 容器（`WORKS_ZIP_LIKE`：`zip jar war apk whl epub docx
  xlsx pptx odt ods gem` 等）都做「读中央目录」式结构体检并拒收：条目数 > 2000、
  声明解压后 > 200MB、压缩比 > 200:1（压缩炸弹）、含 `../` 或绝对路径条目、含符号链接条目。
- **AI 侵权初诊**：`POST /api/ai/diagnose`（挂 `/api/ai/` 前缀以继承限流与用量审计，联网搜索会额外吃
  token 故必须计入额度）。走 `AI_SEARCH_MODEL`（默认 `qwen-flash`，与解题用的多模态模型分开配），
  请求体带 DashScope 扩展参数 `enable_search: true` + `search_options.forced_search` 实现「让模型接网络」。
  System Prompt 见 `config/ai_works_infringement.md`，输出 JSON：`risk/summary/evidence/sources/next_step`。
  **能力边界**：因为不解压，模型只能看到「标题 + 简介 + 上传者粘贴的节选」，看不到包内文件；
  所以结论定位成**线索**而非侵权认定，界面也这么标注。诊断结果落进清单，别人不必重复跑。

### 文件处理器（/filebox）

登录用户把任意文件或**整个文件夹**拖进来，服务端做两件事之一，然后给一个下载按钮：

- **单个压缩包 → 自动解压成文件夹**：`.zip / .tar / .tar.gz / .tgz / .tar.bz2 / .tbz2 / .tar.xz / .txz / .gz / .bz2 / .xz`
  在临时目录解压后单独成任务（下载时按需打成 zip，以原压缩包名为顶层目录）。解压时跳过 `__MACOSX/` 与 `.DS_Store`，
  无 UTF-8 标志的 zip 文件名按 `cp437 → gbk` 还原（Windows 老压缩包不乱码）。
- **其余情况 → 打包成 zip**：多文件、文件夹、`.rar`/`.7z`（服务端不认的解压格式）一律当普通字节打包；
  文件夹上传保留相对路径，压缩包名取单顶层目录名，多顶层目录则叫「文件包-时间戳」。
- **页面**：拖放区 + 「选择文件」/「选择文件夹」（`webkitdirectory`）+ 逐文件进度条 + 结果卡（类型、大小、内容预览树）
  + 底部**历史记录**（下载 / 删除）。历史只保留 **30 天**，每次进入页面触发一次清扫（10 分钟节流，`.last_sweep` 记时间）。
- **限额**：单文件 100MB、单次合计 200MB、每人空间 300MB（超了返回 507 并提示先删历史）、单包条目 2000。
- **安全**：解压前先体检——条目数、解压后总量（200MB）、压缩比（200:1）、`../` 与绝对路径、符号链接、
  加密条目，任一命中即整包拒收；落盘路径再过一遍 `realpath` containment，且每次新建文件都用 `xb`，不覆盖已有文件。
  下载一律 `Content-Disposition: attachment` + `nosniff` + `no-referrer`，永远不会被浏览器当页面渲染。
  任务目录名是 `secrets.token_hex(8)`，只认归属人（他人访问→404）。
- **存储**：`data/filebox/<16位hex>/{meta.json,out/}`（已 gitignore）；上传中转在 `data/filebox/.tmp/<id>/in/`，
  不论成功失败都在 `finally` 里清掉。历史列表按 `meta.json` 的创建时间倒序，删除即 `rmtree`。
- **上传体积门禁**：Flask 的 `MAX_CONTENT_LENGTH` 是全局的，故全局放到 220MB，再用 `before_request`
  把**所有非 filebox 接口**卡回 12MB（否则任意接口都能被塞 200MB 请求体）；413 处理器按路径给不同文案。

### 动图制作器（/gif-maker）

导入一段视频，裁出想要的那几秒，调好清晰度与帧率，导出 GIF。**解码、抽帧、编码全在浏览器里完成，
视频不上传服务器**，后端只发页面与限额，不占 AI 额度、不新增任何服务端依赖。

- **导入**：拖入或点击选择，客户端先卡 **200MB** 上限（`max_video_mb` 由路由下发，写在拖放区 `data-max-mb`），
  再校验 `video/*` MIME 或扩展名（mp4/m4v/webm/mov/mkv/avi/ogv/ogg）；读不到时长/画面或不足 0.5s 都给中文提示。
- **参数随源视频设上限，只能往下调**：未导入时三个滑块与文件名、制作按钮全部 `disabled`。导入后——
  时长上限 = 源时长；清晰度 10%–100%（100% = 源尺寸，输出宽高各自取偶数）；帧率上限 = 探测到的源帧率
  （静音播一小段，用 `requestVideoFrameCallback` 的 `mediaTime` 间隔取中位数，探测失败兜底 30，界面标「≈」）。
- **截取轨**：进度条上有一个双把手窗口，**窗口宽度 = 动图时长 / 源时长**；拖左右把手改起止、拖中间整体平移、
  点空白处跳转居中，拖动时视频同步 seek 到对应边缘；窗口与侧栏时长滑块双向同步，支持键盘 ←/→ 微调（±0.1s，Shift ±1s）。
- **编码**：主线程逐帧 seek → `drawImage` 到输出尺寸 → `getImageData`，把 RGBA 缓冲 transfer 给经典 Worker
  （`gif_worker.js`，`importScripts` 载入随包自带的 `vendor/gifenc.js`）做 256 色量化 + LZW 编码；
  一帧一个 pending promise 做背压，进度条实时回传，可随时取消（terminate Worker，参数保留可重试）。
  GIF 延迟按 `max(2, round(100/fps))*10` 厘秒，首帧写 `repeat:0` 无限循环。
- **可行性闸门**：总帧数 = 时长×帧率，超过 **900 帧**给警告并禁用制作（避免浏览器卡死）；结果卡显示尺寸/帧数/帧率/时长/体积，
  预览图 + 下载按钮（文件名取输入框，默认 `源名.gif`），「再做一张」清空结果回到参数态。
- **自带依赖**：`static/js/vendor/gifenc.js`（gifenc@1.0.3 的 CJS 构建，Worker 里先置 `self.exports={}` 再 `importScripts`）。
- **上线状态**：2026-11-27 与文件处理器一同部署上线，线上 `RELEASE_TAG.txt` = `bdd413b`。

### 账户中心（/account）与顶栏悬停预览

老板 2026-10-23 直令：昼夜键与用户标识分开，并加"悬停看概要、点开看详情"。

- **悬停预览卡**（`account.js`，7 个内页共用）：锚点是**用户胶囊本身**
  （portal 页 `.user-chip`、其余内页 `.logout-form .who`）。刻意**不锚 `.logout-form` 整簇**——
  主题切换按钮现在也在那一簇里，锚整簇会变成"鼠标碰一下昼夜键就弹账户卡"。
  悬停与键盘 focus 都出卡，触屏点锚点直接进 `/account`（触屏没有可靠 hover），Esc 关闭；
  卡片自身参与 hover 区域，鼠标从锚点移进卡片不会闪关。
- **额度口径刻意读"闸门自己结算出来的数"**：面板、付费页、拦截器三处都走同一个
  `_points_state(username)`，不去统计持久日志——真正拦请求的就是它，另算一套必然出现
  「显示还剩 3 点、点下去说点数不足」的自相矛盾。**余额是持久的**（写在 `config/users.json`
  的 `quota` 里，重启不丢）；只有"今日已扣"与频控窗口是当日计数，接口带
  `quota.counters_volatile: true`，界面明写"今日已扣与频控按本地当日计数"，不假装是账本。
  结算发放**只算不写**（`_settle` 是纯函数）：GET /api/account 不该落盘，真正写盘的只有扣点与
  开通两处，而结算是幂等的（同一月份重复结算结果一致），晚写不会少发。
- **升级方案页（`/prompt-optimizer/pricing`）**：三档卡片 + 我的余额 + 收款码 + 扣点表，
  **服务端渲染**（这页只读一次，做成 JS 拉取反而多一处会漂移的口径）。价格、点数、收款码、
  文案全在 `config/pricing.json`，页面里不硬编任何数字；**缺价格或缺收款码就整页退回空态**
  （宁可显示"暂未上架"，也不挂一枚占位价格让人当真付钱）。**档名自 2026-10-25 起是
  Pro / Max / Ultra**（原先叫 Pro / 进阶 / 旗舰）：老板要求贴合主流 AI 产品叫法，接受与模型档
  「Max 系列」同屏，靠卡片下一句「套餐名指点数档位，与模型档无关」区分。**只改 label，plan key
  （free/pro/plus/ultra）一律不动**——`users.json` 的 `quota.plan`、`grant_plan.py` 的参数、
  CSS 类名 `.prc-name--plus/--ultra` 全按 key，改 key 等于把已付费用户踢回计算口径之外。
- **人工开通**：`deploy/grant_plan.py <用户名> <套餐>`（复用 app 的原子写与锁，不手改 JSON）；
  `--list` 看现状，`--unset` 退回免费档。**开通/升级只改档位（影响每日扣点上限），不再自动发点或补差价**：
  点数一次性发放/充值，不按月续发、不重置、不滚存封顶。
- **重置倒计时**：`_next_midnight_reset()` 锚点取「今天正午 + 86400 秒」再归到该日 0 点；
  直接给 0 点加 86400 在跨夏令时那天（23/25 小时）会跳错一天。
- **最近使用记录**：从 `logs/ai_usage.log` **只读尾部 256KB**（`AI_USAGE_TAIL_BYTES`）——日志会一直长，
  开一次面板就全量扫盘迟早把自己扫死；seek 落点用 `readline()` 丢掉残行。逐行按当前用户名过滤，
  别人的行在离开函数前就被丢弃，响应里也不带 `user` 字段。记录的是**本次真正调用的那个模型 id**，
  所以换了模型后这里能直接看到走的到底是谁。
- **数据单一真源**：`GET /api/account` 一份快照同时喂悬停卡与 `/account` 页，两处不各算一遍。
  模型清单也走同一份（`model_options`：清单 + `tiers` 标签 + 每个模型的 `points` + `note` + 我的 `selected`
  + **`default`（两槽的服务器默认 id，由服务端给出，前端不自己猜）**），
  前端不硬编码中文档名，也不硬编码扣点数字。`default` 与实际调用同源（都走 `_default_model`），
  面板说的默认模型就是真会走的那个。
  悬停卡只给一个数（点数余额 + 括号里"今日已扣 X / 每日上限 Y"），细账留在详情页。
- **模型设置可改（本人）**：两组原生单选（radio）卡片——视觉槽与文本槽，各自可选清单里的模型或
  「跟随服务器默认」（键盘 Tab 进组、方向键换选，灰选项自动跳过）。每条显示档位 badge、每次扣点、
  以及按「余额」与「今日剩余」估出的可用次数（两者取小）；不能看图的模型在视觉槽**可见但 disabled**，
  并写明原因——藏起来会让人以为清单少了一个模型。
  `POST /api/account/model` 服务端逐条复核（前端置灰挡不住直接 POST）：未知 id → 400；
  `vision=false` 的模型放进视觉槽 → 400 并说明原因；只传一个槽时另一个槽原样保留、且不复核旧值
  （管理员改过清单后旧 id 可能已下线，为用户没碰的槽报错莫名其妙）。清单里已消失的旧选择，
  前端退回「跟随默认」并明说一句「已不在模型清单内」，不让它看起来还在生效。
- **密钥仍不对用户开放**：Key、base、服务器默认模型只在 `config/ai_config.json` / 环境变量里，
  页面只读展示（服务器默认解题模型、侵权诊断模型、密钥是否已配置）。
- **与付款页的关系**：额度卡下方就是「升级方案」入口，指向已经上线的套餐页；
  套餐决定每日扣点上限与可充点额度，不是功能开关——所有工具对所有人开放。
  点数一次性发放/充值，用完即止，不再按月续发、不重置、不滚存封顶。

## API

- `GET /` 认证页（未登录登录页、已登录 302 至 /portal）；`GET /portal` 面板主页；`GET /solver` 模板选择；`GET /simulator` 模拟器；`GET /prompt-optimizer` 提示词优化器；`GET /prompt-optimizer/pricing` 升级方案（套餐页，服务端渲染 config/pricing.json）；`GET /text-tools` 文本处理小工具；`GET /date-tools` 日期换算小工具；`GET /point24` 24点计算器（穷举求解在前端 JS，后端只发页面）；`GET /works` 作品交流区；`GET /account` 账户中心，`GET /api/account` 账户概览 JSON（悬停卡与账户页共用一份快照，含点数账本 `quota` 与模型清单 `model_options`）、`POST /api/account/model` 保存本人两个槽的模型选择（`{"vision": id|"", "text": id|""}`，可只传一个槽；`""`＝回到跟随服务器默认）。`GET /api/admin/accounts` 只读查账（全站账号 + 点数账本，**不含密码哈希**）。两条通行证，都靠服务器上的文件开关：
① 自定义头 `X-Admin-Token`（脚本/curl 用，不接受 query/cookie/Authorization）；
② 站内登录会话 + `config/admins.txt` 白名单（桌面端用，省掉贴令牌）。
两边都没有→404；令牌文件存在但为空→401；错令牌→401；登录了但不在白名单→403；没登录→401；
连错 10 次后 600 秒内 429（封锁期内正确令牌也拒）；坏 `users.json`→503；带 `Cache-Control: no-store`）。
`POST /api/works/upload` 上传、`GET /api/works` 列表、`GET /api/works/<id>/download` 下载（附件）、`DELETE /api/works/<id>` 仅本人删、`POST /api/ai/diagnose` AI 联网侵权初诊。
文件处理器：`GET /filebox` 页面；`GET /api/filebox/list` 本人历史 + 已用空间；`POST /api/filebox/upload`（multipart `files`，
多个部分可带相对路径，单包解压/多文件打包二选一）→ `{ok, item:{id, kind: extract|pack, out_name, preview[] …}}`；
`GET /api/filebox/<id>/download` 结果下载（解压任务按需现打 zip）；`GET /api/filebox/<id>/file?p=相对路径` 解压后单文件；
`DELETE /api/filebox/<id>` 删除。全部 `@login_required` 且只认本人任务。
动图制作器：`GET /gif-maker` 页面（`@login_required`，下发 `max_video_mb=200`）；**无后端 API**——
视频解码/抽帧/编码全在浏览器，静态资源 `js/gif_maker.js`、`js/gif_worker.js`、`js/vendor/gifenc.js`、`css/gif_maker.css`。
- `GET /api/templates` 全部模板元数据 JSON。
- `POST /api/preset`：`{"ids": [...], "params": {模板id: {参数}}, "slots": ["A", null, ...]?}` → 归一化后的运行配置，
  entries[] 每项回传规范化后的 slot；参数非法返回 400 + 中文错误信息。
- `GET /api/export?cfg=<urlencoded 配置JSON>`：校验后以下载方式返回配置 JSON。
- `POST /api/ai/solve`：`{image, text}` → 代理调用多模态模型，返回模型解析出的 JSON
  （缺 Key/连不上/重试后仍非 JSON 时返回 500/502 + 中文错误）。
- `POST /api/ai/tutor`：`{messages: [{role, content}], image?}` → 小讲堂多轮对话；
  历史截最近 20 条，图片仅随首轮发送；模型不按 JSON 输出时降级为纯文本回复。
- `POST /api/ai/optimize_extract`：`{prompt}` → 提示词优化器 Step 1（AI 提取关键词与澄清选择题，
  每题至少 3 个预置选项 + 强制「其他（我自己填）」兜底）。空/超长/非法 prompt 返回 400 **且 Q-0 不计数**；
  独立超时 `AI_OPTIMIZE_TIMEOUT`（默认 60s），与 solve/tutor 共用 `_ai_rate_check`。
- `POST /api/ai/optimize_refine`：`{prompt, clarifications:[{question, answer}]}` → Step 2，
  合并原始提示词与澄清回答，输出 `optimized_markdown`（分「项目目标/用户与场景/输入输出/技术栈/验收/边界」等节）+ `notes`；
  clarifications 非数组→400 不计数，模型未按 JSON 输出时降级用整段文本作 markdown。成功即落一条对话记录，响应带 `history_id`。
- `GET /api/optimizer/history` → 当前用户对话记录摘要列表（新者在前）；`GET /api/optimizer/history/<id>` → 单条完整记录；
  `DELETE /api/optimizer/history/<id>` → 删除。均 `@login_required`、只认本用户名下（越权→404）、不占模型额度。

## 夜间模式（全站）

- 侧栏底部的 ☀/ 夜间胶囊（`theme.js` 注入，全站共用；无侧栏的模拟器落在工具栏）切换日间/夜间；夜间为**深灰底**（`--bg:#1b1d21`）非纯黑。
- 配色全靠 CSS 变量：`main.css` 的 `:root` 是浅色档，`[data-theme="dark"]` 覆盖为深色档；组件一律引用 `var(--token)`，切主题即整站翻色（含卡片、文字、边框、表单控件、AI 气泡、骨架屏）。
- 偏好存 `localStorage('sz_theme')`；未显式切换时首访跟随系统 `prefers-color-scheme`，并监听系统切换。各页 `<head>` 有一段内联片段抢在样式前定 `data-theme`，避免刷新闪白。
- **画布**（模拟器 `Axis.js`/`Renderer.js` 与五个模板）经 `themePalette()` 从 CSS 变量取色——只换颜色，绝不触碰 `position(t)` 纯函数、融合接管、命名三大不变式与任何几何；切主题派发 `szthemechange`，`ui.js` 按当前 `t` 即时重绘。浅色档取值与原写死十六进制逐一对应，故浅色画布像素不变。
- 外部「AI膳食管家」是独立站点，不在本页渲染，夜间模式不涉及。

## 数学正确性说明

1. **所有位置计算都是 t 的显式分段函数（纯函数）**，Animator 只推进时间；
   拖拽时间轴、倒放、回放与正向播放结果一致。不存在"上一帧位置+增量"的累积。
2. 距离一律 |a−b|，中点 (a+b)/2；相遇判定对 v_a = v_b 做了除零保护
   （速度相同且起点不同 → 提示"永不相交"；起点相同 → "始终重合"）。
3. 折线模板：路径为凹槽形四段折线（数轴上 L→c、与水平成 θ 的折段长 h、内角 φ 的回轴段、
   沿数轴继续长 rightLen）；φ=0 时自动取镜像角 180°−2θ 使回轴段恰好落回数轴，
   改 φ 即特例（回轴段背离数轴时走满 retLen 后末端停止，不补段）。
   动点按弧长 S = (a−L) + v·(t−t0) 行走并夹在 [0, 总弧长]（不会飞出画面）；
   折线读数 = L + S（弯折数轴上的刻度），投影到原数轴 = 动点水平坐标。
4. 浮点比较统一使用 1e-9 容差；显示四舍五入到 2 位小数（整数不带小数点）。
5. t=0、t=T、t<t0 等边界均有定义，不会产生 NaN。

## 自测清单（可手工验证）

> 编号说明：为不破坏既有引用（任务进展与提示词中的「README #N」），旧编号不重排；原重复的第二个 11（t_state 分段）已改为 11a，新增条目从 39 起续号。计划中的机器化真源为 `tests/baseline_cases.json`（尚未落地），落地前以本表为准。

| # | 操作 / 参数 | 预期结果 |
| --- | --- | --- |
| 1 | t_uniform：a=−3, v=2, t0=0, T=8；时间轴拖到 t=4 | A 位于 5，距原点 5 个单位 |
| 2 | t_uniform：a=6, v=−1.5, t0=0；t=3 | A 位于 1.5 |
| 3 | t_uniform：a=0, v=2, t0=2；t=1 与 t=3 | t=1 时仍静止在 0；t=3 时位于 2 |
| 4 | t_uniform：a=0, v=1, T=4，边界=循环；t=9.5 | 9.5 mod 4 = 1.5，A 位于 1.5 |
| 5 | t_bounce：L=−5, R=5, start=−5, v=2, 有限折返 1 次 | 总时长 10s；t=5 → 5；t=7.5 → 0；t=10 → −5（停止），事件日志有 1 条折返记录 |
| 6 | t_bounce：L=0, R=4, start=0, v=1, 无限往返；t=6 | 三角波折叠：位于 2 |
| 7 | t_fold 默认（L=−7, c=1, θ=45°, 向下, h=3, φ=0, rightLen=6, a=−5, v=1）；t=2 | 第 1 段上，位置 (−3, 0)，读数 −3 |
| 8 | 同上；t=11 与 t=13 | t=11 在回轴段上 (4.54, −0.71)、读数 6；t=13 已回到数轴 (6.24, 0)、读数 8 |
| 9 | 同上；t=18 与 t=99；事件日志 | 均停在终点 (11.24, 0)、读数 13；日志含 6s 到达折点、9s 进入回轴段、12s 回到数轴 |
| 10 | t_fold 设 φ=170（特例） | 回轴段背离数轴：走满 retLen 后末端停止在 (5.58, −3.84)，T=12，无第四段 |
| 11 | t_fold 页面按住 ` 键拖动折点方块到 3 附近 | 折点吸附到整数 3 并停顿约 0.2s；参数表单 c 与数据面板实时变为 3；不按 ` 时拖画布只平移视图 |
| 11a | t_state：x0=−4，段 [0,3]v=2 / [3,5]停留 / [5,8]v=−1 | t=3 → 2；t=4 → 2（停留）；t=8 → −1 |
| 12 | t_state：x0=0，段 [0,2]v=3 / [2,4]动作=反向 | 进入第二段时速度为 −3；t=3 → 位置 3 |
| 13 | t_meet：A(a=0, va=2)、B(b=10, vb=−3) | 相遇 t*=2s、位置 4 并高亮；d(0)=10、d(1)=5；中点从 5 变为 4 |
| 14 | t_meet：A(0, 2)、B(4, 2) | 提示"永不相交（速度相同、起点不同）"，d(t) 恒为 4 |
| 15 | 融合拼接：t_uniform(a=0, v=2, t0=0, T=3) + t_uniform(a=6, v=1, t0=5, T=3) 同绑 A | t=4 → A 停在 6（等待）；t=6 → 7（第二段接管） |
| 16 | 融合冲突：t_uniform(T=8) + t_uniform(t0=5, T=3) 同绑 A | 左侧出现黄色警告"时间区间冲突，后者覆盖前者"；t≥5 后由后者接管 |
| 17 | ALT 多选 t_fold + 任意"path"组模板 | 模板选择页弹出冲突提示，无法同时选中 |
| 18 | 打开「距离/中点」开关，A=−2、B=4 | 右侧面板与画布显示 |A−B| = 6、中点 = 1；关闭后画布不再绘制（默认精简） |
| 19 | 播放中拖时间轴到 t=2.5 再拖回 t=1 | 位置、轨迹、事件日志与正向播放到 t=1 完全一致（纯函数保证） |
| 20 | 滚轮缩放 / 拖拽画布 / 点击"自适应" | 刻度密度按 1/2/5/10 自适应，所有关键点纳入视野，无模糊（高分屏） |
| 21 | t_uniform（a=−3, v=2）勾选结束点、endX=5 | 总时长截断为 4s、循环开关被禁用；t=4 时结束点标记变实心并显示"已停止"，所有动点冻结 |
| 22 | t_bounce（L=−5, R=5, start=−5, v=2）勾选结束点、endX=0 | 到达时刻 2.5s（首段中途），总时长 2.5s |
| 23 | 融合栈把动点名改为 P（t_uniform 绑 A） | 画布标签、数据面板、底部讲解均显示 P；与 B 的距离标注变为 \|P−B\| |
| 24 | 融合栈把某模板改绑到 G | 画布/数据面板按 G 的黄金角色（hsl(105,58%,42%)）绘制，不再回退灰色 |
| 25 | t_meet 改绑 G；再试绑 Z | 绑 G 时自动占用 G、H 两点；绑 Z 被下拉排除，导出接口返回 400「t_meet 需占用本槽与下一字母槽」 |
| 26 | 模板选择页输入文字题点「AI 解题并生成演示」 | 出现方案摘要（模板→槽位→动点名）；点「进入模拟演示」后模拟器自动建栈 |
| 27 | 承接 26 进入模拟器 | 讲解区出现验证表与巡演条（1/N）；点「下一帧」时间轴跳到第 2 个关键帧且该点外有脉动高亮环、步骤列表高亮第 2 条 |
| 28 | 承接 27 点「自动巡演」 | 播放至下一关键帧自动暂停并定格讲解；到最后一帧后自动退出自动模式 |
| 29 | 承接 27 点讲解末尾的追问 chip | 讲解区内展开问答气泡：先出现「解题结果摘要」教师泡与问题学生泡，随后教师回复带阶段进度（如 审题 1/4）与新的引导问题按钮 |
| 30 | AI 锚点故意算错（如 t=2 写成 0） | 验证表该行偏差 1.0e+0 并显示「✗ 交叉验证失败」，其余行偏差 0 |
| 31 | `git check-ignore config/users.json config/secret_key.txt config/ai_config.json` | 三个文件全部被忽略；克隆后按「私有配置」节从 *.example.json 生成真实配置即可启动 |
| 32 | 查看真源目录与 `git status` | 目录仅 app.py / requirements.txt / README.md / config/ / static/ / templates/ / deploy/（+ .git/.gitignore），无 *.png 与 _task* 产物；工作区干净 |
| 33 | 融合栈把动点名改为 `<img src=x onerror=alert(1)>` | 数据面板与两点关系行只显示该串文本，不创建 img 元素、不执行脚本（画布标签走 fillText 天然安全） |
| 34 | 查看页面源码中静态资源 URL | 全部带 `?v=<build_tag>`（git 短 sha；无 git 的部署目录退化为 static 最新 mtime），代码更新后强刷不再命中旧缓存 |
| 35 | 同一账号 60 秒内连续点 11 次「AI 解题」 | 前 10 次正常，第 11 次提示「调用过于频繁，请 N 秒后再试」；换账号立即可用（除非该用户**余额已扣完** → 提示「点数不足：本次需要 X 点，余额只剩 Y 点。去账户中心看升级/充值方案」，或该用户**今日已扣满每日上限** → 提示「今日已扣满 N 点（XX 档每日上限），明天恢复」，全站总闸耗尽 → 提示「今日全站点数已用完」） |
| 36 | 上传超过 12MB 的题目图（或抓包放大请求体） | 返回 413 JSON「请求体过大」而非 HTML 错误页；logs/ai_usage.log 逐次记录调用 |
| 37 | 抓包 POST /api/preset：slots 传 ["S1"]；或 ids 传 60 个模板 | "S1" 被规范化为合法空槽（响应不含 S1）；60 个 id 返回 400「条目过多，最多支持 26 个动点槽位」；导出 4 条同槽 A 返回 400「槽位冲突」 |
| 38 | 把 config/users.json 改成坏 JSON 后访问 /register 与 /login（在副本目录操作） | /register 返回 500「账号存储暂时不可用」且不新增账号；/login 跳回 /?error=store 并显示同样提示；20 线程并发注册 20 个不同账号后 users.json 完整可解析、config/ 下无 .tmp 残留（%TEMP% 副本验证，真源文件不受影响） |
| 39 | 登录后进 /prompt-optimizer：先看 3 段横向 Stepper（当前第1步高亮），可点「快速模板」chip 填充示例，贴一段模糊提示词点大按钮「提取与澄清 →」 | 顶部 Stepper 第1步变绿勾、第2步高亮；展示 summary + 关键词 chip + 已写清楚/待明确两栏 + 至多 5 道选择题（每题最后固定「其他（我自己填）」，选它才启用自由输入框）；主按钮文案变「生成优化提示词 →」 |
| 40 | 第一步空/超长提示词点提取；或抓包 POST /api/ai/optimize_extract 传空串 | 返回 400 中文提示且 **logs/ai_usage.log 不新增该行、点数余额一分不扣**（Q-0 计数点后移）；只有真打到模型的请求才扣点 |
| 41 | 回答（或跳过）澄清题点「生成优化提示词 →」，完成后点「下载 .md」 | 渲染分节 markdown + 改动说明 notes；浏览器下载「优化提示词.md」，内容与预览一致；HTTP 下「复制」提示不可用改走下载 |
| 42 | 第二步完成后观察结果区 | 「原始 vs 优化后」左右分栏对比（≤768px 自动上下堆叠），优化后 pane 标题绿色；编辑输入框任一改动会整体回到第1步并清空后两段；全站沿用新视觉（蓝主色/玻璃卡/按钮上浮） |
| 43 | 生成一次后看页底「历史对话记录」，点某条「查看」、点「✕」删除 | 生成成功即在 `config/optimizer_history.json` 落一条（原始+澄清+结果+模型+时间，新在前，每用户截断 50）；点条目展开只读详情并可复用其 复制/下载；删除即时从列表消失；A 用户看不到 B 用户的记录 |
| 44 | 未登录访问 /api/optimizer/history；越权取他人 id；把 optimizer_history.json 改成坏 JSON（副本内） | 未登录 401；越权 id → 404；坏文件 → 列表 503 且**不静默清空/不覆盖**；反复 GET history 不增加 `logs/ai_usage.log`、不减当日模型额度（记录是文件读写，不占模型） |
| 45 | 服务器跑 `deploy/enable_https.sh <IP>` 后 curl 与浏览器验证；或本地不设 SSL_* 启动 | 有证书+env 时 `https://IP:5000/` 返回 200（`curl -k`）、`/prompt-optimizer` 302，明文 `http://IP:5000/` 被拒，登录响应 `Set-Cookie` 带 `Secure`+`HttpOnly`，`journalctl` 有 `HTTPS 已启用`；浏览器点「继续访问」后语音/剪贴板可用；无 `SSL_CERT/SSL_KEY` 时仍是纯 http 正常启动且 cookie **不带** Secure；env 设了但证书文件缺失→告警回退 http 不崩 |
| 46 | 右上角 ☀/ 切换，逐页看登录/主页/模板/模拟器/优化器；模拟器内切换看画布是否即时重绘；刷新与换页看是否记住选择 | 夜间为深灰底（`--bg:#1b1d21`）非纯黑，卡片/文字/边框/表单控件全部翻色可读；画布走 `themePalette()` 只换色不改几何（主轴提亮、网格降对比、标签药丸浅底深字），切主题即时按当前 t 重绘；选择存 `localStorage('sz_theme')`，未显式切换时首访跟随系统 `prefers-color-scheme`；`<head>` 内联片段抢在样式前定色防闪白；外部「AI膳食管家」站不受影响（非本页渲染） |
| 47 | 登录后从主页点「文本处理」进入；输入带空行/重复行的文本，依次点「删除空行」「去重行」「全大写」「查找替换」；点「复制结果」「下载 .txt」 | 页面双栏、顶部实时统计准确；每次操作右侧即时刷新；复制/下载内容与右侧一致；深色模式下图标/按钮/输入区可读；返回主页后文本处理卡片仍在 |
| 48 | 登录后从主页点「日期换算」进入；点日期框确认弹出**系统日历**；填 2025-01-31 → 2025-03-01、勾「算头也算尾」；再试 2026-10-19 → 2026-10-23；最后手输 `2025-02-30` | 相差 29 天（勾选后 30 天）、年月日拆为「1 个月 1 天」；周一~周五含首尾算出 5 个工作日 / 0 个周末；`2025-02-30` 判为无效并提示、结果格清成「—」（不留上一次的旧数字）；起晚于止时自动对调并在注脚说明；深色档下日历小图标反色可见 |
| 49 | 日期换算页：基准 2024-02-29 往后 1「年」、基准 2025-01-31 往后 1「个月」、基准 2026-01-05 往前 10「天」；再看「离今天还有多久」填今天 / 未来 10 天 / 过去 10 天 | 依次得 2025-02-28（周五，实际相差 365 天）、2025-02-28、2025-12-26（月末对齐正确，不溢出成 3 月）；距今三例分别显示「就是今天 0 天」「10 天（未来）」「10 天（过去）」，且「下一次同期」按 2/29→平年 3/1 退化；数值框留空或非数字时给中文提示而非 NaN |
| 50 | 主题按钮（已升级为玻璃胶囊）：悬停、点击切换，逐页观察；并确认它跟页头「当前用户/退出」、模拟器工具栏不再重叠 | 按钮为半透明模糊胶囊 + 「夜间/日间」文字与 SVG 太阳/月亮图标；悬停上浮并轻微放大（`cubic-bezier(.34,1.56,.64,1)`），切到夜间时图标 360° 旋转一次；按下回弹；`prefers-reduced-motion` 下动画全关；不再用 emoji，深浅两档描边均跟随 `currentColor`。**位置**：内页（/portal /solver /prompt-optimizer /text-tools /date-tools）里 theme.js 把它注入 `.logout-form`、模拟器注入 `#toolbar`，随 flex 排在簇末尾（`position:static`），与相邻控件零交集；只有 /login 既无页头簇也无工具栏，才退回 `position:fixed` 悬浮右上角（新拟态皮肤下改为同色软浮雕，不再是玻璃胶囊） |
| 51 | 打开 /prompt-optimizer，滚到页底点「升级方案」链接；或直接访问 `/prompt-optimizer/pricing`；未登录访问该地址 | 已登录：看到三张套餐卡（Pro ¥20 橙黄 / Max ¥30 橙加粗 / Ultra ¥50 红加粗斜体）+ 卡片下一句「套餐名 Max / Ultra 指点数档位，与模型档 Max 系列无关」+ 我的点数余额条 + 收款码图 + 「付款备注写用户名」三步说明 + 每模型扣点表；**页面上不出现「进阶」「旗舰」四个字**（改名前叫法已废）；当前所在档那张卡有高亮与「你当前的套餐」标记；未登录访问 → 302 回登录页；把 `pricing.json` 的价格或收款码清空 → 整页退回「这一页还是空的」空态，且**不出现任何 ¥ 数字与收款码** |
| 52 | 优化器历史对话记录超 10 天自动删除：在副本里把 `optimizer_history.json` 某用户的 `created_at` 改成 11 天前与 9 天前各若干条，打开面板（GET /api/optimizer/history）后复查文件；再把某条 `created_at` 改成 `"not-a-date"`；最后设 `OPT_HIST_KEEP_DAYS=0` 复跑 | 11 天前的消失、9 天前的留下，且**已落盘**（不是只在响应里过滤）；时间戳解析不了的脏条目**不被当成过期删掉**；`OPT_HIST_KEEP_DAYS=0` 时不按时间删、仍按 50 条截断；无可删内容时 GET 不重写文件（mtime 不变）；坏 JSON 仍 503 且不覆盖 |
| 53 | 作品交流区：登录两个账号 A/B，A 传 `note.txt`（内容写成 `<!DOCTYPE html><script>…`）、标题填 `<img src=x onerror=…>`、简介填带引号尖括号的串；B 登录后查看列表并点下载 | 标题/简介**按纯文本显示**，页面上不出现 img/script 元素、`onerror` 不执行；B 能下载（站内共享）；响应头带 `Content-Disposition: attachment` 与 `X-Content-Type-Options: nosniff`，浏览器不会把 txt 当页面渲染；磁盘上是 `<16位hex>.txt`，看不到原始文件名 |
| 54 | 作品交流区拒收面：分别试 `.html/.htm/.svg/.exe/.dll/.msi/.bat/.hta`、无扩展名、空文件、5MB+1 字节；上传含 `../escape.txt`、`/etc/passwd`、符号链接条目、60MB 全零的「压缩炸弹」包；B 试图删 A 的作品；未登录直接访问 `/works` 与四个 `/api/works*`；把 `uploads/manifest.json` 改成坏 JSON | 上述扩展名/空文件/超限一律 400 且给出中文原因（html 类点名"存储型 XSS"、exe 类点名"可执行载荷"）；四种畸形包全部拒收（越界路径、符号链接、压缩炸弹分别点名）且**磁盘上找不到任何被解压出来的条目**；跨用户删除 403；未登录访问 401/302；坏清单 503 且**原始字节不被覆盖**；配额用满返回 507，且不影响其他用户 |
| 56 | 程序文件与 zip 家族覆盖面：上传 `.py .json .yaml .ipynb .java .ts .sql .sh .php .csv .properties .editorconfig .dockerfile` 与正常 `.jar/.docx`；再分别把 60MB 全零炸弹和 `../escape.txt` 塞进 `.jar/.docx/.xlsx/.pptx/.epub/.apk/.whl` 上传 | 前者全部 200（`.js/.sh/.php` 自 2026-10-22 起也收，服务端从不执行）；长扩展名（`properties/editorconfig/dockerfile`）必须**真能命中**而非静默拒收；每种 zip 家族后缀的炸弹与越界条目都被 400 拒掉并点名原因（此前只查 `.zip`，而 docx/xlsx/pptx/epub 早已在白名单里 = 真实漏口）；`GET /api/works` 的 `ext_allow` 与服务端集合完全一致且不含 `html` |
| 57 | 顶栏悬停预览：鼠标移到用户胶囊上；再用 Tab 键聚焦同一位置；触屏设备直接点它。把鼠标从胶囊移进卡片本身；最后把鼠标移到昼夜切换键上 | 悬停与键盘聚焦都出卡，卡内显示用户名、今天的**点数余额**（单个合计数，与 `/account` 顶部同一个数，不按档拆开——悬停卡只负责"够不够用"，明细在 `/account`）、重置倒计时、作品数 / 优化记录数 / 可用工具数，以及「详细设置 →」链接（指向 `/account`）；鼠标移进卡片「不会闪关」；**移到昼夜键上不该弹卡**（锚点是胶囊 / `.who`，不是整个 `.logout-form`）；Esc 可关；卡片不压胶囊也不压昼夜键（实测留 8px / 10px 间隙）；卡内无任何注入元素（`img` / `script` / `iframe` 计数为 0） |
| 58 | 打开 `/account` 核对额度条、全站兜底、我的作品、最近使用记录、可用工具、模型设置六块；用 A/B 两个账号各调用几次 AI 后分别查看；把 `logs/ai_usage.log` 撑到超过 256KB 再看；再把 `uploads/manifest.json` 与 `config/optimizer_history.json` 分别改成坏 JSON | A 的使用记录里「只出现 A 的行」（B 与他人的路径 / 模型 / 状态码一律不带出，响应里也没有 `user` 字段）；面板的「已用 / 剩余」必须与真实拦截一致——连点超过 `AI_RATE_LIMIT` 次后卡片要给出冷却秒数，且 `/api/account` 的 `used` 与 `_ai_daily_users` 完全相同（不是从日志数出来的）；重置时间显示为下一个本地 0 点；日志超预算时仍能读到自己的近期条目且无残行乱码；两个存储各自损坏时接口仍 200，只在对应块标「暂不可读」，不整体 500；模型设置区只读、无输入框；「升级方案」跳到占位付款页 |
| 59 | 模型自选：在 `/account`「模型设置」把「拍照/视觉解题」槽选成 `qwen3.8-max`、「讲解/优化」槽选成「千问3.7 Max」，保存后各调一次解题、纯文字追问、带图追问、提示词优化 | 保存回 200 并回显 `selected`；`logs/ai_usage.log` 里 solve 行是 `qwen3.8-max`、tutor 纯文字行是 `qwen3.7-max`、**tutor 带图那一行必须回到视觉槽的模型**（不能因为对话历史里没图就把带图请求发给无视觉模型）；优化器两步都走文本槽 |
| 60 | 越权与串档：A 选好的模型不影响 B；抓包 POST `/api/account/model` 把 `vision=false` 的模型塞进 `vision` 槽；再试未知 id、空 body、非 JSON、多带一个字段 | B 仍走服务器默认；四种非法请求都 400 且中文说明原因（视觉槽那条要点名「不支持视觉理解」），且**拒绝写入不污染旧选择**（A 的 vision 槽仍是原值）；只传一个槽时另一个槽保持不动 |
| 61 | 点数池：拿一个账号连续调用直到被拦，中途改选贵/便宜模型各调一次；再看 `/account` 与悬停卡 | 余额按**模型扣点**下降（选 qwen3.8-max 一次掉 6.1 点、选 qwen-flash 一次掉 0.08 点），同样余额贵模型次数远少于便宜模型；被拦时 429 说的是「点数不足」或「今日已扣满 N 点（XX 档每日上限）」；`/account` 的 `quota.points` 与拦截器结算**完全相同**，悬停卡数字同步；上游报错/超时/被频控拦下那几次**一点也不扣** |
| 63 | 发放与重置：新注册账号后看 `/account` 余额；把老账号 `quota.period` 改成上月、`points` 改成 5000，再打开 `/account`；用 `deploy/grant_plan.py` 给它升一档 | 新注册账号余额为 **120 点**；跨月**不补发、不重置**（5000 仍是 5000）；`grant_at` 显示为 "—"；开通/升级只改档位（影响每日上限），不再自动补点；`grant_plan.py --list` 能列出所有账号的套餐/余额/今日已扣且**不出现任何密码哈希** |
| 62 | 清单容错：在副本里把 `config/ai_models.json` 删掉 / 写成坏 JSON / 只留一个 `vision=false` 的模型，然后调解题 | 三种情况服务都不 500：前两种退回代码内 `AI_MODEL_FALLBACK`，最后一种视觉槽拿不到合格模型时也要给出一个 id 并让上游报错原样回传（不静默换成无视觉模型瞎答）；改回正常文件后**无需重启**即恢复（清单每次调用重读）；`deploy/probe_ai_models.py` 能把不可用的 id 标成 FAIL 并提示从清单删除 |
| 55 | 作品删除的孤儿防护：A 上传后让 B 发起下载并**保持该响应不关闭**，A 立刻删除 | 删除返回 500「文件暂时无法删除（可能正被下载），请稍后重试」，清单条目**仍在**（不出现「清单已删、文件还在」的孤儿）；释放后重试删除成功且 blob 真从磁盘消失 |
| 64 | 外壳：桌面（≥1024）依次走完 9 个页面；数一下侧栏导航项；把窗口拉到 1100 与 390 各看一遍 | 每页侧栏都在、宽度 248 且 `position:fixed`；导航项 = 主页 + `portal.json` 启用的站内卡 + 账户中心 + 点数与方案，**当前页有且仅有一条 `is-active`**（`/simulator` 归到「数轴动点」）；1100 与 390 都不出现横向滚动（`scrollWidth ≤ innerWidth`）；390 时侧栏收起、顶栏汉堡能开抽屉、点遮罩或 Esc 能关 |
| 65 | 外壳细节：模拟器页看左上角第一个按钮；主页提问卡贴一道题点发送；`/solver` 只点一张卡；把鼠标停在侧栏用户胶囊上 | 模拟器不套侧栏且有「← 主页」；提问卡回车/圆形按钮都能送且送前有中文提示说明会扣点；ALT 多选提示在窄屏隐藏（按钮不换行、`清空`/`进入模拟器` 始终一行内）；悬停卡在视口内（数据回来后会重新定位，必要时翻到胶囊上方），不会有一张空卡躺在页面最底部 |
| 66 | 夜间：切到夜间后逐页看一遍，再刷新、再首访（清 `localStorage`） | 全站翻色（含侧栏、图标色块、卡片、表单、AI 气泡），画布同步重绘；刷新不闪白；偏好持久化，未设置时跟随系统 |
| 67 | 作品页说明区：展开/收起「接受的格式」；打开 `/prompt-optimizer` 看底部提示行 | 格式清单默认折叠，展开后完整可见且不撑破窄屏；优化器底部括号里是**真实模型 id**（不是空括号） |
| 68 | 优化器对话式：贴一句提示词发送 → 点澄清气泡里的选项 → 点「生成优化提示词」；再在输入框打「再精简一点，技术栈改成 Vue3」发送；最后点结果气泡的「看对比」 | 页面上**没有 Stepper**；用户气泡在右、AI 气泡在左带千问球；输入条 `position:sticky` 常驻视口底部且随长文自动增高（上限 168px）。第一轮出澄清题（选「其他」才出现自填框）；成稿气泡**只显示优化后**，点「看对比」才展开两栏（窄屏堆叠）。续问出**第 2 版**新气泡（不是覆盖旧的），notes 只写本轮改动；复制/下载对应当前那一版 |
| 69 | 优化器多轮续问的账与档：连问 3 轮后看 `/account` 点数与「历史对话记录」；A 出稿后 B 抓包带上 A 的 `history_id` 续问；把某条老记录（无 `turns`）拿来续问 | 每轮**只扣一次**且金额等于所选模型扣点（上游 502/超时那几轮一分不扣，`instruction` 缺失/超 2000 字直接 400 且不打上游）；历史列表**一段对话只占一行**，摘要报「共 N 轮」，点开能把整段对话重放回气泡流并可继续改；B 带 A 的 `history_id` 只会另起 B 自己的记录，A 的记录内容与轮次数**一字不变**，B 的列表里看不到 A 的记录；无 `turns` 的老记录续问时自动补出「原始 + 上一版」两段骨架，不报错也不丢历史 |
| 70 | 档位改名：登录后打开 `/prompt-optimizer/pricing`，再看 `/account` 与点数不足时的 429 文案 | 卡片名是 Pro / Max / Ultra，页面**不含「进阶」「旗舰」**；卡片下有一句「套餐名 Max / Ultra 指点数档位，与模型档 Max 系列无关」；`pricing.json` 的 key 仍是 free/pro/plus/ultra（`users.json` 的 `quota.plan` 不变，`grant_plan.py <用户名> plus` 照样能开通）；已付费用户的档位数字一个没变，429 文案里的档名自动变成「Max 档」 |
| 71 | 查账接口鉴权（令牌模式）：`admin_token.txt` 与 `admins.txt` 都删掉后请求一次；只写一个空的 `admin_token.txt` 再请求；正确令牌请求；分别用无头、错头、`?token=`、`Authorization: Bearer` 请求；连发 11 次错令牌后再用正确令牌 | 两文件都没有 → 404；空文件 → 401（绝不 200）；正确令牌 → 200 且带 `Cache-Control: no-store`；其余传法全 401（无头且无登录态也算 401）；第 11 次起 429 且**封锁期内正确令牌也拒**（带 `Retry-After`）；响应体里 `"hash"`/`scrypt` 计数为 0，`users.json` 里每个真实 hash 值都不在响应里 |
| 72 | 查账口径：老板双击「查服」看余额 / 今日已扣，同时服务器跑 `python3 deploy/grant_plan.py --list` | 两份逐行一致（同一 `_settle` 的两个出口）；`/account` 页面上某账号的余额与查账接口的 `points` 相等；服务重启后「今日已扣」归零但余额不变（面板与查账接口对这条口径的说明一致） |
| 73 | 模型设置：`/account` 用 Tab 进两组单选、方向键换选、跳过灰选项；改一项后看按钮与状态字；保存后刷新；断网再保存 | 没有下拉了，是两组原生 radio；非视觉模型在解题槽**可见但灰**且写明「不支持图片…所以这里不可选」；每条显示档位 badge、每次扣点、按余额与今日剩余估的「约 N 次」（两者取小，先到者为准）；改了才亮「保存」，状态字走 灰/琥珀/绿/红 四态；保存后刷新仍是新值；断网保存出红字且可重试 |
| 74 | 查服故障面：地址写错端口、服务未启动、密码打错、账号不在 `admins.txt`、服务器两个文件都没有、票据过期、连错 11 次、服务器 `users.json` 损坏 | ✅ 各给一句人话结论 + 「详情」可展开（含 URL、HTTP 码、响应前 300 字符、异常名）；票据在任何 Label/状态/复制的详情里都是 `***`；401 会自动弹回设置窗让你重登；200 但不是 JSON → 点名「多半端口打错被别的网站接走」；200 但缺 `accounts` → 「服务器版本太旧」 |
| 75 | 会话模式建权：`admins.txt` 只有 `# 注释` → 请求；写入 `boss` 后用 boss 登录再请求；用普通账号登录再请求；把中文用户名写进去再试；同时在 `admins.txt` 与 `admin_token.txt` 都开着时两种身份各请求一次 | 只有注释 → 401（不把"文件存在"当授权）；boss → 200 且 `no-store`；普通账号 → **403** 且日志记一行 `越权`；中文名照常通过；两种通道并存互不影响；把 `admins.txt` 删掉、令牌文件也不在 → 404 |
| 76 | HTTPS 指纹：自签证书起服务后，「查服」首次连接分别点「否」/「是」；换一份证书再连；地址仍写 `http://` 连同一个端口 | 点「否」时服务器**一个请求都收不到**（密码没出本机）；点「是」才登录成功并记住指纹；换证书后再连弹「证书变了」（默认「否」），拒绝时同样不发请求；http 打 TLS 端口 → 提示改 https 且设置里的地址自动预填 `https://`；登录响应 cookie 带 `Secure` |
| 77 | 24点计算器：`3,3,8,8` 点计算；再试 `1,1,1,1`、`1,2,3,4`、`0.5,1.5,6,8`；只填两个框点计算；把窗口拉到 390 | `3,3,8,8` 恰好 1 条 `8÷(3-(8÷3)) = 24`；`1,1,1,1` 显示「无解」而不是空列表；`1,2,3,4` 21 条且**没有** a+b/b+a 这类重复；小数那组能出解（证明没被浮点误差吃掉）；只填两个框给红色行内提示且结果卡不出现；390 下四个输入框变两列、无横向滚动；夜间档卡片、输入框、` = 24` 高亮都可读 |
| 78 | 主题页：进 `/theme` 数一下侧栏底部顺序；分别点三张卡，每次去 `/portal`、`/point24`、`/simulator` 各看一眼；切到夜间再看一轮；用 Tab + 方向键走一遍；刷新、换页、「恢复默认」各一次；最后清掉 `localStorage` 首访 | 侧栏底部是 **主题 → 账户中心 → 点数与方案 → 昼夜 → 用户/退出**，进 `/theme` 时「主题」是唯一的 `is-active`；三张预览卡里迷你界面**各不相同**（新拟态有双向阴影、Claude 标题是衬线且按钮是深赤陶、玻璃有虹彩底），点中哪张全站就换成哪套且卡上出现「使用中」；模拟器画布底色与网格跟着皮肤走（不能出现网格看不见）；夜间档每套都翻色且不闪白，正文对比度 ≥4.5；方向键换选会**直接生效**（不是只移焦点），整组只有一个 Tab 停靠点；刷新与换页后皮肤保持，「恢复默认」后 `html` 上没有 `data-skin` 且按钮变灰；未选皮肤时站点与 2026-11-08 之前完全一致（`main/shell/neu/portal.css` 一行未改） |
| 80 | 文件处理器 · 打包：拖两个 txt 进去点「开始处理」；再把一个含子目录的文件夹拖进去 | 进度到 100% 出现结果卡，类型写「已压缩」；下载的 zip 里 `b/c.txt` 这类相对路径原样保留；文件夹上传的 zip 顶层是文件夹名（如 `album/x.jpg`、`album/sub/y.jpg`） |
| 81 | 文件处理器 · 解压：传一个含中文目录的 zip，再传 `.tar.gz` 与单文件 `.gz` | 结果卡写「已解压」，预览树是 `作业/答案/xxx.txt` 这种结构且没有 `__MACOSX`；下载得到以原包名为顶层的 zip；单文件 `.gz` 解出的文件名还原为 `note.txt`；解压后的单文件可从预览里单独下载 |
| 82 | 文件处理器 · 安全与历史：传 `../evil.zip`、符号链接 zip、加密 zip、高压缩比 zip；换账号访问别人的下载链接；把历史记录 `meta.json` 的 `created_ts` 改到 31 天前后刷新页面 | 四类恶意包都 400 且给中文原因（路径/符号链接/密码/炸弹），没有文件落到任务目录外；他人访问返回 404 且列表里看不到；31 天前的记录刷新后消失；单文件 100MB / 合计 200MB / 空间 300MB 三条限额各自命中时都有明确提示（空间满为 507） |
| 83 | 动图制作器 · 导入与上限：未导入时看侧栏；导入一段 6s/24fps/640×360 的 mp4；再拖一个 `.txt` 和一个超 200MB 的文件 | 未导入时时长/清晰度/帧率滑块、文件名、制作按钮全灰；导入后时长上限=6.0s、清晰度 100%=640×360、帧率上限≈源帧率，文件名自动填 `源名.gif`，meta  chips 显示文件/大小/时长/源尺寸/源帧率；非视频与超限各给中文拒收提示，不进入截取态 |
| 84 | 动图制作器 · 截取与联动：拖时长滑块到 2s、清晰度到 100%、帧率到 24；拖截取轨左右把手与中间窗口、点空白跳转；聚焦窗口按 ←/→（Shift 加速） | 输出尺寸/总帧数随滑块即时刷新（2s×24=48 帧）；截取窗宽度=时长/源时长，拖动时视频同步 seek，窗口与时长滑块双向同步；键盘微调 ±0.1s（Shift ±1s）且时长不变；读数条 `0:0x.x – 0:0y.y（z.zs）` 实时更新 |
| 85 | 动图制作器 · 编码与导出：设 320×180/2s/12fps 点「制作并导出」；中途点「取消」再重做；点「再做一张」；下载结果用十六进制查看 | 进度条逐帧推进到 100% 出结果卡（尺寸/帧数/帧率/时长/体积）；下载文件头为 `GIF89a`、逻辑屏幕=输出尺寸、预览图正常播放、文件名取自输入框；取消后进度收起、参数保留、提示可重试，重做仍成功（Worker 不残留）；「再做一张」清空结果回参数态；全程控制台无报错 |

## 查服桌面端（Windows）

`查服/查服.pyw`（**不在本站目录内**，因此不会被打进发布包）是一个 tkinter 单文件小程序：
双击打开 → 填服务器地址（`https://47.116.140.253:5000`）+ 站内账号密码（服务器 `config/admins.txt`
里的那个账号）→ 点「登录并连接」，之后每次打开直接刷新，不用再输密码。列表是全站账号名、套餐、
余额、今日已扣、每日上限与两槽模型选择。**只显示账号名，永不显示密码**
（接口本身就不返回哈希）。

TLS：自签证书没有第三方签章，所以走**指纹固定**——握手完成后、发出任何字节（密码/票据）之前先比
SHA-256；首次连接弹窗显示指纹让你去服务器上核对，指纹变了会拦下来问清楚（默认「否」，别输密码）。
地址若还是 `http://`，标题栏会挂红字「明文」，服务端换成 HTTPS 后第一次连接会提示并把地址预填成
`https://`。

配置存 `%APPDATA%\shuzhou-chafu\config.json`：地址、用户名、**登录票据**（服务端签发的会话 cookie）、
**信任的证书指纹**；**密码不落盘**，只在点「登录并连接」那一下 POST `/login` 用一次。票据过期（或服务器
删了 `secret_key.txt` 重签）→ 401 → 自动弹回设置窗重输密码。默认按余额升序（最该看的排最前），
点表头可换列排序；余额为 0 的行红字、今日打满的行琥珀色；「复制全部」写 Tab 分隔文本，可直接粘进表格。
取数在后台线程里做，窗口不会「未响应」；任何提示与「详情」里出现的票据一律显示成 `***`。

## 已知限制

- **链路已是 TLS，但证书是自签的**：没有第三方签章，浏览器首访要手动「继续访问」，这等于训练所有人忽略证书警告——所以对浏览器用户，中途被冒充时是防不住的（点了「继续访问」就等于认了对方）。真正享受到保护的是「查服」桌面端：它固定 SHA-256 指纹，首次核对之后换证书会被拦下。要彻底解决得等已备案域名 + 受信证书。
- **没有 HSTS，也刻意不加**：自签 + HSTS 会让「继续访问」这条出路消失，站点直接打不开。
- **桌面端的登录票据明文存在 `%APPDATA%\shuzhou-chafu\config.json`**：能读到这个文件的人就能以该账号身份查账。密码不落盘，票据本身**没有到期时间**（Flask 会话 cookie 的常态）——要作废一张已发出的票据只有换服务器 `secret_key.txt`（全站重登），日常吊销靠 `admins.txt` 删人（此时请求会被 403 挡下，但票据本身仍签得动）。
- **今日已扣与全站总闸是进程内计数**：服务重启归零（余额是持久的）。查账接口带 `server_date`，桌面端也在汇总行写明这一口径，别把重启后的今日数当账本。
- **查账节流按 `remote_addr`**：将来上 nginx 反代后 `remote_addr` 变成 `127.0.0.1`，节流会退化为全局封锁，届时要改成读 `X-Forwarded-For`（只信任本机代理）。
- 折线模板的 θ 限制在 (0°, 90°)：θ=90° 时"自动镜像回轴"会退化成原路折回，故不允许；需要垂直折段时请把 φ 设为手动值。
- 折点拖拽的磁吸半径固定为屏幕 8px，因此缩放级别越大，吸附的世界单位范围越小（放大后更精细）。
- 折点拖拽目前只支持折点 c；折段夹角 θ、折段长 h、第三段长度仍需在参数面板调整。
- t_state 的"反向"动作取"上一段末速度的相反数"，忽略该段填写的 v 字段（见编辑器提示）。
- t_meet 与其他模板绑到同一槽位时按普通覆盖规则处理（后者覆盖前者），
  不会自动把 t_meet 的 B 点让位给其他模板——需要用户自行调整绑定。
- 手动修改"总时长"后，若再增删/调序/改绑/启停模板，总时长会重新自动计算。
- 导出 JSON 仅包含配置，重新导入功能在后续计划中。
- 浏览器控制台暴露了 `window.__simDebug`（axis/engine/animator/renderer/foldDrag/refresh），仅供调试。
- AI 解题：同一种模板在一条 AI 结果里出现多次时，参数以第一次出现的为准（/api/preset 按模板 id 归一化）；
  视觉识别精度取决于所选模型，交叉验证失败时请以验证表格定位错误段。
- 交叉验证「✗ 失败」多数情况是**模型自己把锚点算错了**（实测出现过 t=2 时把 1 写成 0），
  属于验证机制正常工作；此时巡演仍按模拟器真实位置演示。
- 模板选择页解题结果经 sessionStorage 传给模拟器（`?ai=1`），故**刷新模拟器或新开标签不会恢复**该结果；
  重新解题请回模板选择页。
- 自动巡演依赖 requestAnimationFrame：浏览器标签处于后台/隐藏时 rAF 停摆，巡演会暂停，属预期。
- 小讲堂问答每轮都会携带最近 20 条历史，轮数越多 token 消耗越大；图片仅首轮发送。

## 后续计划（P2）

- 曲线模板（参数方程曲线路径，接口已在 MotionTemplate 中预留 kind='fold' 泛化）。
- 配置导入（读取导出的 JSON 一键恢复现场）。
- 相遇三角形问题（三点两两距离）；槽位已扩到 A–Z，可直接组合多个 t_meet 表达。
- 折线模板支持多点弯折、按角度约束的翻折题型库。
- 事件日志导出为练习题文案（自动生成含答案的题目）。
- 小讲堂与画布联动：把问答中提到的时刻一键跳到时间轴（目前巡演已具备跳帧能力，可复用）。
