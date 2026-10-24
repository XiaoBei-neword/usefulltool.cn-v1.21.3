#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""deploy/probe_ai_models.py — 逐个探一把 config/ai_models.json 里的模型 ID 在当前 Key 上能不能用。

为什么需要它：阿里云会批量下线/改名模型（2026-10-10 一次下了 179 个），而下线的表现是
调用时报 model_not_found。清单里躺着一个用不了的模型，用户选了它就只会在解题时报错，
排查成本很高。这个脚本一次性把清单跑一遍，把结论打在屏幕上。

只发一句"ping"，每个模型几毛钱以内；不会打印 Key。

在服务器上执行（root，服务账号读得到 ai_config.json）：
    APP=$(systemctl show -p WorkingDirectory --value shuzhou-web)
    python3 "$APP/deploy/probe_ai_models.py"

可选参数：
    --only qwen3.8-max,qwen-flash   只探这几个
    --base-url URL --api-key KEY    覆盖配置文件里的取值（同样按环境变量优先）
脚本本身是只读的：不改任何配置文件，不重启服务。
"""
import json
import os
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.dirname(HERE)
MODELS_PATH = os.path.join(APP_DIR, "config", "ai_models.json")
CONF_PATH = os.path.join(APP_DIR, "config", "ai_config.json")
FALLBACK_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1"


def read_conf():
    cfg = {}
    try:
        with open(CONF_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        pass
    key = os.environ.get("AI_API_KEY") or cfg.get("apiKey") or ""
    base = (os.environ.get("AI_BASE_URL") or cfg.get("baseUrl") or FALLBACK_BASE).rstrip("/")
    return key, base


def read_catalog():
    try:
        with open(MODELS_PATH, encoding="utf-8") as f:
            return json.load(f).get("models", [])
    except (OSError, ValueError) as e:
        print("读不到模型清单 %s：%s" % (MODELS_PATH, e))
        return []


def probe(base, key, model_id):
    """发一次最小请求；返回 (可用?, 一行说明, 失败类别)。

    失败类别只用于最后一句总结：不同原因的处置完全相反——
    额度挡住的不该删（删了就等于永久放弃这两个模型），ID 下线的才必须删。"""
    payload = {
        "model": model_id,
        "max_tokens": 1,
        "messages": [{"role": "user",
                      # 带图模型也只用纯文本探：这里要判的是"这个 ID 存不存在、Key 有没有权限"
                      "content": "ping"}],
    }
    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read().decode("utf-8", "replace"))
        got = body.get("model") or model_id
        return True, "HTTP 200  回包 model=%s" % got, "ok"
    except urllib.error.HTTPError as e:
        full = e.read().decode("utf-8", "replace")
        # code 要从**未截断**的原文里解析：错误体常带 request id，300 字正好切断 JSON，
        # 之前因此把 code 报成 "-"，还顺着 403 误判成"鉴权失败"（实测踩过）。
        try:
            err = json.loads(full)
            code = (err.get("error") or {}).get("code") or err.get("code") or ""
        except ValueError:
            code = ""
        if "FreeTierOnly" in full or "AllocationQuota" in full:
            kind = "quota"
            note = ("  ← 模型 ID 是在的：账号开着「仅使用免费额度」且这个模型的免费额度已用尽。"
                    "控制台关掉该模式或充值后即可用，不是 Key 的问题，不用从清单里删")
        elif code == "model_not_found" or e.code == 404:
            kind = "gone"
            note = "  ← 这个 ID 在当前 Key 上不存在，建议从清单里删掉或改名"
        elif e.code in (401, 403):
            kind = "auth"
            note = "  ← 鉴权失败或该模型不在这把 Key 的开通范围，检查 Key"
        elif "vision" in full.lower() or "image" in full.lower():
            kind = "other"
            note = "  ← 像是能力不匹配（vision 标错？）"
        else:
            kind = "other"
            note = ""
        return False, "HTTP %s  code=%s  %s%s" % (e.code, code or "-", full[:300].replace("\n", " "), note), kind
    except Exception as e:  # 网络/超时/DNS，不让一个模型把整个探测打断
        return False, "探测异常：%s: %s" % (type(e).__name__, e), "net"


def main():
    args = sys.argv[1:]
    only = None
    base = key = None
    i = 0
    while i < len(args):
        if args[i] == "--only" and i + 1 < len(args):
            only = set(x.strip() for x in args[i + 1].split(",") if x.strip())
            i += 2
        elif args[i] == "--base-url" and i + 1 < len(args):
            base = args[i + 1]
            i += 2
        elif args[i] == "--api-key" and i + 1 < len(args):
            key = args[i + 1]
            i += 2
        else:
            print("未知参数：%s（可用：--only id1,id2 --base-url URL --api-key KEY）" % args[i])
            return 2

    ck, cbase = read_conf()
    key = key or ck
    base = (base or cbase).rstrip("/")
    if not key:
        print("没有 API Key：config/ai_config.json 里没有 apiKey，环境变量 AI_API_KEY 也没设。")
        return 1

    models = read_catalog()
    if only:
        models = [m for m in models if m.get("id") in only]
    if not models:
        print("清单为空（或 --only 没匹配到任何模型）。")
        return 1

    print("探测 %d 个模型  base=%s" % (len(models), base))
    print("-" * 78)
    ok, bad = 0, 0
    kinds = {}
    for m in models:
        mid = m.get("id") or ""
        if not mid:
            continue
        usable, line, kind = probe(base, key, mid)
        tag = "视觉" if m.get("vision") else "文本"
        ok, bad = ok + (1 if usable else 0), bad + (0 if usable else 1)
        if not usable:
            kinds[kind] = kinds.get(kind, 0) + 1
        print("%-4s [%s/%s档] %-28s %s" % ("OK" if usable else "FAIL", tag, m.get("tier", "?"), mid, line))
    print("-" * 78)
    print("可用 %d，不可用 %d" % (ok, bad))
    if kinds.get("gone") or kinds.get("auth") or kinds.get("other") or kinds.get("net"):
        print("提示：ID 不存在/鉴权/异常那几类才需要从 config/ai_models.json 删掉或改名"
              "（改完不用重启，清单每次请求都重读；要永久生效请改仓库里那份重新出包）。")
    if kinds.get("quota"):
        print("其中 %d 条只是被「仅使用免费额度」挡住：模型没下线、清单不用动，"
              "开通付费或充值后再跑一遍就该全绿。" % kinds["quota"])
    print("注意：本脚本只做纯文本探活，不验证多模态。vision=true 是否真能读图，仍要用一次真实拍照解题确认。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
