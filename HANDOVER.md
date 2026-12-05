# 项目交接书 · usefulltool.cn（数轴动点 / 实用工具 Web）

> 交接日期：2026-12-05　当前线上：`bdd413b`　当前 GitHub main：`45cd6c2`
> 读者：下一个接手的 Agent。假设你能力很强、但**没有**本会话的记忆，请先通读本文再动手。
> 与 `README.md` 的分工：README 讲「功能怎么用、自检清单」；本文讲「项目现在什么状态、怎么部署、怎么协作、有哪些坑和债」。

---

## 0. 一页速览（先看这张表）

| 项 | 值 |
| --- | --- |
| 项目 | 初中数学教学工具站 + 通用实用工具站（Flask 单体 + 门户） |
| 线上地址 | `https://47.116.140.253/`（域名 `usefulltool.cn` 已解析但备案/证书未搞定，浏览器会告警） |
| 服务器 | 阿里云轻量应用服务器，Ubuntu 22.04，公网 IP `47.116.140.253`，root 登录 |
| 应用目录 | `/opt/实用的工具_web/数轴动点_web`（注意中文路径；旧目录 `/opt/shuzhou_web` 已废弃） |
| 服务 | systemd `shuzhou-web`，gunicorn **单 worker + gthread×16 + watchdog**，直接监听 **443**（自带 TLS，无 nginx） |
| 代码本地目录 | `C:\Users\shanxin\Desktop\实用工具 web\数轴动点_web`（Windows，Git Bash） |
| 出包目录 | `C:\Users\shanxin\Desktop\实用工具 web\deploypkg\`（父目录）；仓库内另有 `deploypkg/` 存放“已发布包副本” |
| GitHub | `https://github.com/XiaoBei-neword/usefulltool.cn-v1.21.3`（**PUBLIC**，默认分支 `main`） |
| GitHub 账号 | `XiaoBei-neword`（uid 356825815，老板的账号） |
| git 身份（必须） | `user.name=shanxin`　`user.email=3751192714@qq.com`（该邮箱挂在账号下，否则热力图不亮） |
| 技术栈 | Flask 2.3 单文件 `app.py` + Blueprint `filebox.py`；Jinja2；原生 JS/CSS；无构建步骤；无数据库 |
| 最新包 | `m_bdd413b.tar`（1,013,248 B，sha256 `35592bbc…d1e9697`，含文件处理器 + 动图制作器） |
| 线上判定 | 以服务器上 `RELEASE_TAG.txt` 的内容为准（部署只解 tar，不含 `.git`，`git log` 判不了线上） |
| 已知 P0 风险 | 记忆记录 `qwen3.8-flash` 免费额度 11-25 到期 → **AI 解题/优化/侵权初诊可能已挂**，接手第一件事先验 |

---

## 1. 接手后前 30 分钟（只读核查）

以下命令**全部可直接粘贴**（零占位符）。服务器命令由老板执行，或经老板明确授权后执行。

### 1.1 本地仓库状态

```bash
cd "C:\Users\shanxin\Desktop\实用工具 web\数轴动点_web"
git status --short
git log --oneline -5
git ls-files | wc -l          # 92（提交本交接书后为 93）
git config user.name; git config user.email   # 应为 shanxin / 3751192714@qq.com
```

期望：工作树干净、HEAD 能对上提交记录；跟踪文件数 92（若本交接书已提交则为 93）。

### 1.2 线上状态（服务器上执行）

```bash
systemctl show -p WorkingDirectory --value shuzhou-web
cat /opt/实用的工具_web/数轴动点_web/RELEASE_TAG.txt; echo
systemctl is-active shuzhou-web
curl -k -I https://127.0.0.1/
curl -k -I https://127.0.0.1/gif-maker
```

期望：目录为 `/opt/实用的工具_web/数轴动点_web`，TAG=`bdd413b`，服务 `active`，两个 URL 均能返回（`/gif-maker` 未登录时会 302 去登录，属正常）。

### 1.3 AI 链路（P0，最可能坏）

在浏览器注册一个小号（注册即送 120 点），用「拍照解题」选 **千问3.8 Flash** 跑一题；再点一次「提示词优化」的初诊。
- 正常：返回结果并按 `config/ai_models.json` 扣点。
- 异常 403/404/模型不存在：说明模型 ID 被阿里云下线或免费额度耗尽。处理见 §9.1。

更省事的探测：仓库自带只读探针，**在服务器上**跑（它自己读私有 `ai_config.json`，不打印 Key、不改配置、不重启服务）：

```bash
APP=$(systemctl show -p WorkingDirectory --value shuzhou-web)
python3 "$APP/deploy/probe_ai_models.py"
```

输出会逐个模型给出可用/不可用结论；只想探某几个可加 `--only qwen3.8-flash,qwen-flash`。

---

## 2. 项目是什么

面向初中数学的在线工具站，外面套了一个通用工具门户。核心能力：

- **数轴动点模拟器**（起家功能）：参数化动点问题，引擎在 `static/js/engine/`（`Animator/Axis/Renderer` + 各题型模板 `t_bounce/t_fold/t_meet/t_state/t_uniform`）。
- **AI 解题 / AI 讲解 / AI 导师**：拍照或输入题目，走阿里云百炼（DashScope）兼容模式接口；按点数计费。
- **提示词优化器**：提取→改写→定稿三段式，带历史记录与价格页。
- **文件处理器**（filebox）：拖拽上传、zip 解压、多文件打包下载、30 天历史；**文件只在浏览器与服务器临时区流转，不进 AI 计费**。
- **动图制作器**（gif-maker）：导入视频→双柄截取→浏览器本地抽帧+编码 GIF；**视频不上传、不占点数**。
- **周边工具**：文本工具、日期工具、24 点、作品收藏、主题（液态玻璃/皮肤）、账号与点数中心、门户。

门户是“工具目录”的唯一入口：新增工具除了写页面和路由，还要登记到门户（见 §4.3）。

---

## 3. 当前进展与版本事实

### 3.1 最近三波（按 commit）

| commit | 内容 | 状态 |
| --- | --- | --- |
| `45cd6c2` | docs：README 记录 filebox+GIF 上线状态（线上 `bdd413b`） | 已推 GitHub |
| `7e88bf4` | chore(release)：仓库收录 `deploypkg/m_bdd413b.tar`，`.gitattributes` 加 `deploypkg/ export-ignore` 防包套包 | 已推 |
| `bdd413b` | feat(gif-maker)：动图制作器完整功能 | 已上线（老板 2026-11-27 确认部署） |
| `6c6410c` | feat(filebox)：文件处理器 | 已包含在 `bdd413b` 包内上线 |

> `m_6c6410c.tar` 已被 `m_bdd413b.tar` 取代，不要再拿旧包部署（会丢 GIF 制作器）。

### 3.2 已完成的验证

- GIF 制作器在**内置隐藏浏览器**（0×0 视口）里用脚本驱动全链路验证过：导入/上限随源/双柄联动/键盘微调/编码（产物为合法 GIF89a）/取消/重编码/再来一次/格式与体积守卫/暗色模式/窄屏折叠/无控制台报错。
- 发布包验证：内容含 filebox+gif、**零私有配置**、sha256 与 `RELEASE_TAG` 正确、`git archive` 中不含 `deploypkg/`（因此包不会套包）。
- GitHub 热力图归属：新提交已确认挂到 `XiaoBei-neword` 名下；**历史提交仍不亮**（老板明确选择“先不动历史”，禁止未经同意 force-push 改写历史）。

### 3.3 还没做的验证（接手后补）

- GIF 制作器的**真机**验收：README 自检表第 83–85 条（源帧率探测是“≈”近似值，隐藏标签页会触发自动播放节流导致误判；长视频内存与耗时未实测）。
- AI 链路在线可用性（见 §1.3 / §9.1）。
- 域名证书与备案（见 §9.3）。

---

## 4. 代码地图

### 4.1 目录与文件（92 个跟踪文件，无子模块、无 tag；加上本交接书 93）

```
app.py                     # 2571 行单体：全部页面路由、账号/点数、AI 调用、作品、门户
filebox.py                 # 596 行 Blueprint：/filebox 与 /api/filebox/*
release.ps1                # 82 行：本地发布树构建 + 三道闸门（不部署）
deploy_release.sh          # 50 行：服务器端安装器（CONFIRM_DEPLOY 硬闸门）
requirements.txt           # flask>=2.2,<3.0 ; gunicorn>=21.2,<24
README.md                  # 功能说明、部署片段、逐行自检清单
.gitattributes             # *.sh 强制 LF；deploypkg/ export-ignore
.gitignore                 # 忽略 release_tree/、私有配置、运行时数据
config/                    # 入库的公共配置 + 私有配置（私有只存在于服务器，见 §8）
deploy/                    # 服务器运维脚本（gunicorn/HTTPS/watchdog/探活/服务单元）
templates/                 # base 外壳 + 各页面 + _icons.html 图标宏
static/css/ static/js/     # 每页一份，无打包；js/vendor/gifenc.js 为 GIF 编码库
static/js/engine/          # 数轴动点动画引擎与题型模板
deploypkg/m_bdd413b.tar    # 已发布包副本（出包时被 export-ignore 排除）
```

### 4.2 路由总表（`app.py`）

页面：`/`（登录后重定向/门户）、`/portal`、`/login`、`/logout`、`/register`、`/simulator`、`/solver`、`/prompt-optimizer`、`/prompt-optimizer/pricing`、`/text-tools`、`/date-tools`、`/point24`、`/works`、`/account`、`/theme`、`/gif-maker`。

API：`/api/ai/solve|tutor|diagnose|optimize_extract|optimize_refine|optimize_revise`，`/api/account`、`/api/account/model`、`/api/admin/accounts`（令牌/名单私有），`/api/preset`、`/api/templates`、`/api/export`、`/api/works`（含上传/下载/删除）、`/api/optimizer/history`（含 `<rid>`）。

`filebox.py`：`/filebox`、`/api/filebox/list|upload`、`/api/filebox/<jid>/download|file`、`DELETE /api/filebox/<jid>`。

### 4.3 新增一个工具要动的 3 个地方（容易漏）

1. `app.py` 顶部 `PORTAL_DEFAULT_CARDS`（第 56 行附近）加卡片；`tier` 决定分组。
2. `config/portal.json`——**门户的真实数据源（运行时以此为准）**，卡片要同步加，`nav` 字段决定左侧导航名称。
3. `templates/_icons.html` 里加/选图标宏分支；新页面模板 + `static/css|js` 对应文件。

新页面记得加 `@login_required`；需要暴露给前端的常量用 `render_template(..., key=value)` 下发（GIF 制作器就是用 `max_video_mb=200` 下发上限）。

### 4.4 数据存储（没有数据库）

- `config/users.json`：账号、点数账本、套餐（**私有，绝不入库/入包**）。
- `config/pricing.json`：套餐、价格、每日扣点上限、全站每日点数上限（`global_daily_points=3000`）、注册赠送（120 点，一次性，不月发、不滚存）。**入库，随包发布，改价不用改代码**。
- `config/ai_models.json`：模型清单、视觉能力、点数单价、成本口径。**入库，模型 ID 下线时改这里即可**。
- `config/templates.json`、`config/ai_*.md`：提示词与模板，入库。
- 运行时目录：`data/`（作品等）、`uploads/`（filebox 临时区）、`ssl/`、`config/optimizer_history.json`、`config/admin_token.txt`、`config/admins.txt`、`config/secret_key.txt`、`config/ai_config.json`（API Key）——**全部私有**。

---

## 5. 部署格式与流水线（重点）

### 5.1 设计原则

- 发布包 = `git archive HEAD` 的跟踪文件 + 自动写入的 `RELEASE_TAG.txt`；**私有配置与运行时数据永远不进包**。
- 出包与部署分离：`release.ps1` 只构建、绝不部署；部署必须显式 `CONFIRM_DEPLOY=1`。
- 部署前自动备份、失败可回滚；部署后重启 systemd 服务。
- 线上版本只认 `RELEASE_TAG.txt`；仓库里没有 git tag。

### 5.2 本地出包（Windows，PowerShell 5.1 兼容）

```powershell
cd "C:\Users\shanxin\Desktop\实用工具 web\数轴动点_web"
powershell -NoProfile -ExecutionPolicy Bypass -File release.ps1
```

`release.ps1` 的闸门（任一失败即中止）：
1. 用 `git archive` 生成 `release_tree\`；顺手剥离任何被误跟踪的私有配置。
2. 所有 `.sh` 必须是 LF（CRLF 会让 Linux bash 报 `$'\r': command not found`）。
3. `app.py` AST 语法解析通过。
4. 测试客户端：`GET /` 必须 200、`POST /login` 必须 302（用临时 `SECRET_KEY`，不落 secret 文件）。
5. 写 `RELEASE_TAG.txt` = 当前短 SHA。

打包（**必须**用 Windows 自带 bsdtar，且用相对路径；Git Bash 的 tar 处理不了中文绝对路径）：

```powershell
cd "C:\Users\shanxin\Desktop\实用工具 web\数轴动点_web"
powershell -NoProfile -Command "& 'C:\Windows\System32\tar.exe' -cf '..\deploypkg\m_bdd413b.tar' -C 'release_tree' ."
```

> 规则：`-cf` 里的包名按新 SHA 替换（如 `m_<新sha>.tar`）；命令里**不要**出现 `$env:` 展开、不要出现中文绝对路径、不要用 Git Bash 的 tar。包的输出目录是**父目录** `桌面\实用工具 web\deploypkg\`。

如需让 GitHub 仓库也带一份包副本（老板会看，便于下载/热力图）：

```bash
cd "C:\Users\shanxin\Desktop\实用工具 web\数轴动点_web"
cp "../deploypkg/m_bdd413b.tar" deploypkg/
```

### 5.3 上传与部署（老板执行；命令贴即用）

```bash
scp "C:\Users\shanxin\Desktop\实用工具 web\deploypkg\m_bdd413b.tar" root@47.116.140.253:/root/
```

```bash
CONFIRM_DEPLOY=1 bash /opt/实用的工具_web/数轴动点_web/deploy_release.sh /root/m_bdd413b.tar
```

`deploy_release.sh` 的行为：无 `CONFIRM_DEPLOY=1` 直接拒绝；包内出现私有配置直接拒绝；先备份到 `/root/shuzhou_backup_<月日_时分秒>.tar`；解包覆盖目标目录；`systemctl restart shuzhou-web`；打印回滚命令：

```bash
tar -xf /root/shuzhou_backup_<时间戳>.tar -C /opt/实用的工具_web/数轴动点_web && systemctl restart shuzhou-web
```

> 上面是模板；实际部署时脚本会把真实备份路径打印出来，回滚直接复制打印的那一行即可。

部署后核对：

```bash
cat /opt/实用的工具_web/数轴动点_web/RELEASE_TAG.txt; echo
systemctl is-active shuzhou-web
curl -k -I https://127.0.0.1/
```

### 5.4 服务器形态要点

- gunicorn 由 systemd `shuzhou-web` 拉起：`--workers 1 --worker-class gthread --threads 16 --timeout 15`，配 watchdog（`deploy/install_watchdog.sh`，每 20 秒探活，连续 2 次非 200 就重启）。
- 端口 443 由 systemd drop-in 的 `PORT=443` 指定；**直接 TLS，没有 nginx**；证书在 `ssl/`（自签，未覆盖域名）。
- 应用根目录含中文；取目录一律用 `systemctl show -p WorkingDirectory --value shuzhou-web`，不要凭记忆。
- 同机 `ai_fridge.service`（:8080）是**另一个旧项目**（AI 膳食管家），与本仓库无关，别动。
- 有“查账”用的小工具在服务器侧/桌面侧（不在本仓库），依赖 `config/admin_token.txt` 与 `config/admins.txt`；令牌别外传。

---

## 6. GitHub 协作（XiaoBei-neword 账号）

### 6.1 仓库与身份

- 仓库是 **PUBLIC**：`https://github.com/XiaoBei-neword/usefulltool.cn-v1.21.3`，默认分支 `main`。
- 提交身份必须是 `shanxin <3751192714@qq.com>`。该邮箱已挂在账号下；用 `shanxin@localhost` 提交会显示 `login:null`，**热力图不亮**（历史提交就是这么废掉的）。
- 当前仓库本地配置已设为该邮箱；新建 clone 时先设置：

```bash
git config user.name "shanxin"
git config user.email "3751192714@qq.com"
```

### 6.2 推送

```bash
cd "C:\Users\shanxin\Desktop\实用工具 web\数轴动点_web"
git add HANDOVER.md          # 按实际改动只加具体文件，别用 git add -A
git commit -m "type(scope): 一句话说清为什么"
GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never git push -v origin main
```

- 偶发 `schannel: failed to receive handshake`：**原样重试**即可，属网络抖动。
- 不要 `git push --force`；老板已决定**不改写历史**，历史提交保持不归属状态。若将来要补热力图，必须先拿到老板明确同意。
- 不要把 `config/users.json`、`ai_config.json`、`secret_key.txt`、`admin_token.txt`、`admins.txt`、`optimizer_history.json`、`uploads/`、`data/`、`ssl/` 加入 git。`.gitignore` 已覆盖，但 `git add -A` 前仍要 `git status` 复核。

### 6.3 包副本入库与“防套包”

- 已发布的 tar 放在仓库 `deploypkg/`，`.gitattributes` 有 `deploypkg/ export-ignore`。
- 效果：仓库里看得见、能下载；但 `git archive` 出包时**不会**把它卷进去。该行不能删，否则包会套包、体积指数膨胀。
- 校验方法：

```bash
git archive HEAD | tar -t | grep -c "^deploypkg/"   # 必须是 0
```

### 6.4 仓库里有什么、没什么

- 有：代码、模板、静态资源、公共配置、部署脚本、README、本交接书、已发布包副本。
- 没有：任何密钥/令牌/用户数据、运行时上传文件、数据库（本来也没有）、git tag、CI 配置、自动化测试目录。

---

## 7. 账号 / 点数 / AI 体系

- 注册即送 **120 点**，一次性，不按月发、不滚存；套餐定义在 `config/pricing.json`（免费档每日最多扣 60 点，付费档 300，全站每日上限 3000）。
- 每次 AI 调用按 `config/ai_models.json` 的 `points` 扣点；单价按阿里云百炼单价 × 本站 token 画像折算（口径写在文件 `_说明`/`_成本口径` 里，改价要跟着重算）。
- 模型分 `premium / standard / economy`，且有 `vision` 标记：**vision=false 的只能用在文本槽**（讲解、优化、初诊），视觉槽（拍照解题）必须 vision=true。
- API Key 来源优先级：环境变量 `AI_API_KEY` > `config/ai_config.json`（服务器私有）；base URL 默认 `https://dashscope.aliyuncs.com/compatible-mode/v1`。
- 上游 403（免费额度耗尽）已在 `01ec4fc` 改成友好提示，不会再把原始 JSON 甩到页面上。
- 管理接口 `/api/admin/accounts` 需要 `admin_token.txt` 或 `admins.txt` 内的站内账号；有失败节流（600 秒窗口 10 次）。

---

## 8. 安全红线（三层防线）

私有清单（**任何情况下不得**进入发布包、GitHub、README、聊天记录）：

```
config/users.json          config/secret_key.txt
config/ai_config.json      config/admin_token.txt
config/admins.txt          config/optimizer_history.json
uploads/  data/  ssl/
```

三层防线：
1. 这些文件在 `.gitignore` 里 → 不进 git → `git archive` 天然没有。
2. `release.ps1` 构建后强制剥离（即便有人误跟踪）。
3. `deploy_release.sh` 解包前用文件名正则拒绝含私有文件的包。

其它：
- 老板粘贴过任何密钥/令牌，要提醒**轮换**。
- 服务器命令必须贴即用、零占位符；不要给 `<你的IP>` 这种让老板自己填的东西。
- 部署、推送、改线上配置等动作，未获明确授权不要做；准备可审阅的产物后再请求确认。

---

## 9. 已知问题与技术债

### 9.1 P0：AI 模型额度/ID 可能已失效

- 记忆记录：`qwen3.8-flash` 免费额度 **11-25 到期**（约 10 天前），尚未实测。若解题/优化 403/“模型 id 不存在”，处理顺序：
  1. 在服务器跑 `APP=$(systemctl show -p WorkingDirectory --value shuzhou-web) && python3 "$APP/deploy/probe_ai_models.py"` 看哪些模型还活着；
  2. 改 `config/ai_models.json`（删/换 ID、重算 points）；
  3. 若 Key 本身失效，改服务器 `config/ai_config.json` 或环境变量（**在服务器上改，不要入库**）；
  4. 重新出包→上传→`CONFIRM_DEPLOY=1` 部署，并核对 `RELEASE_TAG.txt`。
- 注意：阿里云会**批量下线/改名**模型；模型 ID 是易腐配置，不要把 ID 写死在代码里。

### 9.2 GIF 制作器只有隐藏浏览器验收

- 隐藏标签页自动播放被节流，源帧率探测会 fallback 到 “≈30 fps”；真机应显示 “≈源帧率”。需要老板在真机跑一遍 README 自检表第 83–85 条。
- 900 帧上限、200MB 导入上限是保守值；长视频/高分辨率下的内存与耗时未实测。
- 编码库 `gifenc` 通过 `importScripts` + CJS shim 加载，Worker 里没有 DOM；改 Worker 代码时别引入 `window`/`document`。

### 9.3 域名与证书

- `usefulltool.cn` 已解析到该 IP，但 ICP 备案未完成；证书是自签且不含域名 → 浏览器告警。
- 目前 gunicorn 直接 443 TLS（无 nginx）。备案完成后建议二选一：换正式证书继续直连，或加 nginx 反代并做 80→443 跳转/证书自动续期。动手前先跟老板确认。

### 9.4 单 worker 与并发

- **单 worker 是硬约束，不是偷懒**：`users.json`、点数扣费、限流计数、优化器记录都用**进程内锁**，按单进程设计；加 worker 会串账/重复扣费。
- 并发靠 gthread：16 个请求线程。慢 AI 请求占住线程，16 个都占满后新请求排队；纯 TLS 握手不会堵主循环（gunicorn 默认握手推迟到请求线程，`--timeout 15` 负责杀掉真卡死的 worker）。
- 全站每日 3000 点上限是费用闸门，不要随意调高。真要横向扩容，前提是先把账本/限流迁到外部存储（Redis 或 DB），再谈多 worker。

### 9.5 备份与可观测性

- 目前**只有部署时**自动备份整目录；`config/users.json`、`data/`、`uploads/` 没有定时备份，也没有异地副本。
- 没有集中日志/告警/监控；排查靠 `journalctl -u shuzhou-web`；看门狗日志在 `/var/log/shuzhou-web-health.log`，定时器 `shuzhou-web-health.timer`（`systemctl list-timers shuzhou-web-health.timer --no-pager`）。

### 9.6 工程质量

- `app.py` 2571 行单体；发布闸门只有两条断言（GET /、POST /login），**没有自动化测试**（`release.ps1` 预留了 QA-5/QA-2 hook）。
- 前端无构建、无 lint；每页一份 JS/CSS，靠命名约定。
- 仓库无 tag、无 CI；线上版本身份依赖 `RELEASE_TAG.txt`。

---

## 10. 优化方向（按优先级）

**P0（接手即做）**
1. 验 AI 全链路，替换失效模型/Key，必要时重新部署并定价。
2. 真机验收 GIF 制作器（帧率、长视频、取消/重编码），修掉真机才暴露的问题。

**P1（近期）**
3. 运行时数据定时备份（`config/users.json`、`data/`、`uploads/`）+ 至少一份异地；写进 `deploy/`。
4. 域名备案与证书（Let's Encrypt 或云厂商证书），消除浏览器告警。
5. 日志与告警：5xx、AI 上游 4xx/额度、服务重启；`journalctl` 之外留痕。
6. 把发布闸门扩成真正的冒烟测试（至少覆盖登录后门户、GIF 页面 200、AI 接口未配置 Key 时的友好错误）。

**P2（有余力）**
7. 拆分 `app.py`：账号/点数、AI、作品、门户各成 Blueprint；统一配置加载。
8. 门户卡片管理（目前改 `portal.json` 要部署）；工具级开关/灰度。
9. 前端资源合并与缓存策略（当前每页独立文件，首屏请求偏多）。
10. AI 成本看板（按模型/用户聚合点数消耗），配合 `ai_models.json` 调价。

---

## 11. 与老板的协作约定（务必遵守）

- 语言：简体中文；老板消息通常很短，常配**红圈截图**；需求含糊时用**中文选择题**确认，不要开放式追问。
- UI 偏好：默认最少标注、其余收进开关；拖拽 + 磁吸/停顿优先于参数面板；“简洁、直接操纵”。
- 命令：**贴即用、零占位符**；服务器命令老板自己执行；“出包我来上传”= 我出包 + 给四段命令；“上传 GitHub”= 推代码 + 把 tar 放进仓库 `deploypkg/`。
- 授权边界：部署/推送/改线上配置先给可审阅产物，再要明确点头；不要擅自 force-push、改历史、改 DNS/证书。
- 密钥：老板粘贴任何密钥/令牌，立即提醒轮换；不要把密钥写进文件、命令历史或提交。
- 产物归档：截图、一次性验证脚本放 `C:\Users\shanxin\Desktop\artifacts\<日期>-<主题>\`，不要污染真源目录。
- 验证环境：内置浏览器是隐藏的（0×0），点击/截图/上传会被拒；用 `evaluate_script` 驱动。需要起测试服务时，把仓库复制到 `%TEMP%` 的 **ASCII 路径**，用环境变量给 `SECRET_KEY`、`PORT=50xx`，不要动真目录。
- 记忆：项目记忆在 `C:\Users\shanxin\.qoder-cn\projects\C--Users-shanxin-Documents-Qoder-2026-09-25-2c026691\memory\`（`aliyun-deployment.md`、`dashscope-models.md` 等）；改动部署事实后同步更新。

---

## 12. 交接自检清单（完成打勾）

- [ ] 本地 `git status` 干净，HEAD 与线上 `RELEASE_TAG` 的对应关系说得清。
- [ ] 能独立跑通 `release.ps1` 并解释四道闸门。
- [ ] 能用 Windows bsdtar（相对路径）打出 `..\deploypkg\m_<sha>.tar`。
- [ ] 能说清 `deploy_release.sh` 的硬闸门、备份路径、回滚命令。
- [ ] 知道线上目录必须用 `systemctl show -p WorkingDirectory` 取。
- [ ] 知道 GitHub 提交邮箱必须是 `3751192714@qq.com`，且历史不可擅改。
- [ ] 知道 `deploypkg/ export-ignore` 不能删。
- [ ] 私有配置清单背得出，且知道三层防线。
- [ ] 已验证 AI 模型当前可用（或已定位并记录坏在哪）。
- [ ] 已安排/完成 GIF 制作器真机验收。

---

## 13. 关键时间线

| 时间 | 事件 |
| --- | --- |
| 2026-11 之前 | 数轴动点模拟器、AI 解题、提示词优化器、文本/日期/24点/作品/主题等陆续上线 |
| 2026-11-25 | 记忆记录：`qwen3.8-flash` 免费额度到期（待实测确认影响面） |
| 2026-11-27 | `bdd413b` 部署上线（文件处理器 + 动图制作器），老板确认 |
| 2026-11-27 | 修 GitHub 提交邮箱；`7e88bf4` 收录 `m_bdd413b.tar`；`45cd6c2` 更新 README 上线状态 |
| 2026-12-05 | 本交接书成文 |

---

## 14. 一句话给下一位

项目能跑、包能出、部署可控；**最大的雷是 AI 模型额度/ID 可能已失效，最大的未知是 GIF 制作器在真机上的表现**。先把这两件事验掉，再谈重构和上量。改任何线上东西之前，先备份、先给老板看命令、拿到明确同意。
