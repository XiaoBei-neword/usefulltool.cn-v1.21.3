# -*- coding: utf-8 -*-
"""文件处理器（/filebox）：拖拽上传文件/文件夹 → 自动打包；单个压缩包 → 自动解压。

安全边界与全站一致：服务器从不执行、从不内联渲染用户文件。
- 所有下载一律 attachment + nosniff；
- 解压前先体检：条目数、解压后总量、压缩比、越界路径、符号链接、加密条目；
- 落盘路径逐段清洗，任何一段是 .. 直接拒收；
- 任务按账号隔离，下载/删除必须是本人；
- 历史保留 30 天，页面访问或上传时顺手清理（10 分钟节流）。
"""
from __future__ import annotations

import bz2
import gzip
import json
import lzma
import os
import re
import secrets
import shutil
import stat
import tarfile
import threading
import time
import zipfile
from functools import wraps
from pathlib import Path

from flask import (Blueprint, jsonify, redirect, render_template, request,
                   send_file, session, url_for)

BASE_DIR = Path(__file__).resolve().parent
ROOT = BASE_DIR / "data" / "filebox"
TMP = ROOT / ".tmp"

# 单文件 / 单次请求 / 每账号空间
MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_UPLOAD_BYTES = 200 * 1024 * 1024
QUOTA_BYTES = 300 * 1024 * 1024
MAX_FILES = 2000

# 解压体检
MAX_ENTRIES = 2000
MAX_EXTRACT_BYTES = 200 * 1024 * 1024
MAX_RATIO = 200

RETENTION_DAYS = 30
SWEEP_INTERVAL = 600

ARCHIVE_SUFFIXES = (".tar.gz", ".tar.bz2", ".tar.xz", ".tgz", ".tbz2", ".txz",
                    ".zip", ".tar", ".gz", ".bz2", ".xz")

JOB_RE = re.compile(r"^[0-9a-f]{16}$")
_LOCK = threading.Lock()
_SWEEP_MARK = ROOT / ".last_sweep"

bp = Blueprint("filebox", __name__)


class FileboxError(Exception):
    """可读的业务错误：文案直接回给页面。"""


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("user"):
            if request.path.startswith("/api/"):
                return jsonify({"ok": False, "error": "未登录，请先登录"}), 401
            return redirect(url_for("index"))
        return fn(*args, **kwargs)
    return wrapper


# ── 通用小工具 ────────────────────────────────────────────
def _fmt_size(n):
    n = float(n or 0)
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return ("%d %s" % (n, unit)) if unit == "B" else ("%.1f %s" % (n, unit))
        n /= 1024
    return "%.1f GB" % n


def _jobs_root():
    ROOT.mkdir(parents=True, exist_ok=True)
    return ROOT


def _job_dir(jid):
    if not JOB_RE.match(jid or ""):
        return None
    d = ROOT / jid
    return d if d.is_dir() else None


def _rel_parts(name):
    """把客户端给的相对路径拆成安全的段；任何可疑成分直接抛错。"""
    raw = name or ""
    if "\x00" in raw:
        raise FileboxError("文件名包含非法字符")
    raw = raw.replace("\\", "/")
    if raw.startswith("/") or re.match(r"^[A-Za-z]:", raw):
        raise FileboxError("不接受绝对路径：%s" % raw[:60])
    parts = []
    for p in raw.split("/"):
        if p in ("", "."):
            continue
        if p == "..":
            raise FileboxError("路径里含 ..，已拒收")
        if len(p) > 160:
            p = p[:160]
        parts.append(p)
    if not parts:
        raise FileboxError("文件名为空")
    if len("/".join(parts)) > 800:
        raise FileboxError("路径过长（超过 800 字符）")
    return parts


def _join_inside(base: Path, parts):
    target = base.joinpath(*parts)
    real_base = os.path.realpath(str(base))
    real = os.path.realpath(str(target))
    if real != real_base and not real.startswith(real_base + os.sep):
        raise FileboxError("路径越界，已拒收")
    return target


def _unique(target: Path):
    """同名文件不覆盖：a.txt → a (2).txt。"""
    if not target.exists():
        return target
    stem, suffix = target.stem, target.suffix
    for i in range(2, 10000):
        cand = target.with_name("%s (%d)%s" % (stem, i, suffix))
        if not cand.exists():
            return cand
    raise FileboxError("同名文件过多")


def _archive_suffix(name):
    low = (name or "").lower()
    for s in ARCHIVE_SUFFIXES:
        if low.endswith(s):
            return s
    return None


def _strip_suffix(name, suffix):
    return (name or "")[:-len(suffix)] if suffix and name.lower().endswith(suffix) else name


def _zip_name(info):
    """zip 里未打 UTF-8 标记的名字按 cp437 存的居多；国内包多半是 GBK，尽力还原。"""
    n = info.filename
    if not (info.flag_bits & 0x800):
        try:
            n = n.encode("cp437").decode("gbk")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    return n


class _Budget:
    def __init__(self, limit):
        self.left = limit

    def take(self, n):
        self.left -= n
        if self.left < 0:
            raise FileboxError("解压后体积超过 %d MB 上限，已中止" % (MAX_EXTRACT_BYTES // 1048576))


# ── 解压 ──────────────────────────────────────────────────
def _extract_zip(src: Path, dest: Path):
    budget = _Budget(MAX_EXTRACT_BYTES)
    count = 0
    with zipfile.ZipFile(src) as z:
        infos = z.infolist()
        if len(infos) > MAX_ENTRIES:
            raise FileboxError("压缩包内条目过多（%d > %d），已拒收" % (len(infos), MAX_ENTRIES))
        declared = sum(i.file_size for i in infos)
        if declared > MAX_EXTRACT_BYTES:
            raise FileboxError("压缩包声明的解压后体积过大（%d MB），已拒收" % (declared // 1048576))
        comp = sum(i.compress_size for i in infos) or 1
        if declared // comp > MAX_RATIO:
            raise FileboxError("压缩包压缩比异常（%d:1），疑似压缩炸弹，已拒收" % (declared // comp))
        for i in infos:
            if i.flag_bits & 0x1:
                raise FileboxError("压缩包带密码，本站不解密密包")
            name = _zip_name(i)
            if i.is_dir() or name.endswith("/"):
                continue
            if i.create_system == 3 and stat.S_ISLNK(i.external_attr >> 16):
                raise FileboxError("压缩包内含符号链接（%s），已拒收" % name[:60])
            parts = _rel_parts(name)
            if parts[0] == "__MACOSX" or parts[-1] in (".DS_Store",):
                continue
            target = _unique(_join_inside(dest, parts))
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                with z.open(i) as rf, target.open("xb") as out:
                    while True:
                        chunk = rf.read(64 * 1024)
                        if not chunk:
                            break
                        budget.take(len(chunk))
                        out.write(chunk)
            except RuntimeError as e:      # 加密但没打 flag 的畸形包
                raise FileboxError("压缩包读取失败（可能是加密包）：%s" % e)
            count += 1
    return count


def _extract_tar(src: Path, dest: Path):
    budget = _Budget(MAX_EXTRACT_BYTES)
    count = 0
    with tarfile.open(src, "r:*") as t:
        members = t.getmembers()
        if len(members) > MAX_ENTRIES:
            raise FileboxError("压缩包内条目过多（%d > %d），已拒收" % (len(members), MAX_ENTRIES))
        declared = sum(m.size for m in members if m.isfile())
        if declared > MAX_EXTRACT_BYTES:
            raise FileboxError("压缩包声明的解压后体积过大（%d MB），已拒收" % (declared // 1048576))
        for m in members:
            if m.isdir():
                continue
            if not m.isfile():
                raise FileboxError("压缩包内含链接或设备文件（%s），已拒收" % m.name[:60])
            parts = _rel_parts(m.name)
            if parts[0] == "__MACOSX" or parts[-1] in (".DS_Store",):
                continue
            target = _unique(_join_inside(dest, parts))
            target.parent.mkdir(parents=True, exist_ok=True)
            rf = t.extractfile(m)
            if rf is None:
                continue
            with rf, target.open("xb") as out:
                while True:
                    chunk = rf.read(64 * 1024)
                    if not chunk:
                        break
                    budget.take(len(chunk))
                    out.write(chunk)
            count += 1
    return count


def _extract_single(src: Path, dest: Path, suffix):
    opener = {".gz": gzip.open, ".bz2": bz2.open, ".xz": lzma.open}[suffix]
    budget = _Budget(MAX_EXTRACT_BYTES)
    inner = _strip_suffix(src.name, suffix) or "解压结果"
    parts = _rel_parts(inner)
    target = _join_inside(dest, parts)
    target.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with opener(src, "rb") as rf, target.open("wb") as out:
        while True:
            chunk = rf.read(64 * 1024)
            if not chunk:
                break
            budget.take(len(chunk))
            out.write(chunk)
        count = 1
    return count


def _extract(src: Path, dest: Path, suffix):
    dest.mkdir(parents=True, exist_ok=True)
    if suffix == ".zip":
        return _extract_zip(src, dest)
    if suffix in (".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tbz2", ".tar.xz", ".txz"):
        return _extract_tar(src, dest)
    return _extract_single(src, dest, suffix)


# ── 打包 ──────────────────────────────────────────────────
def _zip_tree(folder: Path, dest_zip: Path):
    """把解压出来的文件夹重新压成 zip（文件夹名作为顶层目录）。"""
    root_name = folder.name
    with zipfile.ZipFile(dest_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for p in sorted(folder.rglob("*")):
            if p.is_file():
                z.write(p, root_name + "/" + p.relative_to(folder).as_posix())


# ── 元数据 / 清理 ─────────────────────────────────────────
def _meta_path(job_dir: Path):
    return job_dir / "meta.json"


def _load_meta(jid):
    d = _job_dir(jid)
    if not d:
        return None
    try:
        m = json.loads(_meta_path(d).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return m if isinstance(m, dict) and m.get("id") == jid else None


def _save_meta(job_dir: Path, meta):
    tmp = _meta_path(job_dir).with_suffix(".tmp")
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, _meta_path(job_dir))


def _sweep(force=False):
    """清掉 30 天前的任务与 1 天前的半截临时目录；10 分钟节流。"""
    now = time.time()
    try:
        _jobs_root()
        if not force and _SWEEP_MARK.exists() and now - _SWEEP_MARK.stat().st_mtime < SWEEP_INTERVAL:
            return
        _SWEEP_MARK.touch()
        for d in ROOT.iterdir():
            if not d.is_dir():
                continue
            if d.name == ".tmp":
                for t in d.iterdir():
                    try:
                        if t.is_dir() and now - t.stat().st_mtime > 86400:
                            shutil.rmtree(t, ignore_errors=True)
                    except OSError:
                        pass
                continue
            if not JOB_RE.match(d.name):
                continue
            ts = 0.0
            try:
                m = json.loads(_meta_path(d).read_text(encoding="utf-8"))
                ts = float(m.get("created_ts") or 0)
            except (OSError, ValueError, TypeError):
                pass
            if not ts:
                try:
                    ts = d.stat().st_mtime
                except OSError:
                    continue
            if ts < now - RETENTION_DAYS * 86400:
                shutil.rmtree(d, ignore_errors=True)
    except OSError:
        pass


def _user_jobs(owner):
    items = []
    try:
        for d in ROOT.iterdir():
            if not d.is_dir() or not JOB_RE.match(d.name):
                continue
            try:
                m = json.loads(_meta_path(d).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(m, dict) and m.get("owner") == owner:
                items.append(m)
    except OSError:
        pass
    items.sort(key=lambda m: m.get("created_ts", 0), reverse=True)
    return items


def _summary(m):
    return {
        "id": m["id"], "kind": m.get("kind", "pack"), "title": m.get("title", ""),
        "out_name": m.get("out_name", ""), "total_files": m.get("total_files", 0),
        "source_bytes": m.get("source_bytes", 0), "stored_bytes": m.get("stored_bytes", 0),
        "created_at": m.get("created_at", ""), "created_ts": m.get("created_ts", 0),
        "preview": m.get("preview", []), "note": m.get("note", ""),
        "size_text": _fmt_size(m.get("source_bytes", 0)),
        "stored_text": _fmt_size(m.get("stored_bytes", 0)),
    }


def _send(path: Path, name):
    resp = send_file(path, as_attachment=True, download_name=name,
                     mimetype="application/octet-stream", conditional=True)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["Cache-Control"] = "private, no-store"
    return resp


# ── 页面与接口 ────────────────────────────────────────────
@bp.route("/filebox")
@login_required
def page():
    _sweep()
    return render_template(
        "filebox.html",
        max_file_mb=MAX_FILE_BYTES // 1048576,
        max_upload_mb=MAX_UPLOAD_BYTES // 1048576,
        quota_mb=QUOTA_BYTES // 1048576,
        retention_days=RETENTION_DAYS,
        max_files=MAX_FILES,
    )


@bp.route("/api/filebox/list")
@login_required
def api_list():
    _sweep()
    me = session.get("user")
    items = _user_jobs(me)
    used = sum(int(m.get("stored_bytes") or 0) for m in items)
    return jsonify({
        "ok": True,
        "items": [_summary(m) for m in items],
        "used_bytes": used, "quota_bytes": QUOTA_BYTES,
        "retention_days": RETENTION_DAYS,
        "max_file_bytes": MAX_FILE_BYTES, "max_upload_bytes": MAX_UPLOAD_BYTES,
    })


@bp.route("/api/filebox/upload", methods=["POST"])
@login_required
def api_upload():
    _sweep()
    me = session.get("user")
    parts = request.files.getlist("files")
    if not parts:
        return jsonify({"ok": False, "error": "没有收到文件"}), 400
    if len(parts) > MAX_FILES:
        return jsonify({"ok": False, "error": "一次最多 %d 个文件" % MAX_FILES}), 400
    cl = request.content_length or 0
    if cl > MAX_UPLOAD_BYTES:
        return jsonify({"ok": False, "error": "单次上传不能超过 %d MB" % (MAX_UPLOAD_BYTES // 1048576)}), 413

    with _LOCK:
        used = sum(int(m.get("stored_bytes") or 0) for m in _user_jobs(me))
    if used >= QUOTA_BYTES:
        return jsonify({"ok": False, "error": "你的文件空间（%d MB）已用满，请先删除历史记录"
                        % (QUOTA_BYTES // 1048576)}), 507

    jid = secrets.token_hex(8)
    job_dir = ROOT / jid
    in_dir = TMP / jid / "in"
    out_dir = job_dir / "out"
    written_total = 0
    saved = []          # [(abs_path, rel_parts, original_name)]
    try:
        in_dir.mkdir(parents=True, exist_ok=True)
        for f in parts:
            orig = (f.filename or "").replace("\\", "/").strip()
            if not orig:
                continue
            try:
                parts_rel = _rel_parts(orig)
            except FileboxError as e:
                raise FileboxError(str(e))
            target = _unique(_join_inside(in_dir, parts_rel))
            target.parent.mkdir(parents=True, exist_ok=True)
            size = 0
            with target.open("xb") as out:
                while True:
                    chunk = f.stream.read(64 * 1024)
                    if not chunk:
                        break
                    size += len(chunk)
                    written_total += len(chunk)
                    if size > MAX_FILE_BYTES:
                        raise FileboxError("单个文件不能超过 %d MB：%s"
                                           % (MAX_FILE_BYTES // 1048576, parts_rel[-1]))
                    if written_total > MAX_UPLOAD_BYTES:
                        raise FileboxError("单次上传总量超过 %d MB"
                                           % (MAX_UPLOAD_BYTES // 1048576))
                    out.write(chunk)
            if size == 0:
                target.unlink(missing_ok=True)
                raise FileboxError("文件是空的：%s" % parts_rel[-1])
            saved.append((target, parts_rel, orig))

        if not saved:
            raise FileboxError("没有收到有效文件")

        single = saved[0] if len(saved) == 1 else None
        suffix = _archive_suffix(single[2]) if single else None
        kind = "extract" if suffix else "pack"

        if kind == "extract":
            src = single[0]
            stem = (_strip_suffix(src.name, suffix) or "解压结果")[:120]
            dest = out_dir / stem
            count = _extract(src, dest, suffix)
            if count <= 0:
                raise FileboxError("压缩包里没有可解压的文件")
            files = [p for p in dest.rglob("*") if p.is_file()]
            stored = sum(p.stat().st_size for p in files)
            preview = [p.relative_to(dest).as_posix() for p in sorted(files)][:60]
            title = src.name
            out_name = stem + ".zip"
            note = "已解压为文件夹（%d 个文件）" % count
            meta = {
                "id": jid, "owner": me, "kind": "extract", "title": title,
                "folder": stem, "out_name": out_name,
                "total_files": count, "source_bytes": written_total,
                "stored_bytes": stored, "preview": preview, "note": note,
                "created_ts": time.time(),
                "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            }
        else:
            top = {p[0] for _, p, _ in saved}
            if len(top) == 1 and all(len(p) > 1 for _, p, _ in saved):
                base = next(iter(top))[:80]
            else:
                base = "文件包-" + time.strftime("%Y%m%d-%H%M%S")
            base = base.replace("/", "_") or "文件包"
            base = re.sub(r"[\x00-\x1f]", "", base).strip(". ") or "文件包"
            out_dir.mkdir(parents=True, exist_ok=True)
            zip_path = _unique(out_dir / (base + ".zip"))
            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                for abs_p, rel, _ in saved:
                    z.write(abs_p, "/".join(rel))
            stored = zip_path.stat().st_size
            preview = ["/".join(p) for _, p, _ in saved][:60]
            meta = {
                "id": jid, "owner": me, "kind": "pack", "title": base,
                "zip_name": zip_path.name, "out_name": base + ".zip",
                "total_files": len(saved), "source_bytes": written_total,
                "stored_bytes": stored, "preview": preview,
                "note": "已压缩为 1 个 zip（%d 个文件）" % len(saved),
                "created_ts": time.time(),
                "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            }

        job_dir.mkdir(parents=True, exist_ok=True)
        _save_meta(job_dir, meta)
        return jsonify({"ok": True, "item": _summary(meta)})
    except FileboxError as e:
        shutil.rmtree(job_dir, ignore_errors=True)
        return jsonify({"ok": False, "error": str(e)}), 400
    except (OSError, zipfile.BadZipFile, tarfile.TarError, EOFError, lzma.LZMAError) as e:
        shutil.rmtree(job_dir, ignore_errors=True)
        return jsonify({"ok": False, "error": "处理失败：%s" % (str(e)[:160] or type(e).__name__)}), 400
    finally:
        shutil.rmtree(TMP / jid, ignore_errors=True)


@bp.route("/api/filebox/<jid>/download")
@login_required
def api_download(jid):
    rec = _load_meta(jid)
    if not rec or rec.get("owner") != session.get("user"):
        return jsonify({"ok": False, "error": "文件不存在或无权访问"}), 404
    job_dir = ROOT / jid
    if rec.get("kind") == "extract":
        folder = job_dir / "out" / rec.get("folder", "")
        if not folder.is_dir():
            return jsonify({"ok": False, "error": "解压结果已丢失"}), 404
        TMP.mkdir(parents=True, exist_ok=True)
        tmp_zip = TMP / ("%s-%s.zip" % (jid, secrets.token_hex(4)))
        try:
            _zip_tree(folder, tmp_zip)
        except OSError as e:
            tmp_zip.unlink(missing_ok=True)
            return jsonify({"ok": False, "error": "打包失败：%s" % e}), 500
        resp = _send(tmp_zip, rec.get("out_name") or (folder.name + ".zip"))
        resp.call_on_close(lambda: tmp_zip.unlink(missing_ok=True))
        return resp
    zpath = job_dir / "out" / rec.get("zip_name", "")
    if not zpath.is_file():
        return jsonify({"ok": False, "error": "压缩包已丢失"}), 404
    return _send(zpath, rec.get("out_name") or zpath.name)


@bp.route("/api/filebox/<jid>/file")
@login_required
def api_file(jid):
    rec = _load_meta(jid)
    if not rec or rec.get("owner") != session.get("user") or rec.get("kind") != "extract":
        return jsonify({"ok": False, "error": "文件不存在或无权访问"}), 404
    try:
        parts = _rel_parts(request.args.get("p", ""))
    except FileboxError:
        return jsonify({"ok": False, "error": "路径非法"}), 400
    base = ROOT / jid / "out" / rec.get("folder", "")
    try:
        target = _join_inside(base, parts)
    except FileboxError:
        return jsonify({"ok": False, "error": "路径非法"}), 400
    if not target.is_file():
        return jsonify({"ok": False, "error": "文件不存在"}), 404
    return _send(target, parts[-1])


@bp.route("/api/filebox/<jid>", methods=["DELETE"])
@login_required
def api_delete(jid):
    rec = _load_meta(jid)
    if not rec or rec.get("owner") != session.get("user"):
        return jsonify({"ok": False, "error": "文件不存在或无权访问"}), 404
    shutil.rmtree(ROOT / jid, ignore_errors=True)
    return jsonify({"ok": True})
