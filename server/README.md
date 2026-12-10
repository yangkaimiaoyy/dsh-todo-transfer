# dsh-todo-transfer 后端

FastAPI + SQLite，提供待办与文件传输 API。无外部数据库依赖。

## 启动

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

默认 `http://127.0.0.1:8450`。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `TODO_HOST` | `127.0.0.1` | 监听地址 |
| `TODO_PORT` | `8450` | 端口 |
| `TODO_DB` | `~/.local/share/todo-card/todo.db` | SQLite 路径 |
| `TODO_CORS_REGEX` | 见 server.py | 跨域白名单正则 |

## 数据

- 数据库：`TODO_DB` 指向的 SQLite 文件
- 上传文件：与数据库同级的 `transfer/` 目录

两个目录都在 `.gitignore` 里，不会被提交。

## 作为系统服务

Ubuntu 示例，`~/.config/systemd/user/todo-api.service`：

```ini
[Unit]
Description=Todo and transfer API
After=network-online.target

[Service]
Type=simple
WorkingDirectory=%h/path/to/dsh-todo-transfer/server
ExecStart=%h/path/to/dsh-todo-transfer/server/.venv/bin/python server.py
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now todo-api.service
```

## API

见主 README 的「后端 API」章节。
