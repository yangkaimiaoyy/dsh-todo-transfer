#!/usr/bin/env python3
"""传输模块：FastAPI 路由"""
import os, pathlib, uuid, mimetypes, urllib.parse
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


@router.get("/stats")
def stats():
    c = T.connect()
    total = c.execute("SELECT COUNT(*) FROM messages WHERE deleted=0").fetchone()[0]
    files = c.execute("SELECT COUNT(*) FROM messages WHERE deleted=0 AND stored_name IS NOT NULL").fetchone()[0]
    size = c.execute("SELECT COALESCE(SUM(size),0) FROM messages WHERE deleted=0").fetchone()[0]
    return {"messages": total, "files": files, "bytes": size}
