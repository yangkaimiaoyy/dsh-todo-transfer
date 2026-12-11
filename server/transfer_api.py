#!/usr/bin/env python3
"""传输模块：FastAPI 路由"""
import os, pathlib, uuid, mimetypes, urllib.parse, io, zipfile, re
from fastapi import APIRouter, Request, HTTPException, UploadFile, File, Form
from fastapi.responses import JSONResponse, FileResponse, StreamingResponse

import transfer_db as T

router = APIRouter(prefix="/api/transfer", tags=["transfer"])


def pub(m):
    """对外序列化：不暴露磁盘真实路径"""
    d = {
        "id": m["id"],
        "direction": m["direction"],
        "kind": m["kind"],
        "body": m["body"],
        "fileName": m["file_name"],
        "mime": m["mime"],
        "size": m["size"],
        "createdAt": m["created_at"],
        "readAt": m["read_at"],
    }
    if m["stored_name"]:
        d["url"] = f"/api/transfer/file/{m['id']}"
    return d


@router.get("/messages")
def list_messages(limit: int = 200, before: str | None = None):
    rows = T.list_messages(limit=min(limit, 500), before=before)
    return JSONResponse([pub(m) for m in rows])


@router.post("/text")
async def send_text(req: Request):
    body = await req.json()
    text = (body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "text required")
    direction = body.get("direction") or "down"
    if direction not in ("up", "down"):
        raise HTTPException(400, "bad direction")
    mid = T.add_message(direction, "text", body=text)
    return {"id": mid, "ok": True}


@router.post("/upload")
async def upload(direction: str = Form("up"), file: UploadFile = File(...)):
    if direction not in ("up", "down"):
        raise HTTPException(400, "bad direction")

    orig = file.filename or "unnamed"
    size = 0
    uid = uuid.uuid4().hex[:12]
    safe = orig.replace("/", "_").replace("\\", "_")
    stored = f"{uid}-{safe}"
    dest = T.FILES / stored

    with open(dest, "wb") as f:
        while True:
            chunk = await file.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)
            size += len(chunk)

    if size == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(400, "empty file")

    mime = file.content_type or mimetypes.guess_type(orig)[0] or "application/octet-stream"
    kind = T.kind_of(mime, orig)
    mid = T.add_message(direction, kind, file_name=orig, stored_name=stored,
                        mime=mime, size=size)
    return {"id": mid, "ok": True, "kind": kind, "size": size}


@router.get("/file/{mid}")
def get_file(mid: str):
    m = T.get_message(mid)
    if not m or m["deleted"]:
        raise HTTPException(404, "not found")
    p = T.path_of(mid)
    if not p:
        raise HTTPException(404, "file gone")
    fn = m["file_name"] or p.name
    disp = "inline" if m["kind"] in ("image", "video") else "attachment"
    quoted = urllib.parse.quote(fn)
    headers = {
        "Content-Disposition": f"{disp}; filename*=UTF-8''{quoted}",
        "Cache-Control": "private, max-age=86400",
    }
    return FileResponse(p, media_type=m["mime"] or "application/octet-stream",
                        headers=headers)


@router.delete("/messages/{mid}")
def del_message(mid: str):
    if not T.get_message(mid):
        raise HTTPException(404, "not found")
    T.delete_message(mid)
    return {"ok": True}


@router.post("/zip")
async def make_zip(req: Request):
    """把选中的消息文件打包成一个 zip，一次流式下载。

    请求体: {"ids": ["<msg-id>", ...]}
    返回:   application/zip 流

    为什么这么做：浏览器限制连续的程序化下载（Chrome 会静默拦截第 2 个以后的
    同源下载），逐个下载既慢又不可靠。一次 zip 只有一个 HTTP 响应，不受限速，
    还能拿到真实的 Content-Length 做进度条。
    """
    try:
        body = await req.json()
    except Exception:
        raise HTTPException(400, "invalid json")
    ids = body.get("ids") or []
    if not isinstance(ids, list) or not ids:
        raise HTTPException(400, "ids required")
    if len(ids) > 500:
        raise HTTPException(413, "too many files (max 500)")

    # 收集实际存在的文件
    entries = []
    for mid in ids:
        m = T.get_message(str(mid))
        if not m or m["deleted"] or not m["stored_name"]:
            continue
        p = T.path_of(m["id"])
        if p and p.exists():
            entries.append((m, p))
    if not entries:
        raise HTTPException(404, "no files to zip")

    # 内存打包（单次上限 512MB 未压缩，超了浏览器本来也下不动）
    buf = io.BytesIO()
    used = set()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for m, path in entries:
            name = m["file_name"] or path.name
            # 去重：同名加 -1 -2 后缀
            base, dot, ext = name.rpartition(".")
            if not dot:
                base, ext = name, ""
            candidate = name
            n = 1
            while candidate in used:
                candidate = f"{base}-{n}{'.' + ext if ext else ''}"
                n += 1
            used.add(candidate)
            zf.write(path, arcname=candidate)

    data = buf.getvalue()
    # 文件名带时间戳，避免覆盖
    from datetime import datetime
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    fn = f"transfer-{stamp}-{len(entries)}files.zip"
    quoted = urllib.parse.quote(fn)
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/zip",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quoted}",
            "Content-Length": str(len(data)),
            "Cache-Control": "no-store",
        },
    )


@router.get("/stats")
def stats():
    c = T.connect()
    total = c.execute("SELECT COUNT(*) FROM messages WHERE deleted=0").fetchone()[0]
    files = c.execute("SELECT COUNT(*) FROM messages WHERE deleted=0 AND stored_name IS NOT NULL").fetchone()[0]
    size = c.execute("SELECT COALESCE(SUM(size),0) FROM messages WHERE deleted=0").fetchone()[0]
    return {"messages": total, "files": files, "bytes": size}
