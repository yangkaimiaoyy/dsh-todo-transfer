#!/usr/bin/env python3
"""SQLite schema + 初始数据（单用户待办库）"""
import sqlite3, uuid, datetime, pathlib, os

DB = pathlib.Path(os.environ.get("TODO_DB", pathlib.Path.home() / ".local/share/todo-card/todo.db"))

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS tasks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  notes       TEXT,
  due_at      TEXT,
  priority    INTEGER DEFAULT 0,
  project     TEXT,
  tags        TEXT DEFAULT '[]',
  done        INTEGER DEFAULT 0,
  done_at     TEXT,
  deleted     INTEGER DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  version     INTEGER DEFAULT 1,
  changed_seq INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_seq ON tasks(changed_seq);
CREATE TABLE IF NOT EXISTS changes (
  seq     INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  op      TEXT NOT NULL,
  at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
"""

def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")

def connect():
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    c.executescript(SCHEMA)
    return c

def bump(c, task_id, op):
    cur = c.execute("INSERT INTO changes(task_id, op, at) VALUES (?,?,?)", (task_id, op, now()))
    return cur.lastrowid

def create(c, title, due=None, project=None, notes=None, priority=0, tags="[]", tid=None):
    tid = tid or str(uuid.uuid4())
    seq = bump(c, tid, "create")
    t = now()
    c.execute("""INSERT INTO tasks(id,title,notes,due_at,priority,project,tags,created_at,updated_at,changed_seq)
                 VALUES (?,?,?,?,?,?,?,?,?,?)""",
              (tid, title, notes, due, priority, project, tags, t, t, seq))
    return tid

SEED = [
    ("TB 线：10 篇待购询价（闲鱼代下）", "2026-12-09", "TB", "原 9 篇 + TB-086；预算 72–135 元", 5),
    ("H 线：复核 P021 / P027 / P043 / P106", "2026-12-10", "H", "两位评审用同一批材料复核，记载裁决及依据", 5),
    ("TB-067 经中大 Ovid 重取正文", "2026-12-12", "TB", "JSCR 2024, 10.1519/JSC.0000000000004926，非 OA", 3),
    ("H 线：补齐 Scopus / SPORTDiscus / CENTRAL / 知网导出", "2026-12-15", "H", "核验正式库", 3),
    ("TB 线：正文按《论证骨架》落笔", "2026-12-20", "TB", "数字以《写作清单》为准；投稿截止 2026-12-31", 3),
]

if __name__ == "__main__":
    c = connect()
    n = c.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
    if n == 0:
        for title, due, proj, notes, pri in SEED:
            create(c, title, f"{due}T09:00:00+0800", proj, notes, pri)
        c.commit()
        print(f"已导入 {len(SEED)} 条初始任务")
    else:
        print(f"库中已有 {n} 条任务，跳过导入")
    print("库:", DB)
