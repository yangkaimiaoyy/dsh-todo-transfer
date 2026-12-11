# dsh-todo-transfer

DSH（DeepSeek Harness）侧边栏插件：**待办管理 + 设备间文件互传**。

在 DSH 右侧边栏开一个标签页，左侧管今日待办，右侧与手机互传文字、图片、视频、文件。
针对 iOS 做了手势与防缩放优化，可以在 iPhone 上正常使用。

[English](./README.en.md) | 简体中文

---

## 功能

| 待办 | 传输 |
|---|---|
| ![待办列表](docs/screenshots/todo-list.jpg) | ![传输对话](docs/screenshots/transfer.jpg) |

### 待办

- **分段视图**：逾期 / 今天 / 本周 / 以后，按截止日期自动分组
- **右滑完成**：iOS 风格滑动手势，拖过阈值松手即完成，带弹簧回弹与勾选动画
- **右滑取消**：已完成条目右滑（橙色区）可恢复到待办
- **已完成折叠**：列表底部有「已完成 N」折叠区，点开查看历史
- **快捷设期**：今天 / 明天 / 本周末 / 自定义日期时间

### 传输

- **四类内容**：文字、图片、视频、任意文件
- **来源分组**：连续同方向的消息合并成一组，组首标注「电脑」或「手机」
- **iMessage 风格**：我方蓝底白字右对齐，对方灰底左对齐
- **在线预览**：图片内嵌缩略图可点击放大，视频内嵌播放器
- **粘贴上传**：电脑端直接 Ctrl+V 粘贴截图或文件
- **上传进度**：显示文件名、百分比、进度条

### iOS 优化

- **防自动放大**：输入框 ≥16px + viewport 禁缩放 + 双击/捏合手势拦截
- **手势不被打断**：长按不弹系统菜单，去除点击蓝色高亮
- **右滑流畅**：`touch-action: pan-y` 允许纵向滚动，横向由 JS 接管

---

## 快速开始

### 1. 启动后端

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python server.py
```

默认监听 `http://127.0.0.1:8450`。数据库和上传文件都在 `server/` 目录下自动创建。

**可选环境变量：**

| 变量 | 默认 | 说明 |
|---|---|---|
| `TODO_HOST` | `127.0.0.1` | 监听地址，要让手机访问设 `0.0.0.0` |
| `TODO_PORT` | `8450` | 监听端口 |
| `TODO_DB` | `~/.local/share/todo-card/todo.db` | SQLite 文件路径 |
| `TODO_CORS_REGEX` | 本机 + `*.ts.net` + 内网段 | 允许的跨域来源正则 |

### 2. 安装插件

```bash
dsh plugin --profile web add <本仓库的 git 地址或本地路径>
```

安装后重启 DSH。右侧边栏的 `＋` 按钮里会出现「待办与传输」。

### 3. 配置后端地址（后端不在默认位置时）

编辑 `~/.dsh/profiles/web/cordis.patch.yml`：

```yaml
- id: dsh-todo-transfer
  name: dsh-todo-transfer
  config:
    apiBase: https://my-host.example.com:8450
```

---

## 远程访问（可选）

如果后端不在 DSH 同一台机器，或想从手机访问：

### Tailscale（推荐，手机访问必需）

```bash
# 后端发布到 tailnet
tailscale serve --bg --https=8450 http://127.0.0.1:8450
```

**手机访问原理**：插件默认把当前页面域名的端口换成 8450 作为后端地址。
手机打开 `https://<节点>.ts.net:8443` 时，自动推导出
`https://<节点>.ts.net:8450` —— 同一台机器，天然可达。

**如果不想用默认推导**（比如后端在另一台机器），显式配置：

```yaml
- id: dsh-todo-transfer
  name: dsh-todo-transfer
  config:
    apiBase: https://backend-node.ts.net:8450
```

默认 CORS 规则已放行 `*.ts.net` 与 `100.64.0.0/10`，无需额外配置。

### 局域网

```bash
TODO_HOST=0.0.0.0 python server.py
# apiBase: http://192.168.1.x:8450
```

---

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `apiBase` | `http://127.0.0.1:8450` | 后端基础地址 |

---

## 后端 API

插件调用以下端点，也可以直接当 API 用：

### 待办

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/tasks?view=next30\|today\|overdue\|done` | 按视图列出任务 |
| `POST` | `/api/tasks` | 新建（`title`、`due_at`、`priority`…） |
| `PATCH` | `/api/tasks/{id}` | 修改字段 |
| `POST` | `/api/tasks/{id}/complete` | 切换完成状态（幂等，再调一次即恢复） |
| `DELETE` | `/api/tasks/{id}` | 软删除 |
| `GET` | `/api/stats` | 未完成 / 已完成 / 逾期计数 |

### 传输

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/transfer/messages?limit=200` | 消息列表（按时间升序） |
| `POST` | `/api/transfer/text` | 发文字（`{text, direction}`） |
| `POST` | `/api/transfer/upload` | 上传文件（multipart，`file` + `direction`） |
| `GET` | `/api/transfer/file/{id}` | 下载/预览文件 |
| `DELETE` | `/api/transfer/messages/{id}` | 删除消息 |
| `POST` | `/api/transfer/zip` | 打包下载（body: `{ids: [...]}`，返回 zip 流，上限 500 个文件） |
| `GET` | `/api/transfer/stats` | 消息数 / 文件数 / 总字节 |

`direction`：`up` = 手机发往电脑，`down` = 电脑发往手机。

---

## 目录结构

```
dsh-todo-transfer/
├── package.json          DSH 插件清单（dsh.bundle / dsh.client）
├── cordis.patch.yml      bundle patch（挂载条目）
├── index.js              Host 半：注入 apiBase
├── client.js             Client 半：React UI
├── icon.svg              插件图标
├── locale/               多语言
├── docs/DETAIL.md        插件市场详情页
└── server/               后端（Python + FastAPI）
    ├── server.py         主服务 + 待办 API + CORS
    ├── db.py             SQLite schema 与 CRUD
    ├── transfer_api.py   传输 API 路由
    ├── transfer_db.py    传输存储层
    └── requirements.txt
```

---

## 已知限制

- **后端需单独运行**：插件只提供前端，不含嵌入式后端进程
- **浏览器端设置绑 origin**：DSH 壁纸、通知权限等存在浏览器，换域名会丢（与本插件无关）
- **文件不自动清理**：传输文件会堆积，需要手动清理 `server/transfer/`
- **无鉴权**：默认只监听 `127.0.0.1`；若暴露到公网请自行加反向代理认证

---

## 开发

```bash
# 改完 client.js 后让 DSH 重新加载
dsh plugin --profile web disable dsh-todo-transfer
dsh plugin --profile web enable dsh-todo-transfer

# 或直接重启 DSH
```

客户端代码有 `rev` 哈希，改动后哈希会变，浏览器刷新即生效。

### ⚠ 改包名时必改三处

DSH 的客户端模块加载器按**包名**注册 ID。`package.json` 的 `name`
与 `client.js` 里的模块 ID 不一致时，模块会被加载但永远匹配不上，
表现为**侧边栏标签存在、面板内容空白**（`Nothing here can view this kind of content yet`）。

改包名时同步修改：

1. `package.json` → `name`
2. `client.js` → `window.__ModuleLoader__.load({ id: '...' })`
3. `client.js` → `const TYPE_ID = '...'`（建议与包名一致）

`cordis.patch.yml` 里的 `- id: <条目id>` 也是独立命名空间，一并核对。

---

## License

MIT
