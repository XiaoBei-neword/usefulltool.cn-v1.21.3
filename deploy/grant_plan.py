#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""deploy/grant_plan.py — 给某个账号设点数套餐（人工开通的那一步）。

为什么用脚本而不是手改 config/users.json：那份文件是原子写 + 权限 0600 + 带锁的，
手改很容易踩到"改坏 JSON → 全站登录 500"，而且手改不会走同一套结算口径。
本脚本直接复用 app.py 里的读写函数，写进去的形状和线上一模一样。

在服务器上执行（root）：
    APP=$(systemctl show -p WorkingDirectory --value shuzhou-web)

    python3 "$APP/deploy/grant_plan.py" --list              # 看现在谁是什么档
    python3 "$APP/deploy/grant_plan.py" zhangsan pro        # 开通 Pro
    python3 "$APP/deploy/grant_plan.py" zhangsan --unset    # 退回免费档

只动 quota.plan，不碰密码哈希、不碰模型选择、不碰余额数字
（余额由 app 在下一次调用时按新档位自动结算发放）。
"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.dirname(HERE)
sys.path.insert(0, APP_DIR)
sys.dont_write_bytecode = True

import app as m  # noqa: E402


def show_all():
    plans, _, _ = m._pricing()
    users = m._load_users()
    print("%-24s %-8s %10s %10s" % ("用户名", "套餐", "余额(点)", "今日已扣"))
    print("-" * 58)
    for u in sorted(users, key=lambda x: str(x.get("username", ""))):
        name = u.get("username") or "?"
        st = m._points_state(name)
        print("%-24s %-8s %10s %10s" % (name, st["plan"], st["points"], st["day_spent"]))
    print("-" * 58)
    print("可用套餐：" + "、".join("%s(%s)" % (k, v["label"]) for k, v in plans.items()))


def set_plan(username, plan):
    plans, _, _ = m._pricing()
    if plan not in plans:
        print("没有这个套餐：%s。可用：%s" % (plan, "、".join(sorted(plans))))
        return 2
    with m._users_lock:
        users = m._load_users()
        hit = next((u for u in users if isinstance(u, dict) and u.get("username") == username), None)
        if hit is None:
            print("账号不存在：%s（用户名要和管理员看到的登录名一字不差）" % username)
            return 3
        q = hit.get("quota") if isinstance(hit.get("quota"), dict) else {}
        before = q.get("plan") or "free"
        new_ent, old_ent = plans[plan], plans.get(before) or plans["free"]
        q["plan"] = plan
        # 升级要立刻到账：月中花钱买 Pro 却等到下月 1 号才有额度，是必然被投诉的体验。
        # 只补差价（新档月发 - 旧档月发），且尊重新档的滚存封顶；降级/平级不补。
        if new_ent["price_yuan"] > old_ent["price_yuan"]:
            month, today = time.strftime("%Y-%m"), time.strftime("%Y-%m-%d")
            points, _spent = m._settle(q, old_ent, month, today)
            delta = max(0.0, new_ent["monthly_points"] - old_ent["monthly_points"])
            q["points"] = round(min(points + delta, new_ent["rollover_cap"]), 2)
            q["period"] = month
            print("[补点] 升级补发 %s 点（%s → %s 的月发差额）" % (delta, old_ent["label"], new_ent["label"]))
        hit["quota"] = q
        m._save_users(users)
    st = m._points_state(username)
    print("[OK] %s：%s → %s；当前余额 %s 点，每月按 %s 点发放（滚存封顶 %s 点）"
          % (username, before, plan, st["points"], st["monthly_points"], st["rollover_cap"]))
    return 0


def main():
    args = sys.argv[1:]
    if not args or args[0] in ("--list", "-l"):
        show_all()
        return 0
    if args[0].startswith("-"):
        print(__doc__)
        return 2
    username = args[0]
    if len(args) > 1 and args[1] == "--unset":
        return set_plan(username, "free")
    if len(args) < 2:
        print("用法: grant_plan.py <用户名> <套餐>  |  <用户名> --unset  |  --list")
        return 2
    return set_plan(username, args[1].strip().lower())


if __name__ == "__main__":
    sys.exit(main())
