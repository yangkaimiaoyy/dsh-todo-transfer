# dsh-todo-transfer

A DeepSeek Harness (DSH) sidebar plugin: **todo management + cross-device file transfer**.

Adds a tab to the DSH right sidebar — manage today's todos on one side, exchange text, images, videos and files with your phone on the other. Fully adapted for iOS gestures and zoom prevention, so it works on an iPhone.

简体中文 | [English](./README.md)

---

## Features

| Todos | Transfer |
|---|---|
| ![Todo list](docs/screenshots/todo-list.jpg) | ![Transfer](docs/screenshots/transfer.jpg) |

### Todos

- **Segmented view**: overdue / today / this week / later, grouped automatically by due date
- **Swipe to complete**: iOS-style swipe gesture — drag past the threshold, release, done. Spring bounce and checkmark animation included
- **Swipe to undo**: completed items swipe right (orange zone) to restore
- **Completed collapse**: "Completed N" section at the bottom, tap to expand history
- **Quick scheduling**: today / tomorrow / weekend / custom date & time

### Transfer

- **Four content types**: text, images, videos, arbitrary files
- **Source grouping**: consecutive same-direction messages merge into one group, labeled "PC" or "Phone"
- **iMessage style**: own messages in blue aligned right, others in gray aligned left
- **Inline preview**: image thumbnails with fullscreen viewer, built-in video player
- **Paste upload**: Ctrl+V a screenshot or file directly on desktop
- **Upload progress**: filename, percentage, progress bar

### iOS adaptations

- **Zoom prevention**: inputs ≥16px + viewport lockdown + double-tap/pinch gesture interception
- **Gesture-safe**: no long-press system menu, no tap highlight — swipe gestures never break
- **Smooth swiping**: `touch-action: pan-y` lets vertical scroll pass through, horizontal handled in JS

---

## Quick start

### 1. Start the backend

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python server.py
```

Listens on `http://127.0.0.1:8450` by default. Database and uploaded files are created under `server/` automatically.

**Optional environment variables:**

| Variable | Default | Description |
|---|---|---|
| `TODO_HOST` | `127.0.0.1` | Bind address; set `0.0.0.0` for phone access |
| `TODO_PORT` | `8450` | Port |
| `TODO_DB` | `~/.local/share/todo-card/todo.db` | SQLite file path |
| `TODO_CORS_REGEX` | localhost + `*.ts.net` + private ranges | Allowed CORS origins |

### 2. Install the plugin

```bash
dsh plugin --profile web add <git url or local path of this repo>
```

Restart DSH. "Todo & Transfer" appears in the right sidebar's `＋` menu.

### 3. Point the plugin at your backend

Edit `~/.dsh/profiles/web/cordis.patch.yml`:

```yaml
- id: dsh-todo-transfer
  name: dsh-todo-transfer
  config:
    apiBase: https://my-host.example.com:8450
```

---

## Remote access (optional)

If the backend runs on a different machine, or you want phone access:

### Tailscale (recommended, required for phone access)

```bash
# Expose the backend to your tailnet
tailscale serve --bg --https=8450 http://127.0.0.1:8450
```

**How phone access works**: the plugin derives the backend URL by replacing the
current page's port with 8450. Opening `https://<node>.ts.net:8443` on a phone
derives `https://<node>.ts.net:8450` — same machine, naturally reachable.

**To override the derivation** (e.g. backend on another machine):

```yaml
- id: dsh-todo-transfer
  name: dsh-todo-transfer
  config:
    apiBase: https://backend-node.ts.net:8450
```

The default CORS rules already allow `*.ts.net` and `100.64.0.0/10`.

### LAN

```bash
TODO_HOST=0.0.0.0 python server.py
# apiBase: http://192.168.1.x:8450
```

---

## Configuration

| Field | Default | Description |
|---|---|---|
| `apiBase` | `http://127.0.0.1:8450` | Backend base URL |

---

## Backend API

The plugin calls these endpoints; you can also use them directly:

### Todos

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/tasks?view=next30\|today\|overdue\|done` | List tasks by view |
| `POST` | `/api/tasks` | Create (`title`, `due_at`, `priority`…) |
| `PATCH` | `/api/tasks/{id}` | Update fields |
| `POST` | `/api/tasks/{id}/complete` | Toggle done (idempotent — call again to restore) |
| `DELETE` | `/api/tasks/{id}` | Soft delete |
| `GET` | `/api/stats` | Open / done / overdue counts |

### Transfer

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/transfer/messages?limit=200` | Message list (ascending) |
| `POST` | `/api/transfer/text` | Send text (`{text, direction}`) |
| `POST` | `/api/transfer/upload` | Upload file (multipart: `file` + `direction`) |
| `GET` | `/api/transfer/file/{id}` | Download / preview |
| `DELETE` | `/api/transfer/messages/{id}` | Delete message |
| `POST` | `/api/transfer/zip` | Bundle selected files (body: `{ids: [...]}`, returns a zip stream, max 500 files) |
| `GET` | `/api/transfer/stats` | Message / file / byte counts |

`direction`: `up` = phone → computer, `down` = computer → phone.

---

## Project layout

```
dsh-todo-transfer/
├── package.json          DSH plugin manifest (dsh.bundle / dsh.client)
├── cordis.patch.yml      bundle patch (mount entry)
├── index.js              Host half: injects apiBase
├── client.js             Client half: React UI
├── icon.svg              plugin icon
├── locale/               i18n
├── docs/DETAIL.md        plugin-market detail page
└── server/               backend (Python + FastAPI)
    ├── server.py         main service + todo API + CORS
    ├── db.py             SQLite schema and CRUD
    ├── transfer_api.py   transfer routes
    ├── transfer_db.py    transfer storage
    └── requirements.txt
```

---

## Known limitations

- **The backend runs separately** — the plugin is frontend only, it does not embed a backend process
- **Browser-side settings are origin-bound**: DSH wallpaper, notification permission etc. live in the browser; changing the domain loses them (not specific to this plugin)
- **Files are not auto-cleaned**: transfers pile up in `server/transfer/`, clean it manually
- **No auth**: listens on `127.0.0.1` by default; add reverse-proxy auth before exposing publicly

---

## Development

```bash
# After editing client.js, reload the plugin
dsh plugin --profile web disable dsh-todo-transfer
dsh plugin --profile web enable dsh-todo-transfer

# Or just restart DSH
```

Client code carries a `rev` hash — edits change the hash, a browser refresh picks it up.

---

## License

MIT
