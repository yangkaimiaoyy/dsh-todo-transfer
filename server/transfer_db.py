#!/usr/bin/env python3
"""传输模块：消息 + 附件的 SQLite 存储"""
import datetime, pathlib, sqlite3, uuid, os, json

BASE = pathlib.Path(os.environ.get("TODO_HOME", pathlib.Path.home() / ".local/share/todo-card"))
FILES = BASE / "transfer"
DB = BASE / "todo.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
  id          TEXT PRIMARY KEY,
  direction   TEXT NOT NULL,          -- 'up' 手机→电脑 / 'down' 电脑→手机
  kind        TEXT NOT NULL,          -- 'text' | 'file' | 'image' | 'video'
  body        TEXT,                   -- 文字内容
  file_name   TEXT,                   -- 原始文件名
  stored_name TEXT,                   -- 磁盘上的文件名（uuid 前缀避免冲突）
  mime        TEXT,
  size        INTEGER DEFAULT 0,
  created_at  TEXT NOT NULL,
  read_at     TEXT,
  deleted     INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_msg_created ON messages(created_at DESC);
"""

def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")

def connect():
    BASE.mkdir(parents=True, exist_ok=True)
    FILES.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    c.executescript(SCHEMA)
    return c

def kind_of(mime: str, name: str) -> str:
    m = (mime or "").lower()
    n = (name or "").lower()
    if m.startswith("image/") or n.endswith((".jpg",".jpeg",".png",".gif",".webp",".heic",".bmp")):
        return "image"
    if m.startswith("video/") or n.endswith((".mp4",".mov",".m4v",".webm",".avi",".mkv")):
        return "video"
    return "file"

def add_message(direction, kind, body=None, file_name=None, stored_name=None,
                mime=None, size=0):
    c = connect()
    mid = str(uuid.uuid4())
    c.execute("""INSERT INTO messages(id,direction,kind,body,file_name,stored_name,mime,size,created_at)
                 VALUES (?,?,?,?,?,?,?,?,?)""",
              (mid, direction, kind, body, file_name, stored_name, mime, size, now()))
    c.commit()
    return mid

def list_messages(limit=200, before=None):
    c = connect()
    if before:
        rows = c.execute("""SELECT * FROM messages WHERE deleted=0 AND created_at < ?
                            ORDER BY created_at DESC LIMIT ?""", (before, limit)).fetchall()
    else:
        rows = c.execute("""SELECT * FROM messages WHERE deleted=0
                            ORDER BY created_at DESC LIMIT ?""", (limit,)).fetchall()
    return [dict(r) for r in reversed(rows)]

def get_message(mid):
    c = connect()
    r = c.execute("SELECT * FROM messages WHERE id=?", (mid,)).fetchone()
    return dict(r) if r else None

def delete_message(mid):
    c = connect()
    r = c.execute("SELECT stored_name FROM messages WHERE id=?", (mid,)).fetchone()
    if r and r["stored_name"]:
        p = FILES / r["stored_name"]
        if p.exists():
            p.unlink()
    c.execute("UPDATE messages SET deleted=1 WHERE id=?", (mid,))
    c.commit()

def path_of(mid):
    m = get_message(mid)
    if not m or not m["stored_name"]:
        return None
    p = FILES / m["stored_name"]
    return p if p.exists() else None

if __name__ == "__main__":
    c = connect()
    print(f"库: {DB}")
    print(f"文件目录: {FILES}")
    print(f"消息数: {c.execute('SELECT COUNT(*) FROM messages WHERE deleted=0').fetchone()[0]}")
