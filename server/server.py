#!/usr/bin/env python3
"""待办服务：localhost HTTP API + 手机 PWA（tailnet 可达）"""
import datetime, json, os, pathlib, uuid
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
import uvicorn

import db as dbm
import transfer_api

app = FastAPI(title="todo-card")
app.include_router(transfer_api.router)

# CORS：允许 DSH 页面跨端口访问本服务。
# 默认放行本机与所有 *.ts.net（Tailscale MagicDNS），可用环境变量覆盖：
#   TODO_CORS_REGEX='^https?://(my-host\.example\.com)(:\d+)?$'
_DEFAULT_CORS = (
    r"^https?://("
    r"localhost|127\.0\.0\.1|0\.0\.0\.0"
    r"|[\w-]+\.ts\.net"            # Tailscale MagicDNS
    r"|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+"
    r"|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+"   # CGNAT / tailnet IPv4
    r")(:\d+)?$"
)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=os.environ.get("TODO_CORS_REGEX", _DEFAULT_CORS),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)
DB = dbm.DB

def conn():
    return dbm.connect()

def row2dict(r):
    d = dict(r)
    d["done"] = bool(d["done"]); d["deleted"] = bool(d["deleted"])
    try: d["tags"] = json.loads(d["tags"] or "[]")
    except Exception: d["tags"] = []
    return d

def today():
    return datetime.date.today()

def view_filter(view):
    t = today()
    base = "deleted=0 AND done=0"
    if view == "overdue":
        return base + " AND due_at IS NOT NULL AND substr(due_at,1,10) < ?", [t.isoformat()]
    if view == "today":
        return base + " AND due_at IS NOT NULL AND substr(due_at,1,10) <= ?", [t.isoformat()]
    if view == "next7":
        end = (t + datetime.timedelta(days=7)).isoformat()
        return base + " AND due_at IS NOT NULL AND substr(due_at,1,10) <= ?", [end]
    if view == "next30":
        end = (t + datetime.timedelta(days=30)).isoformat()
        return base + " AND (due_at IS NULL OR substr(due_at,1,10) <= ?)", [end]
    if view == "done":
        return "deleted=0 AND done=1", []
    return base, []

@app.get("/api/tasks")
def list_tasks(view: str = "today"):
    where, args = view_filter(view)
    c = conn()
    rows = c.execute(f"SELECT * FROM tasks WHERE {where} ORDER BY (due_at IS NULL), due_at, priority DESC", args).fetchall()
    return JSONResponse([row2dict(r) for r in rows])

@app.get("/api/stats")
def stats():
    c = conn()
    total = c.execute("SELECT COUNT(*) FROM tasks WHERE deleted=0 AND done=0").fetchone()[0]
    done = c.execute("SELECT COUNT(*) FROM tasks WHERE deleted=0 AND done=1").fetchone()[0]
    overdue = c.execute("SELECT COUNT(*) FROM tasks WHERE deleted=0 AND done=0 AND due_at IS NOT NULL AND substr(due_at,1,10) < ?",
                        (today().isoformat(),)).fetchone()[0]
    return {"open": total, "done": done, "overdue": overdue}

@app.get("/api/sync")
def sync(since: int = 0):
    c = conn()
    rows = c.execute("SELECT * FROM tasks WHERE changed_seq > ? ORDER BY changed_seq", (since,)).fetchall()
    cur = c.execute("SELECT COALESCE(MAX(seq),0) FROM changes").fetchone()[0]
    return {"cursor": cur, "tasks": [row2dict(r) for r in rows]}

@app.post("/api/tasks")
async def create_task(req: Request):
    body = await req.json()
    if not body.get("title"): raise HTTPException(400, "title required")
    c = conn()
    tid = dbm.create(c, body["title"], body.get("due_at"), body.get("project"),
                     body.get("notes"), int(body.get("priority") or 0),
                     json.dumps(body.get("tags") or [], ensure_ascii=False),
                     body.get("id"))
    c.commit()
    return {"id": tid}

@app.patch("/api/tasks/{tid}")
async def patch_task(tid: str, req: Request):
    body = await req.json()
    c = conn()
    row = c.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    if not row: raise HTTPException(404, "no such task")
    fields, vals = [], []
    for k in ("title", "notes", "due_at", "priority", "project"):
        if k in body: fields.append(f"{k}=?"); vals.append(body[k])
    if not fields: return {"ok": True}
    seq = dbm.bump(c, tid, "update")
    fields += ["updated_at=?", "version=version+1", "changed_seq=?"]
    vals += [dbm.now(), seq, tid]
    c.execute(f"UPDATE tasks SET {', '.join(fields)} WHERE id=?", vals)
    c.commit()
    return {"ok": True, "seq": seq}

@app.post("/api/tasks/{tid}/complete")
def complete_task(tid: str):
    c = conn()
    row = c.execute("SELECT done FROM tasks WHERE id=?", (tid,)).fetchone()
    if not row: raise HTTPException(404, "no such task")
    new = 0 if row["done"] else 1
    seq = dbm.bump(c, tid, "complete")
    c.execute("UPDATE tasks SET done=?, done_at=?, updated_at=?, version=version+1, changed_seq=? WHERE id=?",
              (new, dbm.now() if new else None, dbm.now(), seq, tid))
    c.commit()
    return {"ok": True, "done": bool(new)}

@app.delete("/api/tasks/{tid}")
def delete_task(tid: str):
    c = conn()
    seq = dbm.bump(c, tid, "delete")
    c.execute("UPDATE tasks SET deleted=1, updated_at=?, version=version+1, changed_seq=? WHERE id=?",
              (dbm.now(), seq, tid))
    c.commit()
    return {"ok": True}

@app.get("/api/health")
def health():
    c = conn()
    n = c.execute("SELECT COUNT(*) FROM tasks WHERE deleted=0").fetchone()[0]
    cur = c.execute("SELECT COALESCE(MAX(seq),0) FROM changes").fetchone()[0]
    return {"ok": True, "tasks": n, "cursor": cur, "db": str(DB),
            "db_mb": round(DB.stat().st_size / 1048576, 2) if DB.exists() else 0}

PWA = (pathlib.Path(__file__).parent / "ui" / "index.html")

@app.get("/", response_class=HTMLResponse)
def index():
    if PWA.exists():
        return PWA.read_text()
    return "<h1>待办服务在跑</h1><p>手机版界面还没生成。</p>"

if __name__ == "__main__":
    uvicorn.run(app, host=os.environ.get("TODO_HOST", "127.0.0.1"),
                port=int(os.environ.get("TODO_PORT", "8450")), log_level="warning")
