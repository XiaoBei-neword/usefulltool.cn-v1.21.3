# -*- coding: utf-8 -*-
"""app.py — 数轴动点模拟器 Flask 入口（含全部路由）"""
import html
import hmac
import json
import math
import os
import re
import secrets
import string
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import stat as stat_mod
import zipfile
from functools import wraps
from pathlib import Path

from flask import Flask, Response, g, jsonify, redirect, render_template, request, send_from_directory, session, url_for
from jinja2 import TemplateNotFound
from werkzeug.security import check_password_hash, generate_password_hash

from filebox import bp as filebox_bp

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config" / "templates.json"
AI_PROMPT_PATH = BASE_DIR / "config" / "ai_system_prompt.md"
USERS_PATH = BASE_DIR / "config" / "users.json"
SECRET_PATH = BASE_DIR / "config" / "secret_key.txt"
AI_CONFIG_PATH = BASE_DIR / "config" / "ai_config.json"
AI_TUTOR_PROMPT_PATH = BASE_DIR / "config" / "ai_tutor_prompt.md"
PROMPT_OPT_EXTRACT_PATH = BASE_DIR / "config" / "ai_prompt_optimizer_extract.md"
PROMPT_OPT_REFINE_PATH = BASE_DIR / "config" / "ai_prompt_optimizer_refine.md"
PROMPT_OPT_REVISE_PATH = BASE_DIR / "config" / "ai_prompt_optimizer_revise.md"
AI_MODELS_PATH = BASE_DIR / "config" / "ai_models.json"     # 模型清单（入库公开配置）
PORTAL_PATH = BASE_DIR / "config" / "portal.json"
OPT_HIST_PATH = BASE_DIR / "config" / "optimizer_history.json"   # 提示词优化器对话记录（私有，gitignore）
ADMIN_TOKEN_PATH = BASE_DIR / "config" / "admin_token.txt"       # 只读查账令牌（私有，gitignore）
ADMIN_USERS_PATH = BASE_DIR / "config" / "admins.txt"            # 有查账权限的站内账号（私有，gitignore）

# 作品上传区：文件落在 uploads/（gitignore、在 static/ 与代码树之外），
# 原始文件名只存 manifest，磁盘上一律是 <随机id>.<白名单扩展名>。
WORKS_DIR = BASE_DIR / "uploads"
WORKS_BLOB_DIR = WORKS_DIR / "files"
WORKS_MANIFEST_PATH = WORKS_DIR / "manifest.json"

# 面板主页卡片兜底（config/portal.json 缺失或损坏时用，内容与入库默认一致）
PORTAL_DEFAULT_CARDS = [
    {"name": "数轴动点解题器", "nav": "数轴动点", "desc": "拍题或贴题，AI 搭出数轴动画，播放、单步、追问", "path": "/solver", "icon": "axis", "enabled": True, "tier": "hero", "group": "学习"},
    {"name": "动角模拟器", "nav": "动角模拟", "desc": "射线旋转、双三角板、角平分线定值与钟面角，临界点一键定格", "path": "/angles", "icon": "angle", "enabled": True, "tier": "mini", "group": "学习"},
    {"name": "几何模型模拟器", "nav": "几何模型", "desc": "手拉手、一线三等角、半角、将军饮马、折叠与瓜豆原理动态演示", "path": "/geometry", "icon": "geo", "enabled": True, "tier": "mini", "group": "学习"},
    {"name": "24点计算器", "nav": "24点计算", "desc": "四个数穷举所有凑成 24 的算式，分数精确计算", "path": "/point24", "icon": "calc", "enabled": True, "tier": "mini", "group": "学习"},
    {"name": "提示词优化器", "nav": "提示词优化", "desc": "把模糊的想法问清楚，产出结构化的 AI 编程提示词", "path": "/prompt-optimizer", "icon": "prompt", "enabled": True, "tier": "mini", "group": "AI"},
    {"name": "文本处理", "nav": "文本处理", "desc": "字数统计、去空行、去重、大小写、查找替换", "path": "/text-tools", "icon": "text", "enabled": True, "tier": "mini", "group": "效率"},
    {"name": "文件处理器", "nav": "文件处理", "desc": "压缩包自动解压，多文件自动打包，历史保留 30 天", "path": "/filebox", "icon": "folder", "enabled": True, "tier": "mini", "group": "效率"},
    {"name": "动图制作器", "nav": "动图制作", "desc": "导入视频裁一段做成 GIF，全程在浏览器本地完成", "path": "/gif-maker", "icon": "film", "enabled": True, "tier": "mini", "group": "效率"},
    {"name": "日期换算", "nav": "日期换算", "desc": "相差天数、工作日统计、日期加减推算", "path": "/date-tools", "icon": "date", "enabled": True, "tier": "mini", "group": "效率"},
    {"name": "作品交流区", "nav": "作品交流", "desc": "上传作品供站内下载，可发起 AI 联网侵权初诊", "path": "/works", "icon": "works", "enabled": True, "tier": "mini", "group": "社区"},
    {"name": "AI膳食管家", "nav": "膳食管家", "desc": "外部项目 · 老服务器 8080，自带登录门", "path": "http://47.116.140.253:8080/", "icon": "meal", "enabled": True, "tier": "mini", "group": "外部"},
    {"name": "即将上线", "desc": "未来工具占位", "path": "", "icon": "soon", "enabled": False, "tier": "mini"},
]


def load_portal_cards():
    """读 config/portal.json 卡片清单；缺失/损坏/空表时回退内置兜底，不许崩"""
    try:
        data = json.loads(PORTAL_PATH.read_text(encoding="utf-8"))
        cards = [c for c in data.get("cards", []) if isinstance(c, dict)]
        if cards:
            return cards
    except (OSError, ValueError, AttributeError):
        pass
    return [dict(c) for c in PORTAL_DEFAULT_CARDS]

# AI 解题（阿里云 DashScope OpenAI 兼容模式）默认配置，可被请求/环境变量覆盖
DEFAULT_AI_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_AI_MODEL = "qwen3-vl-plus"   # DashScope 账号实测可用（qwen3-vl-flash 报 model_not_found）
AI_SOLVE_TIMEOUT = int(os.environ.get("AI_SOLVE_TIMEOUT", "90"))   # solve 路由模型超时（秒）
AI_TUTOR_TIMEOUT = int(os.environ.get("AI_TUTOR_TIMEOUT", "60"))   # tutor 路由模型超时（秒）
AI_OPTIMIZE_TIMEOUT = int(os.environ.get("AI_OPTIMIZE_TIMEOUT", "60"))  # 提示词优化器两步路由超时（秒）
AI_RATE_LIMIT = int(os.environ.get("AI_RATE_LIMIT", "10"))         # 每用户滑动窗口内最大调用次数
AI_RATE_WINDOW = int(os.environ.get("AI_RATE_WINDOW", "60"))       # 滑动窗口长度（秒）
# 额度改成点数池后（老板 2026-10-24 定的口径），旧的"每用户每日次数"与"全站每日次数"两个闸门作废：
# 每人每日改为按点数限（config/pricing.json 里各 plan 的 daily_points），全站兜底改为每日扣点总闸。
# 3000 点/日 ≈ ¥42/日 ≈ ¥1270/月 的**最坏情况**（实际按当前使用密度约 3~8%），是我替老板拍的默认值，
# 看到第一张真实账单后应该回来调；改环境变量即可，不用改代码。
AI_GLOBAL_DAILY_POINTS = float(os.environ.get("AI_GLOBAL_DAILY_POINTS", "3000"))
AI_USAGE_LOG = BASE_DIR / "logs" / "ai_usage.log"

# 常量集中定义，避免魔法数字
MAX_TEXT_LEN = 2000          # text 参数最大长度
MAX_PROMPT_INPUT_LEN = 8000  # 提示词优化器单次输入原始提示词的最大字符数
OPT_HIST_KEEP = 50           # 每用户保留的优化器对话记录条数上限（超出丢最旧）
OPT_REVISE_INSTRUCTION_LEN = 2000   # 多轮续问：单轮用户要求的最大字符数
OPT_HIST_MAX_TURNS = 60             # 单条记录里最多存多少个对话轮次（超出丢中间、留首尾）
# 优化器对话记录保留天数：超期即删（老板 2026-10-21 直令）。0 或负数=不按时间删，只按条数截断。
OPT_HIST_KEEP_DAYS = int(os.environ.get("OPT_HIST_KEEP_DAYS", "10"))

# 作品上传区限额（老板 2026-10-21 拍板：保守档；服务器与数轴动点_web 同机，磁盘有限）
WORKS_MAX_FILE_BYTES = 5 * 1024 * 1024      # 单文件 5MB
WORKS_QUOTA_BYTES = 50 * 1024 * 1024        # 每人累计 50MB
# 作品交流区收什么格式（老板 2026-10-22 直令：加程序/源码文件）。
# 威胁模型只有一条成立：本机**从不执行、也从不解压**任何东西，下载一律强制 attachment。
# 所以真正要挡的是两类，而不是"所有代码文件"：
#   1) 浏览器会当成文档渲染的 → html/htm/xhtml/svg：存下来双击打开就在本地源里执行，是存储型 XSS 正脸；
#   2) 纯恶意载荷载体、对本站毫无交流价值的 → exe/dll/msi/com/bat 之类 Windows PE。
# .py/.jar/.sh/.php 这些在服务器上同样是惰性字节，用户从任何地方下载脚本都有同等风险，
# 挡它们只会削弱功能，换不来实质安全，故全部放行。
# "tar.gz" 要单独列：_works_ext 把 .tar.gz 当一个整体扩展返回，只列 tar/gz 会漏掉它。
WORKS_EXT_ALLOW = {
    # 压缩包
    "zip", "tar", "gz", "tar.gz", "tgz", "bz2", "xz", "7z", "rar",
    # 文档
    "pdf", "md", "txt", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "epub", "mobi", "csv", "tsv", "odt", "ods",
    # 图片
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tif", "tiff",
    # 源码
    "py", "pyw", "ipynb", "js", "mjs", "cjs", "ts", "tsx", "jsx", "java", "kt", "kts",
    "go", "rs", "c", "h", "cpp", "hpp", "cc", "cs", "rb", "php", "swift", "m",
    "scala", "lua", "pl", "r", "jl", "dart", "vue", "svelte", "sql", "groovy",
    # 配置与标记
    "json", "jsonl", "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
    "xml", "css", "scss", "less", "properties", "editorconfig",
    "sh", "bash", "zsh", "fish", "ps1", "psm1", "awk", "sed", "service", "dockerfile",
    # 程序包／二进制（只作为文件收发，本站绝不运行；jar/war/apk/whl 本质是 zip，见下）
    "jar", "war", "ear", "apk", "aab", "whl", "gem", "nupkg", "deb", "rpm",
}
# 明确挡掉的（不靠"不在白名单里"这种隐式表达，好让拒绝原因可读、也不会哪天扩充白名单时误放）
WORKS_EXT_BLOCK = {"html", "htm", "xhtml", "shtml", "svg", "svgz",
                   "exe", "dll", "msi", "com", "scr", "vbs", "vbe", "hta",
                   "bat", "cmd", "reg", "lnk", "pif", "cpl", "gadget", "application"}
# ZIP 家族：这些扩展名本质就是 zip 容器，必须跑和 .zip 一样的结构体检。
# 之前只查 ext == "zip" 是真实漏口——docx/xlsx/pptx/epub 早就在白名单里却从未被查。
WORKS_ZIP_LIKE = {"zip", "jar", "war", "ear", "apk", "aab", "whl", "nupkg",
                  "epub", "docx", "xlsx", "pptx", "odt", "ods", "gem"}
WORKS_ZIP_MAX_ENTRIES = 2000                 # zip 结构体检：条目数上限
WORKS_ZIP_MAX_UNCOMPRESSED = 200 * 1024 * 1024   # zip 结构体检：声明的解压后总体积上限
WORKS_ZIP_MAX_RATIO = 200                    # zip 结构体检：压缩比上限（5MB 全零能压到 KB 级）
# 侵权诊断走"最便宜 + 能联网"的文本模型，与解题用的多模态模型分开配：
# 官方文档只保证 2025-07 之后的千问 Max/Plus/Flash 支持 enable_search，
# 而本项目默认的 qwen3-vl-plus 是视觉模型，是否支持没有保证 → 必须可单独覆盖。
DEFAULT_AI_SEARCH_MODEL = "qwen-flash"
AI_DIAGNOSE_TIMEOUT = 60                     # 联网搜索比普通问答慢
MAX_DIAGNOSE_TEXT_LEN = 6000                 # 送诊文本上限（标题+简介+用户粘贴的节选）
DEFAULT_TOTAL_T = 30.0       # 存在无限时长模板时的默认总时长（秒）
VALID_ACTIONS = {"continue", "stop", "reverse", "jump"}
VALID_SLOTS = set(string.ascii_uppercase)   # A–Z，AI 可按需添加任意多动点
SLOT_ORDER = string.ascii_uppercase         # 槽位分配顺序真源
MAX_SLOTS = 26                              # 条目数上限；t_meet 占本槽与下一字母槽
EPS = 1e-9

app = Flask(__name__)
app.register_blueprint(filebox_bp)


# ---------------------------------------------------------------------------
# 账号系统（无数据库：用户存 config/users.json，密码为加盐哈希）
# ---------------------------------------------------------------------------

def _load_secret():
    """会话密钥：优先环境变量，否则读取/生成持久化文件"""
    env = os.environ.get("SECRET_KEY")
    if env:
        return env
    if SECRET_PATH.exists():
        return SECRET_PATH.read_text(encoding="utf-8").strip()
    key = secrets.token_hex(32)
    SECRET_PATH.write_text(key, encoding="utf-8")
    os.chmod(SECRET_PATH, 0o600)
    return key


app.secret_key = _load_secret()
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    # SESSION_COOKIE_SECURE 不开在这：它要跟着「这次真的跑没跑 TLS」走，
    # 由 __main__ 按 _ssl_context() 的实际结果决定。写死 True 的话，纯 HTTP 部署
    # 浏览器不回传 cookie，谁都登不上；写死 False 则 HTTPS 下票据还能被 http 拽出去。
)


def _build_tag():
    """静态资源缓存指纹：优先 git 短 sha；无 git 的部署目录退化为 static 最新 mtime"""
    try:
        r = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=BASE_DIR, capture_output=True, text=True, timeout=5,
        )
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    latest = 0
    for p in (BASE_DIR / "static").rglob("*"):
        if p.is_file():
            latest = max(latest, int(p.stat().st_mtime))
    return str(latest or int(time.time()))


BUILD_TAG = _build_tag()

# Jinja 不自带正则 test（match/startingwith 都是 Ansible 的扩展），主页用它区分外链与站内页
app.jinja_env.tests["external"] = lambda v: str(v or "").startswith("http")


@app.context_processor
def _inject_globals():
    """build_tag + 侧栏导航：内页模板只继承 base.html，不需要每个路由各自传一遍卡片清单。
    只放已开启且有路径的卡片（未开放的占位项不该出现在导航里）。"""
    try:
        nav_cards = [c for c in load_portal_cards()
                     if c.get("enabled") and (c.get("path") or "").strip()]
    except Exception:      # 配置坏掉不能连累登录页/内页渲染
        nav_cards = []
    return {"build_tag": BUILD_TAG, "nav_cards": nav_cards, "nav_groups": _group_cards(nav_cards)}


def _group_cards(cards):
    """按卡片的 group 字段分组，组顺序 = 在 portal.json 里第一次出现的顺序（不按字母排）。
    外链卡没写 group 时归「外部」，其余归「工具」。侧栏与主页共用这一份分组。"""
    groups, index = [], {}
    for c in cards:
        ext = str(c.get("path") or "").startswith("http")
        name = (c.get("group") or ("外部" if ext else "工具")).strip()
        if name not in index:
            index[name] = {"name": name, "items": []}
            groups.append(index[name])
        index[name]["items"].append(c)
    return groups


# 题目图片以 base64 放在 JSON body 里，单请求上限 12MB（前端已有客户端压缩兜底）。
# 文件处理器要收 200MB 的大包，而 Flask 2.x 的 MAX_CONTENT_LENGTH 只能按应用设、不能按路由设，
# 所以全局放宽到 220MB，再用 before_request 把其余接口按回 12MB——顺序是"先放行再收紧"，
# 而不是把整站都放开。
FILEBOX_BODY_BYTES = 220 * 1024 * 1024
LEGACY_BODY_BYTES = 12 * 1024 * 1024
app.config["MAX_CONTENT_LENGTH"] = FILEBOX_BODY_BYTES


@app.before_request
def _body_size_guard():
    if (request.endpoint or "").startswith("filebox."):
        return None
    if (request.content_length or 0) > LEGACY_BODY_BYTES:
        return jsonify({"ok": False, "error": "请求体过大（超过 12MB），请压缩图片后重试"}), 413
    return None


@app.errorhandler(413)
def _payload_too_large(_e):
    if request.path.startswith("/api/filebox/"):
        return jsonify({"ok": False, "error": "单次上传不能超过 200MB"}), 413
    return jsonify({"ok": False, "error": "请求体过大（超过 12MB），请压缩图片后重试"}), 413


# ---------------------------------------------------------------------------
# AI 调用频控与点数账本（纯标准库：滑动窗口 + 按模型扣点的点数池）
# ---------------------------------------------------------------------------

_ai_calls = {}                 # username -> [时间戳]（窗口内，防连点）
_ai_daily_points = {"date": "", "points": 0.0}   # 全站今日已扣点数（软闸，进程内）
_ai_rate_lock = threading.Lock()

PRICING_PATH = BASE_DIR / "config" / "pricing.json"

# pricing.json 缺失/损坏时的兜底：只留免费档。配置笔误不该让 AI 路由起不来，
# 也不该让付费用户突然"没有档"——没档就按 free 结算，余额本身还在 users.json 里。
PLAN_FALLBACK = {
    "free": {"id": "free", "label": "免费", "monthly_points": 0.0, "daily_points": 60.0,
             "rollover_cap": 0.0, "price_yuan": 0.0, "blurb": "注册即送 120 点，用完即止"},
}
PAYMENT_FALLBACK = {"qr": "", "title": "升级方案", "note": "", "contact": ""}


def _fnum(val, default=0.0):
    """配置里的数字字段：写坏了就用默认值，不让一个坏字段拖垮整条记录。"""
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _pricing():
    """读套餐定义 → (plans 按配置顺序, payment, 原始 data)。坏条目跳过，不牵连同档。"""
    try:
        data = json.loads(PRICING_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        app.logger.warning("pricing.json 读取失败，退回兜底免费档", exc_info=True)
        return dict(PLAN_FALLBACK), dict(PAYMENT_FALLBACK), {}
    plans = {}
    for key, ent in (data.get("plans") or {}).items():
        if not isinstance(ent, dict):
            continue
        try:
            monthly = max(0.0, float(ent.get("monthly_points")))
        except (TypeError, ValueError):
            app.logger.warning("套餐 %s 的 monthly_points 不可用，跳过该档", key)
            continue
        # 每个字段单独兜底：之前是三个字段共用一个 try，一个 "rollover_cap": "junk"
        # 就能把 price 一起归零，套餐还在但看起来像没定价（测试抓到的）。
        plans[str(key)] = {
            "id": str(key), "label": str(ent.get("label") or key),
            "monthly_points": monthly,
            "daily_points": max(0.0, _fnum(ent.get("daily_points"))),
            "rollover_cap": max(monthly, _fnum(ent.get("rollover_cap"), monthly * 2)),
            "price_yuan": max(0.0, _fnum(ent.get("price_yuan"))),
            "blurb": str(ent.get("blurb") or ""),
        }
    if "free" not in plans:
        plans["free"] = dict(PLAN_FALLBACK["free"])
    pay = dict(PAYMENT_FALLBACK)
    for k, v in (data.get("payment") or {}).items():
        if isinstance(v, str):
            pay[str(k)] = v
    try:
        data["global_daily_points"] = float(data.get("global_daily_points", AI_GLOBAL_DAILY_POINTS))
    except (TypeError, ValueError):
        data["global_daily_points"] = float(AI_GLOBAL_DAILY_POINTS)
    return plans, pay, data


def _model_points(model_id):
    """这个模型一次扣几点。清单里没写或写坏 → 按 1 点（标准档一次）计，宁多勿少。"""
    index, _ = _model_index()
    try:
        pts = float((index.get(model_id) or {}).get("points", 1.0))
    except (TypeError, ValueError):
        pts = 1.0
    return max(0.0, pts)


def _plan_of(username, plans):
    """该用户的套餐与其原始账本记录。没设过、设了个不存在的档，一律按 free。"""
    try:
        users = _load_users()
    except UserStoreError:
        return "free", {}
    for u in users:
        if isinstance(u, dict) and u.get("username") == username:
            q = u.get("quota") if isinstance(u.get("quota"), dict) else {}
            plan = q.get("plan")
            return (plan if plan in plans else "free"), q
    return "free", {}


def _settle(q, ent, month, today):
    """把账本结算到"现在"：余额持久不重置，跨日只清今日已扣。纯函数不写盘。

    已取消按月自动发点：period 字段保留用于兼容旧账本，但跨月不再加 monthly_points。
    刻意只算不写：GET /api/account 这类纯读不该落盘。"""
    try:
        points = float(q.get("points", 0) or 0)
    except (TypeError, ValueError):
        points = 0.0
    # 旧逻辑：if q.get("period") != month: points = min(points + ent["monthly_points"], ent["rollover_cap"])
    # 新逻辑：点数一次性发放，不按月续发、不重置、不滚存封顶。
    try:
        day_spent = float(q.get("day_spent", 0) or 0) if q.get("day") == today else 0.0
    except (TypeError, ValueError):
        day_spent = 0.0
    return round(points, 2), round(day_spent, 2)


def _points_state(username):
    """结算后的账本快照，闸门、面板与付费页都读它——三处口径必须同源。
    所以"下次发点日期""档名"这类展示字段也在这里给全，别让调用方各算一遍。"""
    plans, _, pdata = _pricing()
    plan, q = _plan_of(username, plans)
    ent = plans.get(plan) or plans["free"]
    month, today = time.strftime("%Y-%m"), time.strftime("%Y-%m-%d")
    points, day_spent = _settle(q, ent, month, today)
    # 已取消按月发点，不再显示"下次发点日期"。
    grant_at = ""
    return {"plan": plan, "label": ent["label"], "plan_label": ent["label"],
            "points": points, "day_spent": day_spent,
            "daily_points": ent["daily_points"], "monthly_points": ent["monthly_points"],
            "rollover_cap": ent["rollover_cap"], "price_yuan": ent["price_yuan"],
            "blurb": ent["blurb"], "period": month, "day": today, "grant_at": grant_at,
            "point_value_yuan": _fnum(pdata.get("point_value_yuan"), 0.0142)}


def _ai_rate_check(username, model_id):
    """滑动窗口频控 + 点余额 + 每人每日扣点上限 + 全站每日点数控。

    放行返回 None，拦截返回 (响应, 429)。这里**只查不扣**：扣点在拿到回包之后
    （`_points_charge`），否则模型没答完也算钱。"""
    pts = _model_points(model_id)
    plans, _, pdata = _pricing()
    st = _points_state(username)
    today = time.strftime("%Y-%m-%d")
    cap = float(pdata.get("global_daily_points", AI_GLOBAL_DAILY_POINTS))
    with _ai_rate_lock:
        now = time.time()
        ts = [t for t in _ai_calls.get(username, []) if now - t < AI_RATE_WINDOW]
        _ai_calls[username] = ts
        if len(ts) >= AI_RATE_LIMIT:
            wait = int(AI_RATE_WINDOW - (now - ts[0])) + 1
            return jsonify({"ok": False, "error": f"调用过于频繁，请 {wait} 秒后再试"}), 429
        if st["points"] < pts:
            return jsonify({"ok": False,
                            "error": f"点数不足：本次需要 {pts} 点，余额只剩 {st['points']} 点。"
                                     f"去账户中心看升级/充值方案。"}), 429
        if st["daily_points"] and st["day_spent"] + pts > st["daily_points"]:
            return jsonify({"ok": False,
                            "error": f"今日已扣满 {st['daily_points']:.0f} 点（{st['label']} 档每日上限），"
                                     f"明天恢复；改用更省的模型可以撑得更久"}), 429
        if _ai_daily_points["date"] != today:
            _ai_daily_points["date"] = today
            _ai_daily_points["points"] = 0.0
        if _ai_daily_points["points"] + pts > cap:
            return jsonify({"ok": False, "error": "今日全站点数已用完，请明天再试"}), 429
        ts.append(now)
    return None


def _points_charge(username, model_id):
    """调用**成功拿到回包之后**扣点。写盘失败只记日志、不影响本次响应：
    模型已经答完了还回头给用户 500，比少扣一次糟糕得多。"""
    pts = _model_points(model_id)
    plans, _, _ = _pricing()
    month, today = time.strftime("%Y-%m"), time.strftime("%Y-%m-%d")
    try:
        with _users_lock:
            users = _load_users()
            hit = next((u for u in users if isinstance(u, dict) and u.get("username") == username), None)
            if hit is None:
                return
            plan = (hit.get("quota") or {}).get("plan") if isinstance(hit.get("quota"), dict) else None
            plan = plan if plan in plans else "free"
            ent = plans[plan]
            q = hit.get("quota") if isinstance(hit.get("quota"), dict) else {}
            points, day_spent = _settle(q, ent, month, today)
            hit["quota"] = {"plan": plan, "points": round(max(0.0, points - pts), 2),
                            "period": month, "day": today, "day_spent": round(day_spent + pts, 2)}
            _save_users(users)
    except (UserStoreError, OSError, ValueError, TypeError):
        app.logger.warning("点数扣减写入失败（用户=%s，本次应扣 %s 点）", username, pts, exc_info=True)
    with _ai_rate_lock:
        if _ai_daily_points["date"] != today:
            _ai_daily_points["date"] = today
            _ai_daily_points["points"] = 0.0
        _ai_daily_points["points"] = round(_ai_daily_points["points"] + pts, 2)


def _ai_usage_snapshot(username):
    """面板用的额度快照：与拦截器读同一份结算口径（_points_state），不会两处漂移。"""
    plans, _, pdata = _pricing()
    st = _points_state(username)
    today = time.strftime("%Y-%m-%d")
    with _ai_rate_lock:
        global_used = _ai_daily_points["points"] if _ai_daily_points.get("date") == today else 0.0
    st["global_used"] = round(global_used, 2)
    st["global_cap"] = float(pdata.get("global_daily_points", AI_GLOBAL_DAILY_POINTS))
    return st


# ── 只读查账接口（Windows「查服」桌面端用）────────────────────────────────────
# 令牌文件不存在 = 能力未开启 = 对外 404。「代码上线」与「能力上线」解耦：
# 部署只让代码到位，老板在服务器建出令牌文件接口才真的可达，也能随时删掉关停。
ADMIN_FAIL_WINDOW = 600      # 节流窗口（秒）
ADMIN_FAIL_LIMIT = 10        # 窗口内允许的错误次数
ADMIN_FAIL_MAX_KEYS = 512    # 节流表键上限，超了先清窗口外项（唯一的新增内存面）
_admin_fails = {}
_admin_fail_lock = threading.Lock()


def _admin_token():
    """每次请求重读文件，换令牌零重启（与 _pricing/_model_catalog 同策略）。
    刻意不自动生成、刻意不读环境变量：没有文件就没有这个能力。"""
    try:
        return ADMIN_TOKEN_PATH.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _admin_usernames():
    """admins.txt 里的站内账号（一行一个，# 开头是注释）。每次请求重读，
    加人/踢人零重启。文件不在或读不出就是空集——不生成、不猜。"""
    try:
        text = ADMIN_USERS_PATH.read_text(encoding="utf-8")
    except OSError:
        return set()
    names = set()
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            names.add(line)
    return names


def _admin_throttle_check(ip):
    """返回 (是否封锁, 还要等几秒)。判定在鉴权之前：封锁期内连正确令牌也拒。"""
    now = time.time()
    with _admin_fail_lock:
        ts = [t for t in _admin_fails.get(ip, []) if now - t < ADMIN_FAIL_WINDOW]
        if ts:
            _admin_fails[ip] = ts
        else:
            _admin_fails.pop(ip, None)
        if len(ts) >= ADMIN_FAIL_LIMIT:
            return True, int(ADMIN_FAIL_WINDOW - (now - ts[0])) + 1
    return False, 0


def _admin_throttle_fail(ip):
    now = time.time()
    with _admin_fail_lock:
        if len(_admin_fails) >= ADMIN_FAIL_MAX_KEYS:
            for k in [k for k, v in _admin_fails.items() if not v or now - v[-1] >= ADMIN_FAIL_WINDOW]:
                _admin_fails.pop(k, None)
        _admin_fails.setdefault(ip, []).append(now)


def _admin_accounts():
    """全站账号与点数账本快照（只读）。字段白名单：永不出现 hash 与原始 quota。

    刻意不循环调 _points_state()：那会把 users.json 读 N 遍，且 _plan_of 会把
    UserStoreError 吞成 free——"文件读坏了"会显示成"没人用付费档"。这里读一次，
    循环内复用纯函数 _settle，与账号面板同一套结算口径。"""
    plans, _, pdata = _pricing()
    users = _load_users()
    month, today = time.strftime("%Y-%m"), time.strftime("%Y-%m-%d")
    # 已取消按月发点，查账列表不再显示下次发点日期。
    grant_at = ""
    rows = []
    for u in users:
        if not isinstance(u, dict):
            continue
        name = str(u.get("username") or "")
        if not name:
            continue
        q = u.get("quota") if isinstance(u.get("quota"), dict) else {}
        plan = q.get("plan")
        plan = plan if plan in plans else "free"
        ent = plans[plan]
        points, day_spent = _settle(q, ent, month, today)
        ai = u.get("ai") if isinstance(u.get("ai"), dict) else {}
        rows.append({
            "username": name, "plan": plan, "plan_label": ent["label"],
            "points": points, "day_spent": day_spent,
            "daily_points": ent["daily_points"], "monthly_points": ent["monthly_points"],
            "rollover_cap": ent["rollover_cap"], "price_yuan": ent["price_yuan"],
            "grant_at": grant_at,
            # 原始账本字段：唯一能一眼看出"哪个账号还停在上月没结算"的现场线索
            "period": q.get("period"), "day": q.get("day"),
            "ai_vision": ai.get("vision") or None, "ai_text": ai.get("text") or None,
        })
    rows.sort(key=lambda r: r["username"])
    with _ai_rate_lock:
        global_used = _ai_daily_points["points"] if _ai_daily_points.get("date") == today else 0.0
    return {
        "ok": True,
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "server_date": {"period": month, "day": today},
        "global": {"used": round(global_used, 2),
                   "cap": float(pdata.get("global_daily_points", AI_GLOBAL_DAILY_POINTS))},
        "summary": {
            "accounts": len(rows),
            "paid": sum(1 for r in rows if r["plan"] != "free"),
            "zero_balance": sum(1 for r in rows if r["points"] <= 0),
            "daily_maxed": sum(1 for r in rows
                               if r["daily_points"] and r["day_spent"] >= r["daily_points"]),
            "points_total": round(sum(r["points"] for r in rows), 2),
        },
        "accounts": rows,
    }


@app.route("/api/admin/accounts", methods=["GET"])
def api_admin_accounts():
    """只读查账。两条通行证，都从文件来、都能随时删掉关停：

    ① 自定义头 X-Admin-Token（脚本用）——不接受 query 参数（会进 access log 和浏览器
       历史）、不接受 Authorization；
    ② 站内登录会话 + config/admins.txt 白名单（桌面端用）——省掉贴令牌那一步。

    两边都没有 = 能力未开启 = 404。只认文件不认环境变量：没有文件就没有这个能力。"""
    expected = _admin_token()
    admins = _admin_usernames()
    if not ADMIN_TOKEN_PATH.exists() and not admins:
        # 令牌文件在但是空的，与"压根没建"分开报：前者多半是建文件时截断了。
        return jsonify({"ok": False, "error": "未找到页面"}), 404
    if not expected and not admins:
        app.logger.error("admin_token.txt 为空且无 admins.txt，查账接口拒绝服务")
        return jsonify({"ok": False, "error": "服务器上的令牌文件是空的，请重新生成"}), 401
    # 将来上了 nginx 反代，remote_addr 会变成 127.0.0.1，节流会退化成全局封锁
    ip = request.remote_addr or "-"
    blocked, retry_after = _admin_throttle_check(ip)
    if blocked:
        resp = jsonify({"ok": False, "error": "尝试过于频繁，请 %d 秒后再试" % retry_after})
        resp.headers["Retry-After"] = str(retry_after)
        return resp, 429

    supplied = request.headers.get("X-Admin-Token", "")
    viewer = session.get("user") or ""
    mode = ""
    if supplied:
        # 必须传 bytes：Werkzeug 按 latin-1 解头，非 ASCII 头传 str 给 compare_digest 会抛
        # TypeError（500）。编码后比对，错令牌统一走 401。
        if not expected:
            _admin_throttle_fail(ip)
            app.logger.warning("管理员接口令牌模式未开启 ip=%s", ip)
            return jsonify({"ok": False, "error": "令牌模式已关闭，请改用站内账号登录"}), 401
        if not hmac.compare_digest(supplied.encode("utf-8", "replace"), expected.encode("utf-8")):
            _admin_throttle_fail(ip)
            app.logger.warning("管理员接口鉴权失败 ip=%s", ip)
            return jsonify({"ok": False, "error": "令牌不正确"}), 401
        mode = "token"
    elif viewer:
        # 只认白名单，不认"登录了就行"：普通用户也能注册，放进来等于把全站账本公开。
        if viewer not in admins:
            _admin_throttle_fail(ip)
            app.logger.warning("管理员接口越权 user=%s ip=%s", viewer, ip)
            return jsonify({"ok": False, "error": "这个账号没有查账权限"}), 403
        mode = "session"
    else:
        _admin_throttle_fail(ip)
        app.logger.warning("管理员接口未登录 ip=%s", ip)
        return jsonify({"ok": False, "error": "未登录"}), 401

    try:
        data = _admin_accounts()
    except UserStoreError:
        app.logger.error("管理员接口读账本失败 ip=%s", ip)
        return jsonify({"ok": False, "error": "服务器账本暂不可读，请稍后再试"}), 503
    app.logger.info("管理员接口查账 ip=%s 身份=%s 账号数=%d",
                    ip, viewer if mode == "session" else "-", len(data["accounts"]))
    resp = jsonify(data)
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.before_request
def _ai_usage_begin():
    if request.path.startswith("/api/ai/"):
        g.ai_t0 = time.time()


@app.after_request
def _ai_usage_audit(resp):
    """每次 /api/ai/* 结束追加一行用量日志；日志永不写进接口响应"""
    t0 = g.get("ai_t0") if hasattr(g, "ai_t0") else None
    if t0 is None:
        return resp
    try:
        AI_USAGE_LOG.parent.mkdir(exist_ok=True)
        with AI_USAGE_LOG.open("a", encoding="utf-8") as f:
            f.write("\t".join([
                time.strftime("%Y-%m-%d %H:%M:%S"),
                session.get("user", "-"),
                request.path,
                getattr(g, "ai_model", "-"),
                f"{time.time() - t0:.2f}s",
                str(resp.status_code),
            ]) + "\n")
    except OSError:
        app.logger.warning("AI 用量日志写入失败", exc_info=True)
    return resp


class UserStoreError(Exception):
    """账号存储（config/users.json）读取/解析失败——与"文件不存在"严格区分"""


_users_lock = threading.Lock()


def _load_users():
    """读取账号列表。文件不存在返回 []；解析/读取失败记日志并抛 UserStoreError，
    绝不把"读坏了"静默当成"一个账号都没有"。"""
    if not USERS_PATH.exists():
        return []
    try:
        return json.loads(USERS_PATH.read_text(encoding="utf-8")).get("users", [])
    except (ValueError, OSError) as e:
        app.logger.error("users.json 读取/解析失败：%s", e)
        raise UserStoreError(str(e))


def _save_users(users):
    """原子写入 users.json：同目录临时文件 + fsync + os.replace（权限 0600）。

    调用方须持有 _users_lock。当前为 systemd 单进程部署，进程内锁足够；
    若将来改为多 worker 部署，必须换成带超时的文件锁。"""
    fd, tmp = tempfile.mkstemp(dir=USERS_PATH.parent, prefix=".users-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"users": users}, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, USERS_PATH)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# ---------------------------------------------------------------------------
# 提示词优化器对话记录（仅优化器；文件式存储，与账号 store 同源的原子写+锁）
# 记录 = 一次优化会话：原始提示词 + 澄清问答 + 优化结果。按用户名分桶，互不可见。
# ---------------------------------------------------------------------------
_opt_lock = threading.Lock()


def _load_opt_history():
    """读对话记录 {username: [record,...]}。文件不存在返回 {}；解析失败抛 ValueError（调用方 503，
    绝不把"读坏了"当成"没有记录"进而覆盖丢失）。"""
    if not OPT_HIST_PATH.exists():
        return {}
    data = json.loads(OPT_HIST_PATH.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("optimizer_history.json 顶层结构非法")
    return data


def _opt_is_expired(rec, now=None):
    """记录是否已超过 OPT_HIST_KEEP_DAYS 天。created_at 由 _opt_record 自己写入，
    格式固定；解析不了说明数据被外部改坏，宁可留着（仍受条数上限约束）也不按"过期"删掉用户数据。"""
    if OPT_HIST_KEEP_DAYS <= 0:
        return False
    ts = rec.get("created_at") if isinstance(rec, dict) else None
    try:
        born = time.strptime(ts, "%Y-%m-%d %H:%M:%S")
    except (TypeError, ValueError):
        return False
    age = (time.time() - time.mktime(born)) / 86400.0
    return age > OPT_HIST_KEEP_DAYS


def _opt_prune(hist):
    """就地按「先过期、再超量」裁剪每用户记录，返回被删条数。调用方须持 _opt_lock。
    非 dict 的脏条目一并丢掉（读路径本来也渲染不了它们）。"""
    removed = 0
    for user, bucket in list(hist.items()):
        if not isinstance(bucket, list):
            continue
        keep = [r for r in bucket if isinstance(r, dict) and not _opt_is_expired(r)]
        keep = keep[:OPT_HIST_KEEP]
        removed += len(bucket) - len(keep)
        hist[user] = keep
    return removed


def _save_opt_history(hist):
    """原子写 optimizer_history.json：临时文件 + fsync + os.replace（0600）。调用方须持 _opt_lock。"""
    fd, tmp = tempfile.mkstemp(dir=OPT_HIST_PATH.parent, prefix=".ophist-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(hist, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, OPT_HIST_PATH)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _opt_summarize(rec):
    first_line = next((ln.strip() for ln in rec.get("original", "").splitlines() if ln.strip()), "")
    turns = rec.get("turns")
    return {
        "id": rec["id"], "created_at": rec["created_at"], "model": rec.get("model", ""),
        "title": first_line[:60], "original_len": len(rec.get("original", "")),
        "result_len": len(rec.get("optimized_markdown", "")),
        "clar_count": len(rec.get("clarifications", [])),
        # 对话式改版后一条记录=一段对话；列表要能报出轮次数与最后一次改动时间
        "turn_count": len(turns) if isinstance(turns, list) else 0,
        "updated_at": rec.get("updated_at") or rec["created_at"],
    }


def _opt_turn(role, text, notes=None, model=None):
    """一条对话轮次。文本按 MAX_PROMPT_INPUT_LEN 截——气泡渲染的是用户自己的内容，不该被悄悄丢。"""
    t = {"role": role, "text": (text or "")[:MAX_PROMPT_INPUT_LEN],
         "at": time.strftime("%Y-%m-%d %H:%M:%S")}
    if notes:
        t["notes"] = [str(n)[:500] for n in notes[:8]]
    if model:
        t["model"] = model
    return t


def _opt_trim_turns(turns):
    """轮次封顶：留第一条用户输入 + 最近的若干轮。中间被丢的是过程稿，不是用户的原始诉求。"""
    if len(turns) <= OPT_HIST_MAX_TURNS:
        return turns
    head = turns[:1]
    tail = turns[-(OPT_HIST_MAX_TURNS - 1):]
    return head + tail


def _opt_record(user, original, clarifications, parsed, model):
    """落一条记录（新者在前），每用户截断到 OPT_HIST_KEEP。best-effort：任何异常只记日志，绝不影响本次优化返回。"""
    md = parsed.get("optimized_markdown", "") if isinstance(parsed, dict) else ""
    notes = parsed.get("notes", []) if isinstance(parsed, dict) else []
    rec = {
        "id": secrets.token_hex(8),
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "original": original[:MAX_PROMPT_INPUT_LEN],
        "clarifications": clarifications,
        "optimized_markdown": md,
        "notes": notes,
        "model": model,
        # 对话式改版：记录本身就是一段完整对话，重放时不必再拼别的字段
        "turns": _opt_trim_turns([_opt_turn("user", original),
                                  _opt_turn("ai", md, notes, model)]),
    }
    try:
        with _opt_lock:
            hist = _load_opt_history()
            hist.setdefault(user, []).insert(0, rec)
            _opt_prune(hist)
            _save_opt_history(hist)
    except Exception:
        app.logger.warning("优化器对话记录写入失败", exc_info=True)
        return None
    return rec["id"]


def _opt_apply_revision(user, rid, instruction, parsed, model):
    """把一轮续问并回原记录（追加 turns + 覆盖当前版本）。
    rid 缺失/不属于本人/记录已过期被清 → 退化成新建一条记录，绝不静默丢掉这一轮。"""
    md = parsed.get("optimized_markdown", "") if isinstance(parsed, dict) else ""
    notes = parsed.get("notes", []) if isinstance(parsed, dict) else []
    now = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        with _opt_lock:
            hist = _load_opt_history()
            bucket = hist.setdefault(user, [])
            rec = next((r for r in bucket if isinstance(r, dict) and r.get("id") == rid), None)
            if isinstance(rec, dict):
                turns = rec.get("turns")
                if not isinstance(turns, list):      # 改版前落的老记录没有 turns，按字段补一条骨架
                    turns = [_opt_turn("user", rec.get("original", "")),
                             _opt_turn("ai", rec.get("optimized_markdown", ""),
                                       rec.get("notes"), rec.get("model"))]
                rec["turns"] = _opt_trim_turns(turns + [_opt_turn("user", instruction),
                                                        _opt_turn("ai", md, notes, model)])
                rec["optimized_markdown"] = md
                rec["notes"] = notes
                rec["model"] = model
                rec["updated_at"] = now
                saved_id = rid
            else:
                rec = {
                    "id": secrets.token_hex(8), "created_at": now,
                    "original": instruction[:MAX_PROMPT_INPUT_LEN],
                    "clarifications": [], "optimized_markdown": md, "notes": notes, "model": model,
                    "turns": [_opt_turn("user", instruction), _opt_turn("ai", md, notes, model)],
                }
                bucket.insert(0, rec)
                _opt_prune(hist)
                saved_id = rec["id"]
            _save_opt_history(hist)
    except Exception:
        app.logger.warning("优化器续问写回失败", exc_info=True)
        return None
    return saved_id


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("user"):
            if request.path.startswith("/api/"):
                return jsonify({"ok": False, "error": "未登录，请先登录"}), 401
            return redirect(url_for("index"))
        return fn(*args, **kwargs)
    return wrapper


@app.route("/login", methods=["POST"])
def login():
    username = (request.form.get("username") or "").strip()
    password = request.form.get("password") or ""
    try:
        users = _load_users()
    except UserStoreError:
        return redirect(url_for("index", error="store"))
    for u in users:
        if u["username"] == username and check_password_hash(u["hash"], password):
            session["user"] = username
            return redirect(url_for("portal"))
    return redirect(url_for("index", error="login"))


@app.route("/register", methods=["POST"])
def register():
    username = (request.form.get("username") or "").strip()
    password = request.form.get("password") or ""
    confirm = request.form.get("confirm") or ""
    if not (2 <= len(username) <= 20) or any(c.isspace() for c in username):
        return redirect(url_for("index", error="badname", tab="register"))
    if len(password) < 6:
        return redirect(url_for("index", error="badpw", tab="register"))
    if password != confirm:
        return redirect(url_for("index", error="mismatch", tab="register"))
    try:
        with _users_lock:   # 读-改-写全程互斥（单进程部署足够；多 worker 需换文件锁）
            users = _load_users()
            if any(u["username"] == username for u in users):
                return redirect(url_for("index", error="exists", tab="register"))
            users.append({"username": username, "hash": generate_password_hash(password),
                          "quota": {"plan": "free", "points": 120.0}})
            _save_users(users)
    except UserStoreError:
        return "账号存储暂时不可用，已记录，请联系管理员", 500
    except OSError as e:
        app.logger.error("users.json 写入失败：%s", e)
        return "账号存储暂时不可用，已记录，请联系管理员", 500
    session["user"] = username
    return redirect(url_for("portal"))


@app.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return redirect(url_for("index"))


# ---------------------------------------------------------------------------
# 元数据与校验
# ---------------------------------------------------------------------------

def load_templates():
    """读取 config/templates.json 中的模板元数据"""
    with open(CONFIG_PATH, encoding="utf-8") as f:
        return json.load(f)["templates"]


def normalize_segments(raw, tid):
    """校验并归一化 t_state 的分段列表（允许传入 JSON 字符串或数组）"""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            raise ValueError(f"模板 {tid} 的 segments 不是合法 JSON")
    if not isinstance(raw, list) or not raw:
        raise ValueError(f"模板 {tid} 的 segments 必须是非空数组")

    out = []
    for i, seg in enumerate(raw):
        if not isinstance(seg, dict):
            raise ValueError(f"第 {i + 1} 段必须是对象")
        try:
            t0 = float(seg.get("t0", 0))
            t1 = float(seg.get("t1", 0))
            v = float(seg.get("v", 0))
            acc = float(seg.get("a", 0))
        except (TypeError, ValueError):
            raise ValueError(f"第 {i + 1} 段的 t0/t1/v/a 必须是数字")
        action = seg.get("action", "continue")
        if action not in VALID_ACTIONS:
            raise ValueError(f"第 {i + 1} 段动作非法：{action}（可选 continue/stop/reverse/jump）")
        jump = seg.get("jumpTo")
        if action == "jump":
            if jump is None:
                raise ValueError(f"第 {i + 1} 段动作是 jump，必须提供跳变坐标 jumpTo")
            jump = float(jump)
        if t1 <= t0 + EPS:
            raise ValueError(f"第 {i + 1} 段要求 t1 > t0")
        if t0 < -EPS:
            raise ValueError(f"第 {i + 1} 段的起始时刻不能为负")
        out.append({"t0": t0, "t1": t1, "v": v, "a": acc, "action": action, "jumpTo": jump})

    out.sort(key=lambda s: s["t0"])
    for i in range(1, len(out)):
        if out[i]["t0"] < out[i - 1]["t1"] - EPS:
            raise ValueError("分段时间区间不能重叠")
    return out


def validate_params(tpl, params):
    """按 schema 校验并归一化单个模板的参数；非法时抛 ValueError（中文信息）"""
    result = {}
    for p in tpl["params"]:
        key, ptype = p["key"], p["type"]
        if not isinstance(params, dict) or key not in params or params[key] is None:
            if key == "segments":
                result[key] = normalize_segments(p["default"], tpl["id"])
            else:
                result[key] = p["default"]
            continue
        val = params[key]
        if ptype == "number":
            try:
                num = float(val)
            except (TypeError, ValueError):
                raise ValueError(f"参数「{p['label']}」必须是数字")
            if num != num or num in (float("inf"), float("-inf")):
                raise ValueError(f"参数「{p['label']}」必须是有限数字")
            if "min" in p and p["min"] is not None and num < p["min"] - EPS:
                raise ValueError(f"参数「{p['label']}」不能小于 {p['min']}")
            if "max" in p and p["max"] is not None and num > p["max"] + EPS:
                raise ValueError(f"参数「{p['label']}」不能大于 {p['max']}")
            result[key] = num
        elif ptype == "select":
            s = str(val)
            if s not in {o["value"] for o in p.get("options", [])}:
                raise ValueError(f"参数「{p['label']}」的取值非法：{s}")
            result[key] = s
        elif ptype == "checkbox":
            result[key] = bool(val)
        elif ptype == "text":
            if key == "segments":
                result[key] = normalize_segments(val, tpl["id"])
            else:
                s = str(val)
                if len(s) > MAX_TEXT_LEN:
                    raise ValueError(f"参数「{p['label']}」过长")
                result[key] = s
        else:
            raise ValueError(f"未知参数类型：{ptype}")
    return result


def normalize_slots(items, strict=False):
    """规范化槽位：输入按融合顺序排列的 [{id, slot?}]，输出等长的合法 slot 列表。

    规则：slot 必须属于 A–Z；t_meet 同时占用本槽与下一字母槽，主槽只允许 A–X
    （Y/Z 留给单槽模板兜底）；slot 非法、缺省或与已占用槽冲突时——
    strict=False（/api/preset 与 AI 入口）：按 A–Z 顺序改分第一个满足占槽需求的空槽；
    strict=True（/api/export 入口，槽位是用户显式选择）：直接抛 ValueError。
    无空槽可分配时同样抛 ValueError。
    """
    if len(items) > MAX_SLOTS:
        raise ValueError(f"条目过多，最多支持 {MAX_SLOTS} 个动点槽位")
    n = len(SLOT_ORDER)
    taken = set()
    result = []
    for it in items:
        need = 2 if it.get("id") == "t_meet" else 1
        slot = it.get("slot")
        idx = SLOT_ORDER.find(slot) if isinstance(slot, str) else -1
        if strict:
            if idx < 0:
                raise ValueError(f"非法槽位：{slot}")
            if need == 2 and idx == n - 1:
                raise ValueError("t_meet 需占用本槽与下一字母槽，不能绑定 Z")
            if need == 2 and idx == n - 2:
                raise ValueError("t_meet 需占用本槽与下一字母槽，不能绑定 Y")
            if any(SLOT_ORDER[idx + k] in taken for k in range(need)):
                raise ValueError(f"槽位冲突：{slot} 已被占用")
        else:
            if (idx < 0 or (need == 2 and idx > n - 3)
                    or any(SLOT_ORDER[idx + k] in taken for k in range(need))):
                idx = -1
                hi = n - 3 if need == 2 else n - 1     # t_meet 主槽上限 X
                for cand in range(hi + 1):
                    if all(SLOT_ORDER[cand + k] not in taken for k in range(need)):
                        idx = cand
                        break
                if idx < 0:
                    raise ValueError(f"槽位已用尽，最多支持 {MAX_SLOTS} 个动点槽位")
        for k in range(need):
            taken.add(SLOT_ORDER[idx + k])
        result.append(SLOT_ORDER[idx])
    return result


def validate_config(ids, params_by_id):
    """校验模板 id 列表与参数表，返回归一化后的条目列表"""
    known = {t["id"]: t for t in load_templates()}
    if not isinstance(ids, list) or not ids:
        raise ValueError("ids 必须是非空列表")
    entries = []
    groups = {}
    for tid in ids:
        if tid not in known:
            raise ValueError(f"未知模板 id：{tid}")
        tpl = known[tid]
        raw = params_by_id.get(tid, {}) if isinstance(params_by_id, dict) else {}
        entries.append({"id": tid, "params": validate_params(tpl, raw)})
        g = tpl.get("conflictGroup")
        if g:
            if g in groups:
                raise ValueError(
                    f"模板「{tpl['name']}」与「{groups[g]}」同属冲突组「{g}」，不能同时选择"
                )
            groups[g] = tpl["name"]
    return entries


def suggest_duration(tid, params):
    """后端粗略估算模板时长（与前端 getDuration 逻辑一致）；无限时长返回 None"""
    if tid == "t_uniform":
        return params["t0"] + params["T"]
    if tid == "t_meet":
        return params["t0"] + params["T"]
    if tid == "t_state":
        return max((s["t1"] for s in params["segments"]), default=0)
    if tid == "t_bounce":
        d = params["R"] - params["L"]
        av = abs(params["v"])
        if av < EPS or params["mode"] == "infinite" or d <= EPS:
            return None
        start = min(max(params["start"], params["L"]), params["R"])
        first = (params["R"] - start) if params["v"] > 0 else (start - params["L"])
        return params["t0"] + (first + params["bounces"] * d) / av
    if tid == "t_fold":
        # 凹槽形四段折线总弧长 = (c-L) + h + l3 + l4；l3/l4 由内角 φ 是否回轴决定
        rad = math.radians(params["theta"])
        s = 1 if params["dir"] == "up" else -1
        d2 = (math.cos(rad), s * math.sin(rad))
        p2y = params["h"] * d2[1]
        phi_eff = params["phi"] if params["phi"] > 0 else (180 - 2 * params["theta"])
        alpha = s * math.radians(phi_eff)
        ca, sa = math.cos(alpha), math.sin(alpha)
        d3 = (-d2[0] * ca - (-d2[1]) * sa, -d2[0] * sa + (-d2[1]) * ca)
        l3 = max(0.0, params["retLen"])
        met = False
        if abs(p2y) < EPS:
            met, l3 = True, 0.0
        elif d3[1] != 0 and (1 if d3[1] > 0 else -1) == -(1 if p2y > 0 else -1):
            need = abs(p2y) / abs(d3[1])
            if need <= l3 + EPS:
                l3, met = need, True
        l4 = params["rightLen"] if met else 0.0
        total = max(0.0, params["c"] - params["L"]) + max(0.0, params["h"]) + l3 + l4
        s0 = min(max(params["a"] - params["L"], 0.0), total)
        av = abs(params["v"])
        if av < EPS:
            return params["t0"]
        remain = (total - s0) if params["v"] >= 0 else s0
        return params["t0"] + remain / av
    return None


# ---------------------------------------------------------------------------
# 路由
# ---------------------------------------------------------------------------

LOGIN_ERRORS = {
    "login": "用户名或密码错误",
    "badname": "用户名需为 2~20 个字符且不含空白",
    "badpw": "密码至少 6 位",
    "mismatch": "两次输入的密码不一致",
    "exists": "该用户名已被注册",
    "store": "账号存储暂时不可用，已记录，请联系管理员",
}


@app.route("/")
def index():
    """认证页：未登录显示登录/注册页，已登录直达面板主页 /portal"""
    if session.get("user"):
        return redirect(url_for("portal"))
    return render_template(
        "login.html",
        error=LOGIN_ERRORS.get(request.args.get("error", ""), ""),
        tab=request.args.get("tab", "login"),
    )


@app.route("/portal")
@login_required
def portal():
    """面板主页：卡片清单由 config/portal.json 驱动；portal.html 未就位前用内置极简页兜底"""
    cards = load_portal_cards()
    try:
        return render_template("portal.html", cards=cards, user=session.get("user"))
    except TemplateNotFound:
        items = "".join(
            f'<li><a href="{html.escape(c.get("path") or "#")}">{html.escape(c.get("name", ""))}</a>'
            f'　{html.escape(c.get("desc", ""))}</li>'
            for c in cards if c.get("enabled", True)
        )
        return (
            '<!doctype html><meta charset="utf-8"><title>主页</title>'
            f'<p>你好，{html.escape(session.get("user", ""))}　'
            '<form action="/logout" method="post"><button>退出登录</button></form></p>'
            f'<ul>{items}</ul>'
        )


@app.route("/solver")
@login_required
def solver():
    """模板选择页（原首页已登录态整体迁来，函数体与 index.html 内容不动）"""
    return render_template(
        "index.html",
        templates=load_templates(),
        user=session.get("user"),
    )


@app.route("/simulator")
@login_required
def simulator():
    """模拟器主页面"""
    return render_template("simulator.html", ai_model=_ai_settings()["model"])


@app.route("/prompt-optimizer")
@login_required
def prompt_optimizer():
    """提示词优化器主页面"""
    return render_template("prompt_optimizer.html", ai_model=_ai_settings()["model"])


@app.route("/prompt-optimizer/pricing")
@login_required
def prompt_pricing():
    """升级方案页：三档卡片 + 我的点数余额 + 收款码（人工开通）。

    刻意服务端渲染、不引前端接口：这页只有一次读取，做成 JS 拉取反而多一处会漂移的口径。
    价格或收款码任一缺失就不渲染购买区（purchasable=False）——宁可显示"暂未上架"，
    也不挂一枚占位价格让人当真付钱。"""
    plans, pay, _ = _pricing()
    sellable = [p for p in plans.values() if p["id"] != "free" and p["price_yuan"] > 0]
    index, tiers = _model_index()
    model_points = [{"name": m.get("name") or m["id"], "vision": bool(m.get("vision")),
                     "tier_label": _tier_label(tiers, m.get("tier", "standard")),
                     "points": max(0.0, float(m.get("points", DEFAULT_MODEL_POINTS)))}
                    for m in index.values()]
    return render_template("prompt_pricing.html", user=session.get("user"),
                           plans=sellable, payment=pay, model_points=model_points,
                           points=_points_state(session.get("user", "-")),
                           purchasable=bool(sellable) and bool((pay.get("qr") or "").strip()))


@app.route("/text-tools")
@login_required
def text_tools():
    """文本处理小工具主页面（纯前端，不占 AI 额度）"""
    return render_template("text_tools.html", user=session.get("user"))


@app.route("/date-tools")
@login_required
def date_tools():
    """日期换算小工具主页面（纯前端 + 原生日历控件，不占 AI 额度）"""
    return render_template("date_tools.html", user=session.get("user"))


@app.route("/point24")
@login_required
def point24():
    """24点计算器主页面（穷举求解全在前端 JS 里，后端只发页面，不占 AI 额度）"""
    return render_template("point24.html", user=session.get("user"))


@app.route("/gif-maker")
@login_required
def gif_maker():
    """GIF 动图制作器（视频解码/抽帧/编码全在浏览器，后端只发页面与限额，不占 AI 额度）"""
    return render_template("gif_maker.html", user=session.get("user"), max_video_mb=200)


@app.route("/angles")
@login_required
def angles():
    """动角模拟器（射线旋转/双三角板/双角平分线/钟面角，纯前端 Canvas 2D，不占 AI 额度）"""
    return render_template("angles.html", user=session.get("user"))


@app.route("/geometry")
@login_required
def geometry():
    """经典几何模型模拟器（手拉手/一线三等角/半角/将军饮马/折叠/瓜豆，纯前端 Canvas 2D，不占 AI 额度）"""
    return render_template("geometry.html", user=session.get("user"))


@app.route("/theme")
@login_required
def theme_page():
    """旧主题页（三套皮肤）已在 2026-12 改版中下线：全站只保留一套外观 + 日/夜切换，
    切换入口在侧栏底部的账户菜单里。保留路由只为旧书签不 404，直接回账户中心。"""
    return redirect(url_for("account"))


@app.route("/api/templates")
@login_required
def api_templates():
    """返回全部模板元数据（JSON）"""
    return jsonify({"templates": load_templates()})


@app.route("/api/preset", methods=["POST"])
@login_required
def api_preset():
    """接收已选模板 id 列表 + 参数，返回归一化后的运行配置。

    可选 slots 数组（与 ids 等长，元素为槽位字母或 null）：非法/缺省/冲突的槽位
    由 normalize_slots 按 A–Z 顺序重新分配，响应 entries[] 每项必含规范化后的 slot。
    """
    data = request.get_json(silent=True) or {}
    try:
        entries = validate_config(data.get("ids"), data.get("params", {}))
        slots = data.get("slots")
        if slots is None:
            slots = [None] * len(entries)
        if not isinstance(slots, list) or len(slots) != len(entries):
            raise ValueError("slots 必须是与 ids 等长的数组")
        norm = normalize_slots(
            [{"id": e["id"], "slot": s} for e, s in zip(entries, slots)]
        )
        for e, s in zip(entries, norm):
            e["slot"] = s
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400

    durs = [suggest_duration(e["id"], e["params"]) for e in entries]
    finite = [d for d in durs if d is not None]
    total = max(finite) if finite else DEFAULT_TOTAL_T
    if any(d is None for d in durs):
        total = max(total, DEFAULT_TOTAL_T)
    return jsonify({"ok": True, "entries": entries, "T": round(total, 3)})


@app.route("/api/export")
@login_required
def api_export():
    """校验并导出当前配置的 JSON（供下载/分享）"""
    cfg_raw = request.args.get("cfg", "")
    try:
        cfg = json.loads(cfg_raw)
        raw_entries = cfg.get("entries", [])
        if not isinstance(raw_entries, list) or not raw_entries:
            raise ValueError("entries 不能为空")
        ids = [e.get("id") for e in raw_entries]
        params = {e.get("id"): e.get("params", {}) for e in raw_entries}
        entries = validate_config(ids, params)
        norm = normalize_slots(
            [{"id": e["id"], "slot": src.get("slot", "A")}
             for src, e in zip(raw_entries, entries)],
            strict=True,
        )
        for src, out, slot in zip(raw_entries, entries, norm):
            out["slot"] = slot
            out["enabled"] = bool(src.get("enabled", True))
            for nk in ("pointName", "pointName2"):
                v = src.get(nk)
                out[nk] = str(v)[:12] if isinstance(v, str) else None
    except (ValueError, TypeError, KeyError) as e:
        return jsonify({"ok": False, "error": f"导出配置非法：{e}"}), 400

    payload = json.dumps({"ok": True, "entries": entries}, ensure_ascii=False, indent=2)
    return Response(
        payload,
        mimetype="application/json",
        headers={"Content-Disposition": "attachment; filename=axis_motion_config.json"},
    )


def _json_candidates(s):
    """生成若干候选 JSON 文本：逐个 ``` 代码块、全文、首尾花括号切片，以及尾逗号修复版"""
    out = []
    for m in re.finditer(r"```(?:json)?\s*(.*?)```", s, re.S | re.I):
        out.append(m.group(1))
    out.append(s)
    i, j = s.find("{"), s.rfind("}")
    if i != -1 and j > i:
        out.append(s[i:j + 1])
    repaired = []
    for c in out:
        c = c.strip()
        if c.startswith("```"):
            c = c.lstrip("`")
            if c[:4].lower() == "json":
                c = c[4:]
            if c.endswith("```"):
                c = c[:-3]
        repaired.append(re.sub(r",\s*([}\]])", r"\1", c.strip()))
    return out + repaired


def extract_json(content):
    """从模型回复中提取 JSON 对象（容忍代码块、前后杂散文字与尾逗号）"""
    s = (content or "").strip()
    for cand in _json_candidates(s):
        try:
            v = json.loads(cand)
        except ValueError:
            continue
        if isinstance(v, (dict, list)):
            return v
    return None


def _ai_settings():
    """AI 共用配置：环境变量优先，否则读 config/ai_config.json（全站共用一把 Key）"""
    cfg = {}
    if AI_CONFIG_PATH.exists():
        try:
            cfg = json.loads(AI_CONFIG_PATH.read_text(encoding="utf-8"))
        except ValueError:
            cfg = {}
    return {
        "apiKey": os.environ.get("AI_API_KEY") or cfg.get("apiKey") or "",
        "baseUrl": (os.environ.get("AI_BASE_URL") or cfg.get("baseUrl") or DEFAULT_AI_BASE).rstrip("/"),
        "model": os.environ.get("AI_MODEL") or cfg.get("model") or DEFAULT_AI_MODEL,
        # 侵权诊断专用：能联网的廉价文本模型（可与解题模型不同）
        "searchModel": os.environ.get("AI_SEARCH_MODEL") or cfg.get("searchModel") or DEFAULT_AI_SEARCH_MODEL,
    }


# 兜底清单：config/ai_models.json 缺失或损坏时用它，保证服务不会起不来。
# vision=false 的模型绝不能进「拍照/视觉解题」槽——那会让头号功能静默失效。
# points 是每次调用扣多少点（1 点≈标准档一次），与线上清单同口径。
AI_MODEL_FALLBACK = [
    {"id": "qwen3-vl-plus", "name": "千问3 VL Plus", "vision": True, "tier": "standard", "points": 1.0, "note": ""},
    {"id": "qwen3.8-max", "name": "千问3.8 Max", "vision": True, "tier": "premium", "points": 6.1, "note": ""},
    {"id": "qwen3.7-max", "name": "千问3.7 Max", "vision": False, "tier": "premium", "points": 2.85, "note": ""},
    {"id": "qwen-flash", "name": "千问 Flash", "vision": False, "tier": "economy", "points": 0.08, "note": ""},
]
AI_TIER_LABELS = {"premium": "Max 系列", "standard": "标准", "economy": "经济"}
DEFAULT_MODEL_POINTS = 1.0


def _fallback_tiers():
    return {t: {"label": lbl} for t, lbl in AI_TIER_LABELS.items()}


def _model_catalog():
    """读模型清单；文件缺失/损坏/结构非法时退回内置兜底，绝不抛异常打断请求。

    tiers 只剩 label（档名跟着清单走，前端不必硬编码中文），**每日次数已作废**：
    现在的花费口径是"每个模型一次扣几点"，写在 models[].points 里。"""
    try:
        data = json.loads(AI_MODELS_PATH.read_text(encoding="utf-8"))
        models = [m for m in data.get("models", [])
                  if isinstance(m, dict) and isinstance(m.get("id"), str) and m["id"]]
        if not models:
            raise ValueError("models 为空")
        for m in models:
            try:
                m["points"] = max(0.0, float(m.get("points", DEFAULT_MODEL_POINTS)))
            except (TypeError, ValueError):
                m["points"] = DEFAULT_MODEL_POINTS
        tiers = {str(k): {"label": str((v or {}).get("label") or k)}
                 for k, v in (data.get("tiers") or {}).items() if isinstance(v, (dict, type(None)))}
        for tier, ent in _fallback_tiers().items():
            tiers.setdefault(tier, ent)
        return models, tiers
    except (OSError, ValueError, AttributeError, TypeError):
        app.logger.warning("ai_models.json 读取失败，退回内置兜底清单", exc_info=True)
        return [dict(m) for m in AI_MODEL_FALLBACK], _fallback_tiers()


def _model_index():
    """ID 索引 + 档位标签。"""
    models, tiers = _model_catalog()
    return {m["id"]: m for m in models}, tiers


def _catalog_entry(model_id):
    """按 ID 取清单条目；不在清单内也返回一个可用的最小条目（按标准档计，不让配置笔误变成 500）。"""
    index, _ = _model_index()
    return index.get(model_id) or {"id": model_id, "name": model_id,
                                   "vision": False, "tier": "standard", "note": ""}


def _user_ai_prefs(username):
    """该用户的模型选择 {"vision": id|None, "text": id|None}；没设过就是全 None（跟随服务器默认）。"""
    try:
        users = _load_users()
    except UserStoreError:
        return {"vision": None, "text": None}
    for u in users:
        if isinstance(u, dict) and u.get("username") == username:
            pref = u.get("ai") or {}
            return {"vision": pref.get("vision"), "text": pref.get("text")}
    return {"vision": None, "text": None}


def _set_user_ai_prefs(username, vision, text):
    """写回模型选择。None 表示该槽跟随服务器默认；空字符串表示清除选择。"""
    with _users_lock:
        users = _load_users()
        for u in users:
            if isinstance(u, dict) and u.get("username") == username:
                u["ai"] = {"vision": vision or None, "text": text or None}
                _save_users(users)
                return True
        raise UserStoreError("账号不存在")


def _default_model(kind, index, settings):
    """服务器默认模型（不看用户选择）。_resolve_model 和面板显示都走这里：
    两处各算一遍就是漂移源——面板说"默认是 A"、实际走 B，用户没法自查。"""
    default = settings["model"] if kind == "vision" else settings["searchModel"]
    if default and default in index:
        cand = index[default]
        if kind != "vision" or cand.get("vision"):
            return cand
    # 服务器默认也不合用（比如被下线了）：从清单里挑一个满足槽位要求的
    for m in index.values():
        if kind != "vision" or m.get("vision"):
            return m
    return {"id": default, "name": default, "vision": kind != "text",
            "tier": "standard", "points": DEFAULT_MODEL_POINTS, "note": "不在清单内，按标准档计"}


def _resolve_model(username, kind, settings):
    """按槽位取本次该用的模型。kind: "vision"（解题/带图）或 "text"（讲解/优化/诊断）。

    优先级：用户选择 → 服务器默认（AI_MODEL / AI_SEARCH_MODEL）→ 代码兜底。
    关键约束：用户选了一个不具备视觉能力的模型放到 vision 槽，这里**不接受**，
    直接退回服务器默认——否则拍照解题会静默退化成读图失败，比报错更难查。"""
    index, tiers = _model_index()
    pref = _user_ai_prefs(username).get(kind)
    if pref and pref in index:
        cand = index[pref]
        if kind != "vision" or cand.get("vision"):
            return cand
    return _default_model(kind, index, settings)


def _tier_label(tiers, tier):
    ent = tiers.get(tier)
    return str((ent or {}).get("label") or tier)


def _model_options(username, settings):
    """给前端用的清单：每个模型可进哪个槽、属哪档、一次扣几点，外加两槽的服务器默认。"""
    index, tiers = _model_index()
    pref = _user_ai_prefs(username)
    return {
        "models": [{"id": m["id"], "name": m.get("name") or m["id"],
                    "vision": bool(m.get("vision")), "tier": m.get("tier", "standard"),
                    "note": m.get("note", ""),
                    "points": max(0.0, float(m.get("points", DEFAULT_MODEL_POINTS)))}
                   for m in index.values()],
        "tiers": tiers,
        "default": {"vision": _default_model("vision", index, settings)["id"],
                    "text": _default_model("text", index, settings)["id"]},
        "selected": {"vision": pref.get("vision"), "text": pref.get("text")},
    }


UPSTREAM_HINTS = (
    # 上游错误码 → 一句能照着做的中文提示。原始 code 仍然带在文案里，方便排查。
    ("AllocationQuota.FreeTierOnly",
     "该模型的免费额度已用完，且账号开启了「免费额度用完即停」。请到阿里云百炼控制台 → 免费额度 → "
     "找到本模型 → 关闭该开关（转为按量付费），或在「账户中心 → 模型设置」改用仍有免费额度的模型"),
    ("Arrearage", "阿里云账户欠费，即使还有免费额度也无法调用，请先在费用中心充值"),
    ("InvalidApiKey", "API Key 无效或已删除，请检查 config/ai_config.json 里的 apiKey"),
    ("Throttling", "模型服务限流，请稍后再试"),
)


def _upstream_error(code, body):
    """把上游错误体翻成人话：原样甩 JSON 的话，用户只会以为程序坏了。"""
    hint = ""
    for key, text in UPSTREAM_HINTS:
        if key in body:
            hint = text
            break
    if not hint and code == 403:
        hint = "没有调用该模型的权限，请确认模型已在百炼控制台开通、Key 属于同一账号"
    if not hint and code == 404:
        hint = "模型 id 不存在，请检查 config/ai_models.json 或 ai_config.json 里的 model"
    tail = "" if hint else "：" + body[:200]
    return "模型服务返回 %s%s%s" % (code, ("（%s）" % hint if hint else ""), tail)


def _chat_completion(base, api_key, payload, timeout):
    """调用 OpenAI 兼容 /chat/completions；成功返回 (content, None)，失败返回 (None, 响应元组)"""
    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:400]
        return None, (jsonify({"ok": False, "error": _upstream_error(e.code, body)}), 502)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return None, (jsonify({"ok": False, "error": f"无法连接模型服务：{e}"}), 502)
    try:
        return raw["choices"][0]["message"]["content"], None
    except (KeyError, IndexError, TypeError):
        return None, (jsonify({
            "ok": False, "error": "模型返回结构异常，未找到 choices[0].message.content",
        }), 502)


@app.route("/api/ai/solve", methods=["POST"])
@login_required
def api_ai_solve():
    """接收题目图片(base64/dataURL)与文字，代理调用 OpenAI 兼容多模态接口求解"""
    data = request.get_json(silent=True) or {}
    settings = _ai_settings()
    api_key = settings["apiKey"]
    if not api_key:
        return jsonify({
            "ok": False,
            "error": "服务器未配置 AI API Key（config/ai_config.json 或环境变量 AI_API_KEY）",
        }), 500
    base = settings["baseUrl"]
    # 解题固定走「视觉槽」：即使这次只发了文字也用同一个模型，行为可预期，
    # 不会出现"同一道题因为有没有贴图而换了个脑子"这种没法解释的差异。
    picked = _resolve_model(session.get("user", "-"), "vision", settings)
    model = picked["id"]
    g.ai_model = model

    image = data.get("image") or ""
    text = (data.get("text") or "").strip()
    if not image and not text:
        return jsonify({"ok": False, "error": "请至少提供题目图片或文字之一"}), 400
    if not text:
        text = "请解析图片中的数轴动点题目，按 System Prompt 的 JSON Schema 输出。"

    try:
        prompt = AI_PROMPT_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return jsonify({"ok": False, "error": f"读取 System Prompt 失败：{e}"}), 500

    # 校验全通过后才过闸：零模型调用的请求（空 body/无 Key/读 prompt 失败）不消耗额度
    limited = _ai_rate_check(session.get("user", "-"), model)
    if limited:
        return limited

    # 动态注入当前有效槽位列表到 prompt（模板占位符 SLOT_IDS / SLOT_IDS_DISPLAY）
    slot_ids = json.dumps(sorted(VALID_SLOTS))          # '["A","B","C","D","E","F"]'
    slot_display = " | ".join(sorted(VALID_SLOTS))      # "A | B | C | D | E | F"
    prompt = prompt.replace("SLOT_IDS_DISPLAY", slot_display)
    prompt = prompt.replace("SLOT_IDS", slot_ids)

    user_content = []
    if image:
        if not image.startswith("data:"):
            image = "data:image/png;base64," + image
        user_content.append({"type": "image_url", "image_url": {"url": image}})
    user_content.append({"type": "text", "text": text})

    payload = {
        "model": model,
        "temperature": 0,
        "messages": [
            {"role": "system", "content": prompt},
            {"role": "user", "content": user_content},
        ],
    }
    content, err = _chat_completion(base, api_key, payload, AI_SOLVE_TIMEOUT)
    if err:
        return err
    _points_charge(session.get("user", "-"), model)   # 模型真答了才扣；非法 JSON 重试不重复扣

    parsed = extract_json(content)
    if not isinstance(parsed, dict):
        # 模型偶发输出非法 JSON：把原回复作为上下文追加纠正消息，重试一次
        payload["messages"] = payload["messages"] + [
            {"role": "assistant", "content": (content or "")[:1500]},
            {"role": "user", "content": "上面的输出不是合法 JSON。请只重新输出一个完整、合法的 JSON 对象，"
                                         "除代码块标记外不要任何解释文字。"},
        ]
        content, err = _chat_completion(base, api_key, payload, AI_SOLVE_TIMEOUT)
        if err:
            return err
        parsed = extract_json(content)
    if not isinstance(parsed, dict):
        return jsonify({"ok": False, "error": "模型返回不是合法 JSON", "raw": (content or "")[:800]}), 502
    return jsonify({"ok": True, "data": parsed})



@app.route("/api/ai/tutor", methods=["POST"])
@login_required
def api_ai_tutor():
    """千问小讲堂：多轮对话式教学（独立于 /api/ai/solve，不复用其单轮逻辑）"""
    data = request.get_json(silent=True) or {}
    messages = data.get("messages")   # [{role: "user"|"assistant", content: "..."}]
    image = data.get("image") or ""   # 可选：题目图片（base64 或 dataURL）

    if not isinstance(messages, list) or not messages:
        return jsonify({"ok": False, "error": "请提供对话历史 messages"}), 400

    # 只保留最近 10 轮（20 条），并校验消息结构
    messages = messages[-20:]
    history = []
    for msg in messages:
        if not isinstance(msg, dict) or msg.get("role") not in ("user", "assistant"):
            return jsonify({"ok": False, "error": "messages 元素必须含 role(user/assistant)"}), 400
        content = msg.get("content")
        if not isinstance(content, str) or not content.strip():
            return jsonify({"ok": False, "error": "messages 元素的 content 必须是非空字符串"}), 400
        history.append({"role": msg["role"], "content": content})

    try:
        tutor_prompt = AI_TUTOR_PROMPT_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return jsonify({"ok": False, "error": f"读取小讲堂 System Prompt 失败：{e}"}), 500

    settings = _ai_settings()
    api_key = settings["apiKey"]
    if not api_key:
        return jsonify({
            "ok": False,
            "error": "服务器未配置 AI API Key（config/ai_config.json 或环境变量 AI_API_KEY）",
        }), 500

    # 小讲堂带图提问时是多模态，必须走视觉槽；纯文字追问才走文本槽。
    # 若把带图的请求发给无视觉能力的模型，DashScope 会直接报错或"看不见图"瞎答，
    # 后者更糟——用户以为模型能力差，实际是路由错了。
    kind = "vision" if image else "text"
    picked = _resolve_model(session.get("user", "-"), kind, settings)

    # 校验全通过后才计数：零模型调用的请求（空 messages/无 Key/读 prompt 失败）不消耗配额
    limited = _ai_rate_check(session.get("user", "-"), picked["id"])
    if limited:
        return limited
    g.ai_model = picked["id"]

    # 首条 user 消息若带图片，则按多模态格式构造（与 solve 路由一致的 dataURL 归一化）
    if image and not image.startswith("data:"):
        image = "data:image/png;base64," + image
    api_messages = [{"role": "system", "content": tutor_prompt}]
    image_used = False
    for m in history:
        if image and not image_used and m["role"] == "user":
            api_messages.append({"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": image}},
                {"type": "text", "text": m["content"]},
            ]})
            image_used = True
        else:
            api_messages.append(m)

    payload = {
        "model": picked["id"],
        "temperature": 0.7,  # 对话教学比解题（0）更活泼
        "messages": api_messages,
    }
    content, err = _chat_completion(settings["baseUrl"], api_key, payload, AI_TUTOR_TIMEOUT)
    if err:
        return err
    _points_charge(session.get("user", "-"), picked["id"])

    parsed = extract_json(content)
    if not isinstance(parsed, dict):
        # 模型未按 JSON 输出时降级：整段文本作为教学回复
        parsed = {"reply": content, "followup_question": None, "stage": "free", "progress": ""}
    return jsonify({"ok": True, "data": parsed})


@app.route("/api/ai/optimize_extract", methods=["POST"])
@login_required
def api_ai_optimize_extract():
    """提示词优化器 Step 1：AI 提取关键词句 + 生成澄清选择题；挂 /api/ai/ 前缀继承限流与用量审计"""
    data = request.get_json(silent=True) or {}
    raw = data.get("prompt")
    if not isinstance(raw, str) or not raw.strip():
        return jsonify({"ok": False, "error": "请在文本框里粘贴需要优化的原始提示词"}), 400
    prompt = raw.strip()
    if len(prompt) > MAX_PROMPT_INPUT_LEN:
        return jsonify({"ok": False, "error": f"原始提示词过长（最多 {MAX_PROMPT_INPUT_LEN} 字符，当前 {len(prompt)}）"}), 400
    settings = _ai_settings()
    if not settings["apiKey"]:
        return jsonify({"ok": False, "error": "服务器未配置 AI API Key（config/ai_config.json 或环境变量 AI_API_KEY）"}), 500
    try:
        prompt_tpl = PROMPT_OPT_EXTRACT_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return jsonify({"ok": False, "error": f"读取 Step 1 System Prompt 失败：{e}"}), 500
    picked = _resolve_model(session.get("user", "-"), "text", settings)
    # 校验全通过后才计数（Q-0 硬红线，与 solve/tutor 一致）
    limited = _ai_rate_check(session.get("user", "-"), picked["id"])
    if limited:
        return limited
    g.ai_model = picked["id"]
    payload = {
        "model": picked["id"],
        "temperature": 0,
        "messages": [
            {"role": "system", "content": prompt_tpl},
            {"role": "user", "content": prompt},
        ],
    }
    content, err = _chat_completion(settings["baseUrl"], settings["apiKey"], payload, AI_OPTIMIZE_TIMEOUT)
    if err:
        return err
    _points_charge(session.get("user", "-"), picked["id"])
    parsed = extract_json(content)
    if not isinstance(parsed, dict):
        # 单轮失败重试一次（与 solve 同思路：追加纠正消息）
        payload["messages"] = payload["messages"] + [
            {"role": "assistant", "content": (content or "")[:1500]},
            {"role": "user", "content": "上面的输出不是合法 JSON。请只重新输出一个完整、合法的 JSON 对象，除代码块标记外不要任何解释文字。"},
        ]
        content, err = _chat_completion(settings["baseUrl"], settings["apiKey"], payload, AI_OPTIMIZE_TIMEOUT)
        if err:
            return err
        parsed = extract_json(content)
    if not isinstance(parsed, dict):
        return jsonify({"ok": False, "error": "模型返回不是合法 JSON", "raw": (content or "")[:800]}), 502
    return jsonify({"ok": True, "data": parsed})


@app.route("/api/ai/optimize_refine", methods=["POST"])
@login_required
def api_ai_optimize_refine():
    """提示词优化器 Step 2：基于原始提示词 + 用户澄清回答，产出润色版 markdown"""
    data = request.get_json(silent=True) or {}
    raw = data.get("prompt")
    if not isinstance(raw, str) or not raw.strip():
        return jsonify({"ok": False, "error": "缺少原始提示词"}), 400
    prompt = raw.strip()
    if len(prompt) > MAX_PROMPT_INPUT_LEN:
        return jsonify({"ok": False, "error": f"原始提示词过长（最多 {MAX_PROMPT_INPUT_LEN} 字符，当前 {len(prompt)}）"}), 400
    clar = data.get("clarifications")
    if not isinstance(clar, list):
        return jsonify({"ok": False, "error": "澄清回答必须是数组"}), 400
    cleaned = []
    for item in clar:
        if not isinstance(item, dict):
            continue
        q = (item.get("question") or "").strip()
        a = (item.get("answer") or "").strip()
        if not q:
            continue
        cleaned.append({"question": q[:400], "answer": a[:1200]})
    settings = _ai_settings()
    if not settings["apiKey"]:
        return jsonify({"ok": False, "error": "服务器未配置 AI API Key（config/ai_config.json 或环境变量 AI_API_KEY）"}), 500
    try:
        prompt_tpl = PROMPT_OPT_REFINE_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return jsonify({"ok": False, "error": f"读取 Step 2 System Prompt 失败：{e}"}), 500
    picked = _resolve_model(session.get("user", "-"), "text", settings)
    limited = _ai_rate_check(session.get("user", "-"), picked["id"])
    if limited:
        return limited
    g.ai_model = picked["id"]
    user_blob = "原始提示词：\n```\n" + prompt + "\n```\n\n用户澄清回答：\n" + json.dumps(cleaned, ensure_ascii=False, indent=2)
    payload = {
        "model": picked["id"],
        "temperature": 0,
        "messages": [
            {"role": "system", "content": prompt_tpl},
            {"role": "user", "content": user_blob},
        ],
    }
    content, err = _chat_completion(settings["baseUrl"], settings["apiKey"], payload, AI_OPTIMIZE_TIMEOUT)
    if err:
        return err
    _points_charge(session.get("user", "-"), picked["id"])
    parsed = extract_json(content)
    if not isinstance(parsed, dict) or not isinstance(parsed.get("optimized_markdown"), str):
        # 兜底：模型直接吐 markdown 也接受
        if isinstance(content, str) and content.strip():
            parsed = {"optimized_markdown": content.strip(), "notes": []}
        else:
            return jsonify({"ok": False, "error": "模型返回不是合法 JSON", "raw": (content or "")[:800]}), 502
    hist_id = _opt_record(session.get("user", "-"), prompt, cleaned, parsed, picked["id"])
    return jsonify({"ok": True, "data": parsed, "history_id": hist_id})


@app.route("/api/ai/optimize_revise", methods=["POST"])
@login_required
def api_ai_optimize_revise():
    """提示词优化器多轮续问：给「原始提示词 + 当前版本 + 本轮要求」，重出整篇新版。
    限流前置、上游成功才扣点，与另两步同一红线次序；本轮并回原记录而非新起一条。"""
    data = request.get_json(silent=True) or {}
    raw_prompt = data.get("prompt")
    raw_current = data.get("current")
    raw_instr = data.get("instruction")
    rid = data.get("history_id")
    if not isinstance(raw_prompt, str) or not raw_prompt.strip():
        return jsonify({"ok": False, "error": "缺少原始提示词"}), 400
    if len(raw_prompt) > MAX_PROMPT_INPUT_LEN:
        return jsonify({"ok": False, "error": f"原始提示词过长（最多 {MAX_PROMPT_INPUT_LEN} 字符）"}), 400
    if not isinstance(raw_current, str) or not raw_current.strip():
        return jsonify({"ok": False, "error": "缺少当前版本：请先完成一次优化，再提修改要求"}), 400
    if len(raw_current) > MAX_PROMPT_INPUT_LEN:
        return jsonify({"ok": False, "error": f"当前版本过长（最多 {MAX_PROMPT_INPUT_LEN} 字符）"}), 400
    if not isinstance(raw_instr, str) or not raw_instr.strip():
        return jsonify({"ok": False, "error": "请输入这一轮的修改要求"}), 400
    if len(raw_instr) > OPT_REVISE_INSTRUCTION_LEN:
        return jsonify({"ok": False, "error": f"修改要求过长（最多 {OPT_REVISE_INSTRUCTION_LEN} 字符）"}), 400
    if not isinstance(rid, str):
        rid = ""
    instruction = raw_instr.strip()
    settings = _ai_settings()
    if not settings["apiKey"]:
        return jsonify({"ok": False, "error": "服务器未配置 AI API Key（config/ai_config.json 或环境变量 AI_API_KEY）"}), 500
    try:
        prompt_tpl = PROMPT_OPT_REVISE_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return jsonify({"ok": False, "error": f"读取续问 System Prompt 失败：{e}"}), 500
    picked = _resolve_model(session.get("user", "-"), "text", settings)
    limited = _ai_rate_check(session.get("user", "-"), picked["id"])
    if limited:
        return limited
    g.ai_model = picked["id"]
    user_blob = (
        "原始提示词：\n```\n" + raw_prompt.strip() + "\n```\n\n"
        "当前版本（请以此为基线）：\n```\n" + raw_current.strip() + "\n```\n\n"
        "本轮修改要求：" + instruction
    )
    payload = {
        "model": picked["id"],
        "temperature": 0,
        "messages": [
            {"role": "system", "content": prompt_tpl},
            {"role": "user", "content": user_blob},
        ],
    }
    content, err = _chat_completion(settings["baseUrl"], settings["apiKey"], payload, AI_OPTIMIZE_TIMEOUT)
    if err:
        return err
    _points_charge(session.get("user", "-"), picked["id"])
    parsed = extract_json(content)
    if not isinstance(parsed, dict) or not isinstance(parsed.get("optimized_markdown"), str):
        # 兜底：模型直接吐 markdown 也接受（与 Step 2 同一处理）
        if isinstance(content, str) and content.strip():
            parsed = {"optimized_markdown": content.strip(), "notes": []}
        else:
            return jsonify({"ok": False, "error": "模型返回不是合法 JSON", "raw": (content or "")[:800]}), 502
    hist_id = _opt_apply_revision(session.get("user", "-"), rid, instruction, parsed, picked["id"])
    return jsonify({"ok": True, "data": parsed, "history_id": hist_id})


@app.route("/api/optimizer/history")
@login_required
def api_optimizer_history():
    """当前用户的优化器对话记录列表（摘要，新者在前）。只读文件、不调模型，故不占额度、不进 AI 审计。
    顺带落盘一次过期清理：没有定时任务，用户打开面板就是最自然的清理时机；
    只在真删掉东西时才写文件，避免每次 GET 都无谓地刷盘。"""
    try:
        with _opt_lock:
            hist = _load_opt_history()
            if _opt_prune(hist):
                _save_opt_history(hist)
    except (ValueError, OSError) as e:
        app.logger.error("optimizer_history 读取失败：%s", e)
        return jsonify({"ok": False, "error": "记录存储暂时不可用，已记录，请联系管理员"}), 503
    items = [_opt_summarize(r) for r in hist.get(session.get("user", "-"), []) if isinstance(r, dict)]
    return jsonify({"ok": True, "items": items, "keep_days": OPT_HIST_KEEP_DAYS})


@app.route("/api/optimizer/history/<rid>")
@login_required
def api_optimizer_history_get(rid):
    hist = _load_opt_history()
    for r in hist.get(session.get("user", "-"), []):
        if isinstance(r, dict) and r.get("id") == rid:
            return jsonify({"ok": True, "record": r})
    return jsonify({"ok": False, "error": "记录不存在"}), 404


@app.route("/api/optimizer/history/<rid>", methods=["DELETE"])
@login_required
def api_optimizer_history_delete(rid):
    user = session.get("user", "-")
    try:
        with _opt_lock:
            hist = _load_opt_history()
            bucket = hist.get(user, [])
            remain = [r for r in bucket if not (isinstance(r, dict) and r.get("id") == rid)]
            if len(remain) == len(bucket):
                return jsonify({"ok": False, "error": "记录不存在"}), 404
            hist[user] = remain
            _save_opt_history(hist)
    except (ValueError, OSError) as e:
        app.logger.error("optimizer_history 删除失败：%s", e)
        return jsonify({"ok": False, "error": "记录存储暂时不可用，已记录，请联系管理员"}), 503
    return jsonify({"ok": True})


# ============================================================
# 作品上传区（/works）：登录用户之间共享的作品包上传与下载
# 安全前提（刻意为之，别"顺手优化"掉）：
#   1. 落盘在 uploads/，位于 static/ 与代码树之外 → Flask 不会直接把它当静态文件吐出去，
#      下载只能走带鉴权的路由。
#   2. 磁盘文件名一律是 <16位hex>.<白名单扩展名>，客户端给的路径/文件名只进 manifest 存档，
#      绝不参与拼路径 → 路径穿越无从下手。
#   3. 服务端永不解压压缩包。zip 只做"读中央目录"的结构体检（防压缩炸弹/越界条目/符号链接）。
#   4. 下载强制 Content-Disposition: attachment + nosniff → 就算有人传了能执行的载荷，
#      浏览器也不会当页面渲染。扩展名白名单干脆不收 html/htm/svg/js。
# ============================================================

WORKS_PROMPT_PATH = BASE_DIR / "config" / "ai_works_infringement.md"
_works_lock = threading.Lock()
# 磁盘上的存储名形状：16 位 hex + 可选的「一段或两段」扩展名（.tar.gz 是两段）。
# 清单里的 stored 每次都拿它复核一遍，被外部改坏就拒绝拼路径。
_WORKS_STORED_RE = re.compile(r"^[0-9a-f]{16}(\.[a-z0-9]{1,12}){1,2}?$")


class WorksStoreError(RuntimeError):
    """manifest 读坏了。绝不静默当成"一个作品都没有"，否则下一次写就会清空清单。"""


def _works_load():
    if not WORKS_MANIFEST_PATH.exists():
        return {}
    try:
        data = json.loads(WORKS_MANIFEST_PATH.read_text(encoding="utf-8"))
    except (ValueError, OSError) as e:
        app.logger.error("uploads/manifest.json 读取/解析失败：%s", e)
        raise WorksStoreError(str(e))
    if not isinstance(data, dict):
        raise WorksStoreError("manifest.json 顶层结构非法")
    return data


def _works_save(man):
    """原子写 manifest（0600）。调用方须持 _works_lock。"""
    WORKS_DIR.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=WORKS_DIR, prefix=".manifest-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(man, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, WORKS_MANIFEST_PATH)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _works_ext(filename):
    """取小写扩展名；.tar.gz 当一个整体。含非法字符一律返回空串（=不收）。"""
    low = (filename or "").strip().lower()
    if low.endswith(".tar.gz"):
        return "tar.gz"
    if "." not in low:
        return ""
    ext = low.rsplit(".", 1)[1]
    # 上限取 12：properties/editorconfig/dockerfile/application 这些真实扩展都超过 5 字符，
    # 卡在 5 会让它们写进白名单却永远匹配不上（静默收不了）。
    return ext if re.fullmatch(r"[a-z0-9]{1,12}", ext) else ""


def _works_zip_check(path):
    """压缩包结构体检：只读中央目录，不解压任何内容。返回错误文案，通过则 None。
    措辞用「压缩包」而非「zip」，因为 jar/docx/xlsx/pptx/epub/apk 等本质都是 zip 容器，
    一样会走这里。压缩炸弹 / 越界路径 / 符号链接这几个词别改，测试按它们断言。"""
    try:
        with zipfile.ZipFile(str(path)) as z:
            infos = z.infolist()
    except (zipfile.BadZipFile, OSError) as e:
        return "压缩包无法解析（不是合法的 zip 容器）：%s" % e
    if len(infos) > WORKS_ZIP_MAX_ENTRIES:
        return "压缩包内条目过多（%d > %d），已拒收" % (len(infos), WORKS_ZIP_MAX_ENTRIES)
    total = sum(i.file_size for i in infos)
    if total > WORKS_ZIP_MAX_UNCOMPRESSED:
        return "压缩包声明的解压后体积过大（%d MB > %d MB），疑似压缩炸弹，已拒收" % (
            total // 1048576, WORKS_ZIP_MAX_UNCOMPRESSED // 1048576)
    comp = sum(i.compress_size for i in infos) or 1
    if total // comp > WORKS_ZIP_MAX_RATIO:
        return "压缩包压缩比异常（%d:1 > %d:1），疑似压缩炸弹，已拒收" % (total // comp, WORKS_ZIP_MAX_RATIO)
    for i in infos:
        name = i.filename
        parts = name.replace("\\", "/").split("/")
        if name.startswith("/") or ".." in parts or re.match(r"^[a-zA-Z]:", name):
            return "压缩包内含越界路径（%s），已拒收" % name[:60]
        # 只有 unix 造出来的包（create_system==3）high 16 位才是 posix mode
        if i.create_system == 3 and stat_mod.S_ISLNK(i.external_attr >> 16):
            return "压缩包内含符号链接（%s），已拒收" % name[:60]
    return None


def _works_summary(rec, viewer):
    return {
        "id": rec["id"], "title": rec["title"], "desc": rec.get("desc", ""),
        "orig_name": rec["orig_name"], "ext": rec["ext"], "size": rec["size"],
        "owner": rec["owner"], "created_at": rec["created_at"],
        "is_mine": rec["owner"] == viewer,
        "missing": not (WORKS_BLOB_DIR / rec["stored"]).exists(),
        "diagnosis": rec.get("diagnosis"),
    }


@app.route("/works")
@login_required
def works():
    """作品上传区主页面"""
    return render_template("works.html", user=session.get("user"))


@app.route("/api/works")
@login_required
def api_works_list():
    """作品列表（登录用户共享，新者在前）。文件已丢失的条目照常列出并标 missing，
    而不是悄悄消失——用户需要知道自己那份不见了。"""
    try:
        man = _works_load()
    except WorksStoreError:
        return jsonify({"ok": False, "error": "作品清单暂时不可用，已记录，请联系管理员"}), 503
    me = session.get("user", "-")
    recs = sorted((r for r in man.values() if isinstance(r, dict)),
                  key=lambda r: r.get("created_at", ""), reverse=True)
    used = sum(r.get("size", 0) for r in man.values()
               if isinstance(r, dict) and r.get("owner") == me)
    return jsonify({"ok": True, "items": [_works_summary(r, me) for r in recs],
                    "quota_bytes": WORKS_QUOTA_BYTES, "used_bytes": used,
                    "max_file_bytes": WORKS_MAX_FILE_BYTES,
                    # 清单由服务端单一真源给出：页面里再硬编一份必然漂移
                    # （旧 works.html 就已经漏过 tar.gz/tgz/jpeg）
                    "ext_allow": sorted(WORKS_EXT_ALLOW)})


@app.route("/api/works/upload", methods=["POST"])
@login_required
def api_works_upload():
    """multipart 上传一个作品包。边写边计数，超 5MB 立即中断并删半截文件。"""
    user = session.get("user", "-")
    f = request.files.get("file")
    if f is None or not (f.filename or "").strip():
        return jsonify({"ok": False, "error": "没有收到文件"}), 400

    # os.path.basename 先削掉客户端可能塞进来的任何目录成分（含 Windows 反斜杠路径）
    orig = os.path.basename(f.filename.replace("\\", "/")).strip() or "unnamed"
    ext = _works_ext(orig)
    # 挡掉的类型单独给一句原因，不靠"不在白名单里"的隐式表达：
    # 一是让上传者知道该改什么，二是将来扩充白名单时不会把 html/exe 误放出去。
    if ext in WORKS_EXT_BLOCK:
        why = ("浏览器会当成文档渲染，是存储型 XSS 载体"
               if ext in ("html", "htm", "xhtml", "shtml", "svg", "svgz")
               else "属于可直接执行的载荷格式")
        return jsonify({"ok": False, "error": "不支持的文件类型 .%s：%s，本站不收。"
                                                    "完整可收清单见上方说明。" % (ext, why)}), 400
    if ext not in WORKS_EXT_ALLOW:
        return jsonify({"ok": False, "error": "不支持的文件类型 .%s。可收格式见页面上方说明；"
                                              "若需要新增格式，请联系管理员。" % (ext or "?")}), 400

    title = (request.form.get("title") or "").strip()[:120] or orig[:120]
    desc = (request.form.get("desc") or "").strip()[:2000]

    try:
        with _works_lock:
            man = _works_load()
            used = sum(r.get("size", 0) for r in man.values()
                       if isinstance(r, dict) and r.get("owner") == user)
            if used >= WORKS_QUOTA_BYTES:
                return jsonify({"ok": False, "error": "你的 50MB 空间已用满，请先删除部分作品"}), 507
    except WorksStoreError:
        return jsonify({"ok": False, "error": "作品清单暂时不可用，已记录，请联系管理员"}), 503

    wid = secrets.token_hex(8)
    stored = wid + ("." + ext if ext else "")
    if not _WORKS_STORED_RE.match(stored):      # 理论上不可能，但落盘前再确认一次文件名形状
        return jsonify({"ok": False, "error": "内部错误：存储文件名形状非法"}), 500
    WORKS_BLOB_DIR.mkdir(parents=True, exist_ok=True)
    dest = WORKS_BLOB_DIR / stored

    written = 0
    ok = False
    try:
        with dest.open("xb") as out:
            while True:
                chunk = f.stream.read(64 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > WORKS_MAX_FILE_BYTES:
                    raise ValueError("单个文件不能超过 %d MB" % (WORKS_MAX_FILE_BYTES // 1048576))
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
        os.chmod(dest, 0o600)
        ok = True
    except FileExistsError:
        return jsonify({"ok": False, "error": "内部错误：存储名撞车，请重试"}), 500
    except (ValueError, OSError) as e:
        return jsonify({"ok": False, "error": str(e) if isinstance(e, ValueError) else "写入失败：%s" % e}), 400
    finally:
        if not ok:
            try:
                dest.unlink()
            except OSError:
                pass

    if written == 0:
        dest.unlink(missing_ok=True)
        return jsonify({"ok": False, "error": "文件是空的"}), 400
    # 凡是 zip 容器都做结构体检（压缩炸弹 / 越界路径 / 符号链接），不只 .zip：
    # jar/war/apk/whl 与 docx/xlsx/pptx/epub 本质都是 zip，之前只查 .zip 是真实漏口。
    if ext in WORKS_ZIP_LIKE:
        bad = _works_zip_check(dest)
        if bad:
            dest.unlink(missing_ok=True)
            return jsonify({"ok": False, "error": bad}), 400

    try:
        with _works_lock:
            man = _works_load()
            man[wid] = {
                "id": wid, "stored": stored, "orig_name": orig[:240],
                "title": title, "desc": desc, "ext": ext, "size": written,
                "owner": user, "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            }
            _works_save(man)
    except WorksStoreError:
        dest.unlink(missing_ok=True)
        return jsonify({"ok": False, "error": "作品清单暂时不可用，文件未保存"}), 503
    except OSError as e:
        dest.unlink(missing_ok=True)
        app.logger.error("manifest 写入失败：%s", e)
        return jsonify({"ok": False, "error": "作品清单写入失败，文件未保存"}), 500

    return jsonify({"ok": True, "item": _works_summary(man[wid], user)})


@app.route("/api/works/<wid>/download")
@login_required
def api_works_download(wid):
    """下载走 send_from_directory + attachment：路径由服务端拼、文件名由 Flask 转义，
    浏览器拿到的是附件而不是可渲染内容。登录用户共享，故不比对 owner。"""
    try:
        man = _works_load()
    except WorksStoreError:
        return jsonify({"ok": False, "error": "作品清单暂时不可用，已记录，请联系管理员"}), 503
    rec = man.get(wid)
    if not isinstance(rec, dict) or not _WORKS_STORED_RE.match(rec.get("stored") or ""):
        return jsonify({"ok": False, "error": "作品不存在"}), 404
    if not (WORKS_BLOB_DIR / rec["stored"]).exists():
        return jsonify({"ok": False, "error": "作品文件已丢失，请联系管理员"}), 404
    resp = send_from_directory(WORKS_BLOB_DIR, rec["stored"], as_attachment=True,
                               download_name=rec.get("orig_name") or rec["stored"])
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    return resp


@app.route("/api/works/<wid>", methods=["DELETE"])
@login_required
def api_works_delete(wid):
    """只有上传者本人能删。

    顺序刻意是「先删文件、再改清单」：反过来做的话，一旦 unlink 失败（文件被占用等），
    清单里已经没有这条了，那个 blob 就成了永远没人引用的孤儿——而配额按清单统计，
    磁盘会被这类孤儿悄悄吃满。现在 unlink 失败就整体报错，清单原样保留，用户可重试。
    代价是另一种失败形态（清单在、文件没了 = missing），那种界面已经能标出来也不会漏账。"""
    user = session.get("user", "-")
    try:
        with _works_lock:
            man = _works_load()
            rec = man.get(wid)
            if not isinstance(rec, dict):
                return jsonify({"ok": False, "error": "作品不存在"}), 404
            if rec.get("owner") != user:
                return jsonify({"ok": False, "error": "只能删除自己上传的作品"}), 403
            blob = WORKS_BLOB_DIR / rec["stored"]
            try:
                blob.unlink(missing_ok=True)
            except OSError as e:
                app.logger.error("作品文件删除失败，已中止：%s", e)
                return jsonify({"ok": False,
                                "error": "文件暂时无法删除（可能正被下载），请稍后重试"}), 500
            man.pop(wid)
            _works_save(man)
    except WorksStoreError:
        return jsonify({"ok": False, "error": "作品清单暂时不可用，已记录，请联系管理员"}), 503
    except OSError as e:
        app.logger.error("manifest 删除写入失败：%s", e)
        return jsonify({"ok": False, "error": "作品清单写入失败，已记录"}), 500
    return jsonify({"ok": True})


@app.route("/api/ai/diagnose", methods=["POST"])
@login_required
def api_ai_diagnose():
    """作品侵权诊断：让模型联网检索后给出「疑似侵权线索 + 依据来源」。
    挂 /api/ai/ 前缀以继承限流与用量审计（联网搜索会额外吃 token，必须计入额度）。

    能力边界要说清楚：服务端**永不解压**上传的压缩包，所以模型看不到包内文件，
    只能基于「标题 + 简介 + 用户自己粘贴的节选」判断。这不是漏做，是安全设计的前提，
    因此结论定位成"线索"而不是"判定"，界面上也这么写。"""
    data = request.get_json(silent=True) or {}
    wid = data.get("id")
    excerpt = data.get("text")
    if not isinstance(excerpt, str):
        excerpt = ""
    excerpt = excerpt.strip()[:MAX_DIAGNOSE_TEXT_LEN]

    try:
        man = _works_load()
    except WorksStoreError:
        return jsonify({"ok": False, "error": "作品清单暂时不可用，已记录，请联系管理员"}), 503
    rec = man.get(wid) if isinstance(wid, str) else None
    if not isinstance(rec, dict):
        return jsonify({"ok": False, "error": "作品不存在"}), 404
    if not excerpt and not (rec.get("desc") or "").strip():
        return jsonify({"ok": False, "error": "这件作品还没有简介，也没有粘贴节选文本，无从判断。"
                                              "请粘贴一段作品的正文/代码片段再试。"}), 400

    settings = _ai_settings()
    if not settings["apiKey"]:
        return jsonify({"ok": False, "error": "服务器未配置 AI API Key（config/ai_config.json 或环境变量 AI_API_KEY）"}), 500
    try:
        prompt_tpl = WORKS_PROMPT_PATH.read_text(encoding="utf-8")
    except OSError as e:
        return jsonify({"ok": False, "error": f"读取诊断 System Prompt 失败：{e}"}), 500

    # 诊断带 enable_search，而并非所有模型都支持联网搜索：用户选了不支持的模型时，
    # DashScope 会静默忽略该参数，模型就凭记忆编出一句「未检索到相似作品」——
    # 这比报错更糟。所以这一路不参与用户自选，始终用服务器配置的 searchModel
    # （由管理员保证它支持联网）。
    picked = _catalog_entry(settings["searchModel"])

    limited = _ai_rate_check(session.get("user", "-"), picked["id"])   # 校验全通过才过闸（Q-0 硬红线）
    if limited:
        return limited
    g.ai_model = picked["id"]

    user_payload = "\n".join([
        "作品标题：" + rec["title"],
        "文件类型：" + rec["ext"] + "（注意：包内文件未提供，也无法提供）",
        "上传者填写的简介：" + (rec.get("desc") or "（无）"),
        "上传者粘贴的作品节选：" + (excerpt or "（无）"),
    ])
    payload = {
        "model": picked["id"],
        "temperature": 0,
        "messages": [
            {"role": "system", "content": prompt_tpl},
            {"role": "user", "content": user_payload},
        ],
        # DashScope 扩展参数（非 OpenAI 标准）：本项目手搓 JSON 请求体，直接顶层加字段
        "enable_search": True,
        "search_options": {"forced_search": True, "search_strategy": "turbo"},
    }
    content, err = _chat_completion(settings["baseUrl"], settings["apiKey"], payload, AI_DIAGNOSE_TIMEOUT)
    if err:
        return err
    _points_charge(session.get("user", "-"), picked["id"])
    parsed = extract_json(content)
    if not isinstance(parsed, dict):
        payload["messages"] = payload["messages"] + [
            {"role": "assistant", "content": (content or "")[:1500]},
            {"role": "user", "content": "上面的输出不是合法 JSON。请只重新输出一个完整、合法的 JSON 对象，除代码块标记外不要任何解释文字。"},
        ]
        content, err = _chat_completion(settings["baseUrl"], settings["apiKey"], payload, AI_DIAGNOSE_TIMEOUT)
        if err:
            return err
        parsed = extract_json(content)
    if not isinstance(parsed, dict):
        # 联网搜索的返回常常带前后说明文字，退化成纯文本也比直接报错有用
        parsed = {"risk": "unknown", "summary": (content or "").strip()[:1200], "evidence": [], "sources": []}

    diag = {
        "risk": parsed.get("risk") if parsed.get("risk") in ("low", "medium", "high", "unknown") else "unknown",
        "summary": str(parsed.get("summary") or "")[:1200],
        "evidence": [str(x)[:400] for x in (parsed.get("evidence") or [])][:8]
                    if isinstance(parsed.get("evidence"), list) else [],
        "sources": [str(x)[:300] for x in (parsed.get("sources") or [])][:8]
                   if isinstance(parsed.get("sources"), list) else [],
        "model": settings["searchModel"],
        "at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "by": session.get("user", "-"),
    }
    try:   # 诊断结果落清单，别人不用再跑一次；写失败不影响本次返回
        with _works_lock:
            man = _works_load()
            if isinstance(man.get(wid), dict):
                man[wid]["diagnosis"] = diag
                _works_save(man)
    except (WorksStoreError, OSError):
        app.logger.warning("作品诊断结果写入失败", exc_info=True)
    return jsonify({"ok": True, "diagnosis": diag})


# ============================================================
# 账户中心（/account）：额度 · 我的作品 · 使用记录 · 工具 · 模型设置
# ============================================================

# 只读用量日志尾部这么多字节：日志会一直长，开一次面板就全量扫盘迟早把自己扫死。
AI_USAGE_TAIL_BYTES = 256 * 1024


def _next_midnight_reset():
    """下一个本地 0 点（额度重置点）的 epoch 与剩余秒数。
    锚点取「今天正午」再加一天：直接给 0 点加 86400，在跨夏令时那天（23 或 25 小时）
    会正好跳错一天。tm_isdst=-1 交给 mktime 自行判断该日的夏令时标志。"""
    now = time.localtime()
    anchor = time.mktime((now.tm_year, now.tm_mon, now.tm_mday, 12, 0, 0, 0, 0, -1))
    nxt = time.localtime(anchor + 86400)
    epoch = int(time.mktime((nxt.tm_year, nxt.tm_mon, nxt.tm_mday, 0, 0, 0, 0, 0, -1)))
    return epoch, max(0, epoch - int(time.time()))


def _ai_usage_recent(username, limit=12):
    """用量日志尾部中「属于该用户」的最近若干条。
    别人的行在离开函数前就被过滤掉，绝不带进接口响应。"""
    try:
        if not AI_USAGE_LOG.exists():
            return []
        size = AI_USAGE_LOG.stat().st_size
        with AI_USAGE_LOG.open("rb") as f:
            if size > AI_USAGE_TAIL_BYTES:
                f.seek(size - AI_USAGE_TAIL_BYTES)
                f.readline()          # 丢掉可能被 seek 切开的半行
            raw = f.read().decode("utf-8", "replace")
    except OSError:
        app.logger.warning("AI 用量日志读取失败", exc_info=True)
        return []
    out = []
    for line in reversed(raw.splitlines()):
        parts = line.split("\t")
        if len(parts) < 6 or parts[1] != username:
            continue
        out.append({
            "at": parts[0], "endpoint": parts[2], "model": parts[3],
            "elapsed": parts[4], "status": parts[5],
        })
        if len(out) >= limit:
            break
    return out


def _account_snapshot(username):
    """当前用户的账户概览。

    点数余额刻意读**闸门自己结算出来的那份**（_ai_usage_snapshot → _points_state），
    不去统计持久日志：真正拦请求的就是那个数，面板若按日志算就会出现
    「显示还剩 3 点、点下去说点数不足」的自相矛盾。
    余额本身持久在 config/users.json 里（重启不丢）；只有"今日已扣/频控"是进程内的，
    这一点在界面上如实标注，不假装精确。"""
    now = time.time()
    with _ai_rate_lock:
        ts = [t for t in _ai_calls.get(username, []) if now - t < AI_RATE_WINDOW]
    # 窗口内已打满时，给出还要等多久才能再发（与 _ai_rate_check 同一套算法，保证口径一致）
    cooldown = 0
    if len(ts) >= AI_RATE_LIMIT and ts:
        cooldown = max(0, int(AI_RATE_WINDOW - (now - ts[0])) + 1)

    usage = _ai_usage_snapshot(username)
    reset_epoch, reset_in = _next_midnight_reset()
    settings = _ai_settings()

    works = {"count": 0, "bytes": 0, "quota_bytes": WORKS_QUOTA_BYTES, "store_ok": True}
    try:
        man = _works_load()
        mine = [r for r in man.values() if isinstance(r, dict) and r.get("owner") == username]
        works.update({"count": len(mine), "bytes": sum(r.get("size", 0) for r in mine)})
    except WorksStoreError:
        works["store_ok"] = False

    hist = {"count": 0, "keep_days": OPT_HIST_KEEP_DAYS, "keep_max": OPT_HIST_KEEP, "store_ok": True}
    try:
        hist["count"] = len(_load_opt_history().get(username, []))
    except (ValueError, OSError):
        hist["store_ok"] = False

    cards = load_portal_cards()
    tools = [{"name": c.get("name", ""), "path": c.get("path", ""),
              "enabled": bool(c.get("enabled")), "external": str(c.get("path", "")).startswith("http")}
             for c in cards if isinstance(c, dict)]

    return {
        "ok": True,
        "user": username,
        "quota": {
            "points": usage["points"],
            "plan": usage["plan"],
            "plan_label": usage["label"],
            "monthly_points": usage["monthly_points"],
            "daily_points": usage["daily_points"],
            "day_spent": usage["day_spent"],
            "rollover_cap": usage["rollover_cap"],
            "period": usage["period"],
            "grant_at": usage["grant_at"],
            "point_value_yuan": usage["point_value_yuan"],
            "reset_in": reset_in,
            "reset_at": time.strftime("%Y-%m-%d %H:%M", time.localtime(reset_epoch)),
            "cooldown": cooldown,
            "window": AI_RATE_WINDOW,
            "window_limit": AI_RATE_LIMIT,
            # 余额是持久的，但"今日已扣"和频控窗口是进程内的：界面上必须说清楚，
            # 否则用户会把重启后归零的今日数当成账本。
            "counters_volatile": True,
        },
        "global": {"used": usage["global_used"], "cap": usage["global_cap"]},
        "works": works,
        "history": hist,
        "model": {"chat": settings["model"], "search": settings["searchModel"],
                  "has_key": bool(settings["apiKey"])},
        "model_options": _model_options(username, settings),
        "tools": tools,
        "recent": _ai_usage_recent(username),
    }


@app.route("/account")
@login_required
def account():
    """账户中心主页（额度 / 作品 / 使用记录 / 工具 / 模型设置）"""
    return render_template("account.html", user=session.get("user"))


@app.route("/api/account")
@login_required
def api_account():
    """账户概览 JSON：悬停预览卡与 /account 页共用一份，避免两处算法漂移"""
    return jsonify(_account_snapshot(session.get("user", "-")))


@app.route("/api/account/model", methods=["POST"])
@login_required
def api_account_model():
    """保存该用户的模型选择（两个槽各选一个）。传空字符串＝该槽回到跟随服务器默认。

    服务端逐条复核，不信前端：前端已经把不具备视觉能力的模型挡在「解题」槽外，
    但直接 POST 就能绕过——而误选非视觉模型让解题静默失效，比报错难查得多。"""
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify({"ok": False, "error": "请求体需是 JSON 对象"}), 400
    unknown = set(body) - {"vision", "text"}
    if unknown:
        return jsonify({"ok": False, "error": "不支持的字段：" + "、".join(sorted(unknown))}), 400
    if not {"vision", "text"} & set(body):
        return jsonify({"ok": False, "error": "请至少指定一个槽位（vision 或 text）"}), 400

    username = session.get("user", "-")
    pref = _user_ai_prefs(username)
    index, _ = _model_index()
    picked = {}
    for kind in ("vision", "text"):
        if kind not in body:
            # 没提到的槽原样保留，且不复核旧值：管理员改过清单后旧 ID 可能已下线，
            # 为用户没碰的槽报「模型不在清单内」既莫名其妙，也让人以为保存失败。
            picked[kind] = pref.get(kind) or ""
            continue
        val = body.get(kind)
        if val is None:
            val = ""
        if not isinstance(val, str):
            return jsonify({"ok": False, "error": f"{kind} 需是模型 ID 字符串或空串"}), 400
        val = val.strip()
        if not val:
            picked[kind] = ""
            continue
        mdl = index.get(val)
        if mdl is None:
            return jsonify({"ok": False, "error": f"模型「{val}」不在清单内，请重新选择"}), 400
        if kind == "vision" and not mdl.get("vision"):
            return jsonify({"ok": False,
                            "error": f"「{mdl.get('name') or val}」不支持视觉理解，不能用于拍照/解题"}), 400
        picked[kind] = val

    try:
        _set_user_ai_prefs(username, picked["vision"], picked["text"])
    except (UserStoreError, OSError):
        app.logger.warning("模型选择保存失败", exc_info=True)
        return jsonify({"ok": False, "error": "保存失败，请稍后再试"}), 500
    return jsonify({"ok": True, "selected": {"vision": picked["vision"] or None,
                                             "text": picked["text"] or None},
                    "model_options": _model_options(username, _ai_settings())})


def _ssl_context():
    """自签 HTTPS 开关：环境变量 SSL_CERT + SSL_KEY 均指向存在的文件时返回 (cert, key)，
    否则 None（继续纯 HTTP）。用 Flask 自带 ssl_context，零新增依赖。缺文件只记日志不崩，
    避免证书路径写错导致服务起不来。"""
    cert = os.environ.get("SSL_CERT")
    key = os.environ.get("SSL_KEY")
    if not cert or not key:
        return None
    if not (os.path.exists(cert) and os.path.exists(key)):
        app.logger.warning("SSL_CERT/SSL_KEY 已设但文件不存在，回退 HTTP（cert=%s key=%s）", cert, key)
        return None
    return (cert, key)


# TLS 开关放在模块级：gunicorn 只 import app、不执行 __main__，
# 但 cookie 的 Secure 标记必须照样跟着「这次真的跑没跑 TLS」走。
_SSL_CONTEXT = _ssl_context()
if _SSL_CONTEXT:
    # 证书文件真的在、这次真的会起 TLS，才给会话 cookie 加 Secure。
    # 证书路径写错时 _ssl_context() 返回 None（回退 http），这里也就不会误开。
    app.config["SESSION_COOKIE_SECURE"] = True
    # 走 print 不走 logger：非 debug 下应用日志是 WARNING 级，这条 INFO 会看不见；
    # print 进 journalctl -u shuzhou-web，出问题时一眼能确认服务是不是真在跑 TLS。
    print("HTTPS 已启用（会话 cookie 标记为 Secure）：%s" % _SSL_CONTEXT[0], flush=True)

if __name__ == "__main__":
    # 本地默认 127.0.0.1:5000 + debug；生产部署用环境变量覆盖（见 deploy/server_setup.sh）。
    # 生产建议 gunicorn（deploy/enable_gunicorn.sh）：TLS 握手改在请求线程里做，
    # 半开连接不会再堵死整个 accept 循环。
    app.run(
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "5000")),
        debug=os.environ.get("FLASK_DEBUG", "0") == "1",
        ssl_context=_SSL_CONTEXT,
    )
