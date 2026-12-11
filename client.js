/**
 * DSH 侧边栏插件：待办与传输
 *
 * 注册一个页面型 tab（带 guide 入口），面板内含两个分段：
 *   - 待办：今日视图 + 可展开的「已完成」折叠区
 *   - 传输：消息/文件互传，每条消息带来源标题（电脑 / 手机）
 *
 * 数据通过 fetch 访问本机 8450（已配置 CORS）。
 */
window.__ModuleLoader__.load({
  id: 'dsh-todo-transfer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;

    // 后端地址解析顺序：
    //   1. Host 半注入的 config.apiBase（cordis.patch.yml 里可覆盖）
    //   2. 智能推导：当前页面 origin 的端口换成 8450
    //      —— 手机访问 https://node.ts.net:8443 时，推导出 https://node.ts.net:8450，
    //         同一域名同一台机器，天然可达（前提：tailscale serve 已发布 8450）
    //   3. 回落 http://127.0.0.1:8450（后端与 DSH 同机且浏览器也在同机时）
    //
    // 为什么不能用裸 127.0.0.1 当默认：手机浏览器里 127.0.0.1 指手机自己。
    function deriveApi() {
      try {
        if (typeof location !== 'undefined' && location.protocol === 'https:') {
          // HTTPS 页面不能 fetch HTTP（混合内容会被 Chrome 直接拦掉），
          // 所以同域推导必须是 https。tailscale serve 的 8450 正是 https。
          const u = new URL(location.origin);
          u.port = '8450';
          return u.toString().replace(/\/+$/, '');
        }
      } catch (e) { /* 解析失败走回落 */ }
      return 'http://127.0.0.1:8450';
    }
    const API =
      (typeof globalThis !== 'undefined' && globalThis.__DSH_TODO_API__) ||
      deriveApi();

    /* ---------------- 工具函数 ---------------- */

    function fmtBytes(n) {
      if (!n) return '0 B';
      const u = ['B', 'KB', 'MB', 'GB'];
      let i = 0, v = n;
      while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
      return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
    }

    function fmtSpeed(bytesPerSec) {
      if (!bytesPerSec || bytesPerSec <= 0) return '';
      const u = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
      let i = 0, v = bytesPerSec;
      while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
      return (i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i];
    }

    function fmtTime(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d)) return '';
      const n = new Date();
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      if (d.toDateString() === n.toDateString()) return hh + ':' + mm;
      return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hh + ':' + mm;
    }

    function todayStr() {
      const n = new Date();
      return n.getFullYear() + '-' +
        String(n.getMonth() + 1).padStart(2, '0') + '-' +
        String(n.getDate()).padStart(2, '0');
    }

    function groupOf(due) {
      if (!due) return '以后';
      const t = todayStr();
      if (due < t) return '逾期';
      if (due === t) return '今天';
      return '本周';
    }

    // ── 设备身份：决定消息 direction 与来源标签 ──
    // 自动检测：粗指针（触屏）或窄屏 → 手机；否则电脑。
    // 手动覆盖持久化在 localStorage，换设备互不影响。
    const DEVICE_KEY = 'dsh-todo-transfer.device';
    function detectDevice() {
      try {
        const saved = localStorage.getItem(DEVICE_KEY);
        if (saved === 'phone' || saved === 'pc') return saved;
      } catch (e) { /* localStorage 不可用就走自动 */ }
      try {
        const coarse = typeof matchMedia === 'function'
          && matchMedia('(pointer: coarse)').matches;
        const narrow = typeof innerWidth === 'number' && innerWidth < 768;
        return (coarse || narrow) ? 'phone' : 'pc';
      } catch (e) { return 'pc'; }
    }
    // direction：手机发的 = up（手机→电脑），电脑发的 = down
    function deviceDirection(device) {
      return device === 'phone' ? 'up' : 'down';
    }

    async function api(path, opts) {
      const res = await fetch(API + path, { cache: 'no-store', ...(opts || {}) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const ct = res.headers.get('content-type') || '';
      return ct.includes('json') ? res.json() : res.text();
    }

    /* ---------------- 样式（Apple / iOS 风格） ---------------- */

    const css = `
:root{
  --dtt-blue:#0A84FF;      /* systemBlue */
  --dtt-green:#30D158;     /* systemGreen */
  --dtt-orange:#FF9F0A;    /* systemOrange */
  --dtt-red:#FF453A;       /* systemRed */
}
.dtt-root{display:flex;flex-direction:column;height:100%;min-height:0;
  color:var(--dsw-alias-label-primary);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue","PingFang SC",system-ui,sans-serif;
  font-size:13px;-webkit-font-smoothing:antialiased;
  /* iOS：禁用文本自动调整，防止横竖屏切换时字号被改 */
  -webkit-text-size-adjust:100%;text-size-adjust:100%}
/* 气泡上禁止长按弹系统菜单（会打断右滑手势），但允许复制文字 */
.dtt-bubble{
  -webkit-touch-callout:none;
  -webkit-user-select:none;user-select:none}
/* 双击/长按时的蓝色高亮去掉 */
.dtt-bubble,.dtt-fcard,.dtt-mimg,.dtt-row{
  -webkit-tap-highlight-color:transparent}

/* 分段控件（iOS Segmented Control） */
.dtt-seg{margin:12px 14px 8px;padding:2px;display:flex;gap:2px;flex:none;
  background:var(--dsw-alias-bg-layer-2);border-radius:9px}
.dtt-segBtn{flex:1;border:0;background:transparent;font-family:inherit;font-size:12.5px;
  font-weight:590;letter-spacing:-.01em;padding:6px 10px;border-radius:7px;cursor:pointer;
  color:var(--dsw-alias-label-secondary);transition:background .16s ease,color .16s ease;
  display:inline-flex;align-items:center;justify-content:center;gap:5px}
.dtt-segBtn:hover{color:var(--dsw-alias-label-primary)}
.dtt-segBtn.on{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  box-shadow:0 1px 2px rgba(0,0,0,.12),0 0 0 .5px rgba(0,0,0,.06)}
.dtt-segNum{font-size:10.5px;font-weight:600;font-variant-numeric:tabular-nums;
  opacity:.55;line-height:1}

/* 主体 */
.dtt-body{flex:1;min-height:0;overflow-y:auto;padding:4px 10px 10px;
  overscroll-behavior:contain}

/* 分组标题 */
.dtt-sec{font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;
  color:var(--dsw-alias-label-tertiary);margin:14px 4px 6px}

/* 列表行（iOS Inset Grouped） */
/* 每条待办一个独立气泡，右滑完成（iOS Swipe Actions） */
/* 每条待办：容器就是底色层，气泡在上层滑动 */
.dtt-swipe{position:relative;margin-bottom:6px;border-radius:12px;overflow:hidden;
  touch-action:pan-y;user-select:none;-webkit-user-select:none;
  --dtt-prog:0px;
  --dtt-color:#30D158;
  /* 底色：未滑动时完全透明（不会漏边）；滑动后整块铺满 */
  background:transparent;
  transition:background-color .14s ease}
.dtt-swipe.done{--dtt-color:#FF9F0A}
/* 一旦滑开，容器整块变成动作色 —— 气泡滑走后右侧不会露底 */
.dtt-swipe.swiping, .dtt-swipe.armed { background:var(--dtt-color) }
/* 已完成条目静止时：容器用完成的淡绿底，避免气泡边缘透出下层 */
.dtt-swipe.done:not(.swiping) {
  background:color-mix(in srgb, #30D158 14%, var(--dsw-alias-bg-layer-2))}
/* 动作区：只是叠在底色上的文字与图标 */
.dtt-swipeAction{position:absolute;inset:0;display:flex;align-items:center;
  justify-content:flex-start;padding-left:16px;gap:7px;
  color:#fff;font-size:12.5px;font-weight:600;letter-spacing:-.01em;
  pointer-events:none;overflow:hidden}
.dtt-swipeAction > span{position:relative;z-index:1}
.dtt-swipeAction svg{flex:none}
/* 上层：气泡本体，跟随手指位移 */
.dtt-bubble{position:relative;display:flex;align-items:center;gap:9px;
  padding:12px 13px;border-radius:12px;
  background:var(--dsw-alias-bg-layer-2);
  cursor:pointer;transition:transform .32s cubic-bezier(.32,.72,0,1),background .12s;
  will-change:transform;z-index:1;
  /* 必须不透明：遮住下层动作色 */}
.dtt-swipe.dragging .dtt-bubble{transition:none}
.dtt-bubble:hover{background:var(--dsw-alias-bg-layer-3)}
.dtt-title{flex:1;min-width:0;line-height:1.4;font-size:13.5px;
  letter-spacing:-.01em;word-break:break-word}
/* 已完成：变绿并轻微下沉 */
.dtt-swipe.done .dtt-bubble{
  background:color-mix(in srgb, #30D158 14%, var(--dsw-alias-bg-layer-2))}
.dtt-swipe.done .dtt-title{color:var(--dsw-alias-label-tertiary);
  text-decoration:line-through;text-decoration-thickness:.5px}
/* 已完成的动作区：橙色，与绿色的「完成」明确区分 */
/* 已完成项的动作区颜色由 .dtt-swipe.done 上的 --dtt-color 控制 */

/* 勾选标记（完成瞬间出现） */
.dtt-checkMark{width:18px;height:18px;border-radius:50%;background:#30D158;flex:none;
  display:flex;align-items:center;justify-content:center;
  animation:dtt-pop .34s cubic-bezier(.34,1.56,.64,1)}
.dtt-checkMark svg{display:block}
@keyframes dtt-pop{0%{transform:scale(0);opacity:0}
  60%{transform:scale(1.14)}100%{transform:scale(1);opacity:1}}

/* 日期胶囊 */
.dtt-pill{font-size:11px;font-weight:590;padding:2.5px 8px;border-radius:20px;flex:none;
  white-space:nowrap;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.dtt-pill.today{background:rgba(255,159,10,.15);color:#FF9F0A}
.dtt-pill.soon{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}
.dtt-pill.late{background:rgba(255,69,58,.15);color:#FF453A}

/* 已完成折叠区（iOS Disclosure） */
.dtt-disc{margin:16px 4px 6px;display:flex;align-items:center;gap:6px;cursor:pointer;
  user-select:none;padding:4px 0}
.dtt-disc:hover{opacity:.72}
.dtt-discChev{width:0;height:0;border-left:5px solid var(--dsw-alias-label-tertiary);
  border-top:4px solid transparent;border-bottom:4px solid transparent;flex:none;
  transition:transform .18s cubic-bezier(.25,.1,.25,1)}
.dtt-disc.on .dtt-discChev{transform:rotate(90deg) translateX(1px)}
.dtt-discText{font-size:12px;font-weight:590;color:var(--dsw-alias-label-secondary);
  letter-spacing:-.01em}
.dtt-discNum{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary);
  background:var(--dsw-alias-bg-layer-3);padding:1px 7px;border-radius:20px;
  font-variant-numeric:tabular-nums}

/* 空态 / 错误 */
.dtt-empty{text-align:center;color:var(--dsw-alias-label-tertiary);padding:44px 16px;
  line-height:1.7;font-size:12.5px}
.dtt-emptyIcon{font-size:30px;opacity:.28;margin-bottom:10px;display:block}
.dtt-err{background:rgba(255,69,58,.1);color:#FF453A;padding:10px 12px;border-radius:10px;
  margin:10px 4px;font-size:12px;line-height:1.55}

/* 底部输入条 */
.dtt-foot{flex:none;padding:8px 10px 10px;display:flex;gap:8px;
  align-items:flex-end;--dtt-ctl:34px}
/* 单行时三个控件同高；多行时左右两个按钮贴底 */
.dtt-input{flex:1;min-height:var(--dtt-ctl);height:var(--dtt-ctl);
  max-height:100px;resize:none;box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l2);
  border-radius:calc(var(--dtt-ctl) / 2);
  padding:calc((var(--dtt-ctl) - 1.4em) / 2 - .5px) 13px;
  color:var(--dsw-alias-label-primary);font-family:inherit;
  /* iOS 硬门槛：< 16px 会在聚焦时强制放大整页。桌面端靠 -webkit 覆盖回 13px */
  font-size:16px;
  line-height:1.4;outline:none;transition:border-color .15s,height .1s;
  -webkit-text-size-adjust:100%;text-size-adjust:100%}
@media (hover:hover) and (pointer:fine) {
  /* 有精确指针（鼠标）= 桌面，不需要为 iOS 妥协字号 */
  .dtt-input{font-size:13px}
}
.dtt-input:focus{border-color:var(--dsw-alias-border-l3,var(--dsw-alias-border-l1))}
.dtt-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dtt-iconBtn{width:var(--dtt-ctl);height:var(--dtt-ctl);border-radius:50%;flex:none;
  cursor:pointer;box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l2);
  color:var(--dsw-alias-label-secondary);font-size:17px;font-weight:400;
  display:flex;align-items:center;justify-content:center;padding:0;font-family:inherit;
  line-height:1;transition:background .12s,transform .12s}
.dtt-iconBtn:hover{background:var(--dsw-alias-bg-layer-3)}
.dtt-iconBtn:active{transform:scale(.92)}
.dtt-sendBtn{height:var(--dtt-ctl);min-width:var(--dtt-ctl);padding:0 14px;
  border-radius:calc(var(--dtt-ctl) / 2);border:0;flex:none;cursor:pointer;
  box-sizing:border-box;background:#0A84FF;color:#fff;font-size:13px;font-weight:600;
  font-family:inherit;line-height:1;display:inline-flex;align-items:center;
  justify-content:center;transition:opacity .12s,transform .12s}
.dtt-sendBtn:hover{opacity:.86}
.dtt-sendBtn:active{transform:scale(.95)}
.dtt-sendBtn:disabled{opacity:.32;cursor:default;transform:none}

/* 日期/提醒选择条（iOS 快捷选项胶囊） */
.dtt-meta{display:flex;gap:6px;align-items:center;flex-wrap:wrap;
  padding:0 10px 8px;flex:none;min-height:0}
.dtt-metaBtn{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 10px;
  border-radius:13px;border:.5px solid var(--dsw-alias-border-l2);background:transparent;
  color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:11.5px;
  font-weight:590;letter-spacing:-.01em;cursor:pointer;flex:none;
  transition:background .12s,color .12s,border-color .12s}
.dtt-metaBtn:hover{background:var(--dsw-alias-bg-layer-2);
  color:var(--dsw-alias-label-primary)}
.dtt-metaBtn.on{background:rgba(10,132,255,.16);color:#0A84FF;border-color:transparent}
.dtt-metaBtn.clear{padding:0 7px;color:var(--dsw-alias-label-tertiary)}
.dtt-metaInput{border:0;background:transparent;color:inherit;font-family:inherit;
  font-size:11.5px;outline:none;padding:0;width:0;height:0;
  position:absolute;opacity:0;pointer-events:none}
.dtt-metaLabel{font-size:11.5px;font-weight:590;letter-spacing:-.01em;
  color:#0A84FF;padding:0 2px;display:inline-flex;align-items:center;gap:6px}
.dtt-metaLabel .dtt-metaBtn{color:#0A84FF;border-color:rgba(10,132,255,.32)}

/* ---------- 传输（iMessage 风格） ---------- */
.dtt-chat{display:flex;flex-direction:column;gap:3px;padding:4px 0 8px}
.dtt-msgGroup{display:flex;flex-direction:column;gap:2px;margin-bottom:8px}
.dtt-msgMeta{font-size:10.5px;font-weight:600;letter-spacing:.02em;
  color:var(--dsw-alias-label-tertiary);margin:0 6px 3px;display:flex;align-items:center;gap:5px}
.dtt-msgGroup.down .dtt-msgMeta{justify-content:flex-end}
.dtt-srcDot{width:5px;height:5px;border-radius:50%;flex:none}
.dtt-srcDot.down{background:#0A84FF}
.dtt-srcDot.up{background:#30D158}
/* 本机消息：组首加「本机」小标签 */
.dtt-mineTag{font-size:9px;font-weight:600;letter-spacing:.04em;
  padding:1px 6px;border-radius:8px;line-height:1.5;
  background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary)}
/* 设备身份切换按钮 */
.dtt-deviceBtn{height:var(--dtt-ctl);min-width:var(--dtt-ctl);padding:0 11px;
  border-radius:calc(var(--dtt-ctl) / 2);border:.5px solid var(--dsw-alias-border-l2);
  flex:none;cursor:pointer;box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);
  font-size:12px;font-weight:590;font-family:inherit;letter-spacing:-.01em;
  white-space:nowrap;transition:all .12s}
.dtt-deviceBtn:hover{background:var(--dsw-alias-bg-layer-3);
  color:var(--dsw-alias-label-primary)}
.dtt-deviceBtn.phone{background:rgba(48,209,88,.14);color:#30D158;
  border-color:transparent}

.dtt-bubWrap{display:flex}
.dtt-msgGroup.down .dtt-bubWrap{justify-content:flex-end}
.dtt-bub{max-width:82%;border-radius:17px;padding:8px 12px;font-size:13.5px;line-height:1.45;
  word-break:break-word;letter-spacing:-.01em;position:relative}
.dtt-msgGroup.up .dtt-bub{background:var(--dsw-alias-bg-layer-2);border-bottom-left-radius:5px}
.dtt-msgGroup.down .dtt-bub{background:#0A84FF;color:#fff;border-bottom-right-radius:5px}
.dtt-msgGroup.down .dtt-bub a{color:rgba(255,255,255,.92)}
.dtt-time{font-size:10px;font-variant-numeric:tabular-nums;opacity:.6;
  margin:3px 6px 0;letter-spacing:.01em}
.dtt-msgGroup.down .dtt-time{text-align:right}

/* 文件卡片 */
.dtt-fcard{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:11px;
  min-width:160px;text-decoration:none;color:inherit;
  background:rgba(255,255,255,.07);transition:background .12s}
.dtt-msgGroup.up .dtt-fcard{background:var(--dsw-alias-bg-layer-3)}
.dtt-fcard:hover{background:rgba(255,255,255,.12)}
.dtt-ficon{width:30px;height:30px;border-radius:8px;display:flex;align-items:center;
  justify-content:center;font-size:15px;flex:none;background:rgba(255,255,255,.1)}
.dtt-finfo{flex:1;min-width:0}
.dtt-fname{font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  letter-spacing:-.01em}
.dtt-fsize{font-size:10.5px;opacity:.62;margin-top:1px;font-variant-numeric:tabular-nums}

/* 图片 / 视频 */
.dtt-mimg{max-width:190px;max-height:230px;border-radius:13px;display:block;cursor:zoom-in;
  object-fit:cover}
.dtt-mvid{max-width:230px;border-radius:13px;display:block;background:#000}

/* 上传进度 */
.dtt-prog{padding:8px 14px;flex:none}
.dtt-ptext{display:flex;justify-content:space-between;font-size:11px;
  color:var(--dsw-alias-label-secondary);margin-bottom:6px;
  font-variant-numeric:tabular-nums}
.dtt-pbar{height:3px;background:var(--dsw-alias-bg-layer-3);border-radius:2px;overflow:hidden}
.dtt-pfill{height:100%;background:#0A84FF;width:0;transition:width .2s ease;border-radius:2px}

/* 图片放大 */
.dtt-zoom{position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:9999;
  display:flex;align-items:center;justify-content:center;padding:28px;cursor:zoom-out;
  animation:dtt-fade .18s ease}
.dtt-zoom img{max-width:100%;max-height:100%;object-fit:contain;border-radius:4px}
@keyframes dtt-fade{from{opacity:0}to{opacity:1}}

/* 标签页圆点 */
.dtt-tabDot{width:6px;height:6px;border-radius:50%;background:#FF9F0A;flex:none}

/* ── 多选下载 ── */
.dtt-pickBar{flex:none;display:flex;flex-direction:column;gap:0;
  padding:9px 12px;margin:0 0 6px;
  background:var(--dsw-alias-bg-layer-2);border-radius:11px;
  animation:dtt-slideDown .18s cubic-bezier(.32,.72,0,1);
  transition:padding .2s}
.dtt-pickBar.busy{padding-bottom:11px}
.dtt-pickBarRow{display:flex;align-items:center;gap:8px;width:100%}

/* 打包进度 */
.dtt-pickProg{margin-top:9px;animation:dtt-fadeIn .2s ease}
.dtt-pickProgTrack{height:3px;border-radius:2px;overflow:hidden;
  background:var(--dsw-alias-bg-layer-3)}
.dtt-pickProgFill{height:100%;border-radius:2px;background:#0A84FF;
  width:0;transition:width .25s cubic-bezier(.25,.1,.25,1)}
.dtt-pickProgMeta{display:flex;justify-content:space-between;margin-top:5px;
  font-size:10.5px;color:var(--dsw-alias-label-tertiary);
  font-variant-numeric:tabular-nums;letter-spacing:.01em}
@keyframes dtt-slideDown{from{opacity:0;transform:translateY(-6px)}
  to{opacity:1;transform:translateY(0)}}
.dtt-pickBarInfo{flex:1;text-align:center;font-size:12px;font-weight:590;
  color:var(--dsw-alias-label-secondary);letter-spacing:-.01em;
  font-variant-numeric:tabular-nums}
.dtt-pickBarBtn{height:28px;padding:0 12px;border-radius:14px;flex:none;cursor:pointer;
  border:.5px solid var(--dsw-alias-border-l2);background:transparent;
  color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12.5px;
  font-weight:590;letter-spacing:-.01em;transition:all .12s}
.dtt-pickBarBtn:hover{background:var(--dsw-alias-bg-layer-3);
  color:var(--dsw-alias-label-primary)}
.dtt-pickBarBtn.primary{background:#0A84FF;color:#fff;border-color:transparent}
.dtt-pickBarBtn.primary:hover{opacity:.86}
.dtt-pickBarBtn:disabled{opacity:.35;cursor:default;background:transparent;
  color:var(--dsw-alias-label-tertiary)}

/* 可选中项 */
.dtt-bubWrap.pickable{cursor:pointer;position:relative;
  transition:opacity .12s}
/* 选择行：圈 + 气泡 横向排布，圈垂直居中 */
.dtt-pickRow{display:flex;align-items:center;gap:0;
  transition:gap .16s cubic-bezier(.32,.72,0,1)}
.dtt-pickRow.picking{gap:7px}
.dtt-pickRow > .dtt-bub,.dtt-pickRow > .dtt-bub[style]{max-width:none}
/* 选中时气泡不收缩，保持原宽 */
.dtt-pickRow.picking > .dtt-bub{flex:0 1 auto;min-width:0}
.dtt-bubWrap.pickable:active{opacity:.7}
/* 选中态：气泡整体加描边 */
.dtt-bubWrap.picked .dtt-bub{
  box-shadow:0 0 0 2px #0A84FF, 0 0 0 4px rgba(10,132,255,.22)}
.dtt-bubWrap.picked .dtt-fcard{background:rgba(10,132,255,.2)}
/* 文字消息在选择模式下置灰 */
.dtt-bub.dim{opacity:.35}

/* 勾选圈 */
/* 勾选圈：随气泡排版、垂直居中、贴气泡内侧（iOS 相册编辑模式） */
.dtt-pickDot{width:19px;height:19px;border-radius:50%;flex:none;
  background:rgba(255,255,255,.14);
  border:1.5px solid rgba(255,255,255,.55);
  display:flex;align-items:center;justify-content:center;
  margin-right:2px;
  transition:background .16s, border-color .16s, transform .16s cubic-bezier(.34,1.56,.64,1)}
.dtt-bubWrap.picked .dtt-pickDot{background:#0A84FF;border-color:#0A84FF;
  transform:scale(1.06)}
/* 我方蓝色气泡上的圈：白底描边更清楚 */
.dtt-msgGroup.down .dtt-pickDot{background:rgba(255,255,255,.22);
  border-color:rgba(255,255,255,.75)}
.dtt-msgGroup.down .dtt-bubWrap.picked .dtt-pickDot{
  background:#fff;border-color:#fff}
.dtt-msgGroup.down .dtt-bubWrap.picked .dtt-pickDot svg path{stroke:#0A84FF}

/* 底部图标按钮激活态 */
.dtt-iconBtn.on{background:rgba(10,132,255,.16);color:#0A84FF;
  border-color:transparent}
.dtt-iconBtn:disabled{opacity:.3;cursor:default}

/* ── iOS 风格「＋」按钮（唯一入口） ── */
.dtt-plusBtn{width:var(--dtt-ctl);height:var(--dtt-ctl);border-radius:50%;
  flex:none;cursor:pointer;box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l2);
  color:var(--dsw-alias-label-secondary);
  display:flex;align-items:center;justify-content:center;
  transition:background .18s,color .18s,transform .12s}
.dtt-plusBtn:hover{background:var(--dsw-alias-bg-layer-3);
  color:var(--dsw-alias-label-primary)}
.dtt-plusBtn:active{transform:scale(.92)}
.dtt-plusBtn.open{background:rgba(10,132,255,.16);color:#0A84FF;border-color:transparent}
.dtt-plusBtn.active{background:rgba(10,132,255,.16);color:#0A84FF;border-color:transparent}

/* ── iOS Action Sheet ── */
.dtt-sheetMask{position:fixed;inset:0;z-index:9998;
  background:rgba(0,0,0,.42);backdrop-filter:blur(2px);
  display:flex;align-items:flex-end;justify-content:center;
  padding:0 8px calc(env(safe-area-inset-bottom,0px) + 8px);
  animation:dtt-fadeIn .2s ease}
@keyframes dtt-fadeIn{from{opacity:0}to{opacity:1}}
.dtt-sheet{width:100%;max-width:460px;
  background:var(--dsw-alias-bg-layer-1,#232324);
  border-radius:14px;overflow:hidden;
  box-shadow:0 -8px 40px rgba(0,0,0,.4);
  animation:dtt-sheetUp .28s cubic-bezier(.32,.72,0,1)}
@keyframes dtt-sheetUp{from{transform:translateY(100%);opacity:.6}
  to{transform:translateY(0);opacity:1}}
.dtt-sheetTitle{text-align:center;font-size:12px;font-weight:590;
  color:var(--dsw-alias-label-tertiary);padding:12px 16px 8px;
  letter-spacing:-.01em;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dtt-sheetItem{width:100%;display:flex;align-items:center;gap:11px;
  padding:14px 18px;border:0;background:transparent;cursor:pointer;
  color:var(--dsw-alias-label-primary);font-family:inherit;font-size:15px;
  text-align:left;font-weight:400;letter-spacing:-.01em;
  border-bottom:.5px solid var(--dsw-alias-border-l2);
  transition:background .12s}
.dtt-sheetItem:last-child{border-bottom:0}
.dtt-sheetItem:hover{background:var(--dsw-alias-bg-layer-2)}
.dtt-sheetItem:disabled{opacity:.35;cursor:default}
.dtt-sheetItem:disabled:hover{background:transparent}
.dtt-sheetIcon{width:22px;flex:none;text-align:center;
  font-size:15px;color:#0A84FF;font-weight:600}
.dtt-sheetItem.cancel{justify-content:center;font-weight:590;
  color:#0A84FF;font-size:15px;border-top:6px solid var(--dsw-alias-bg-layer-1)}

@media (prefers-reduced-motion: reduce) {
  .dtt-sheet, .dtt-sheetMask{animation:none}
}
/* 手机端：sheet 铺满底部，圆角只在顶部 */
@media (max-width: 600px) {
  .dtt-sheetMask{padding:0}
  .dtt-sheet{max-width:none;border-radius:14px 14px 0 0}
}
`;

    /* ---------------- 右滑完成气泡（iOS Swipe Actions） ---------------- */

    function CheckIcon() {
      return h('svg', { width: 11, height: 9, viewBox: '0 0 11 9', fill: 'none' },
        h('path', { d: 'M1 4.5L4 7.5L10 1', stroke: '#fff', strokeWidth: 1.9,
          strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function SwipeRow({ row, isDone, onComplete, onRestore, pill, pillCls }) {
      const [dx, setDx] = useState(0);
      const [dragging, setDragging] = useState(false);
      const [justDone, setJustDone] = useState(false);
      const startX = useRef(0);
      const startY = useRef(0);
      const decided = useRef(null);   // 'h' 横向 / 'v' 纵向
      const THRESHOLD = 88;           // 触发完成的位移
      const MAX = 120;

      const begin = (clientX, clientY) => {
        startX.current = clientX;
        startY.current = clientY;
        decided.current = null;
        setDragging(true);
      };

      const move = (clientX, clientY) => {
        if (!dragging) return;
        const ax = clientX - startX.current;
        const ay = clientY - startY.current;
        if (decided.current === null) {
          if (Math.abs(ax) < 6 && Math.abs(ay) < 6) return;
          decided.current = Math.abs(ax) > Math.abs(ay) ? 'h' : 'v';
          if (decided.current === 'v') { setDragging(false); return; }
        }
        if (decided.current !== 'h') return;
        // 只允许向右
        const next = Math.max(0, Math.min(ax, MAX));
        setDx(next);
      };

      const finish = () => {
        if (!dragging) return;
        const reached = dx >= THRESHOLD;
        setDragging(false);
        if (reached) {
          setDx(MAX + 40);              // 飞出
          if (!isDone) setJustDone(true);
          if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
          const act = isDone ? onRestore : onComplete;
          setTimeout(() => { act(row.id); }, 220);
          setTimeout(() => { setDx(0); setJustDone(false); }, 640);
        } else {
          setDx(0);                     // 弹回
        }
      };

      const onPointerDown = (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId);
        begin(e.clientX, e.clientY);
      };
      const onPointerMove = (e) => move(e.clientX, e.clientY);
      const onPointerUp = () => finish();

      // 触屏事件兜底
      const onTouchStart = (e) => {
        const t = e.touches[0]; if (t) begin(t.clientX, t.clientY);
      };
      const onTouchMove = (e) => {
        const t = e.touches[0]; if (!t) return;
        if (decided.current === 'h' && dragging) e.preventDefault();
        move(t.clientX, t.clientY);
      };
      const onTouchEnd = () => finish();

      const progress = Math.min(dx / THRESHOLD, 1);

      return h('div', {
        className: 'dtt-swipe'
          + (dragging ? ' dragging' : '')
          + (dx > 0 ? ' swiping' : '')
          + (isDone ? ' done' : ''),
        style: { '--dtt-prog': Math.max(0, Math.min(dx, MAX)) + 'px' },
      },
        // 底层动作区
        h('div', { className: 'dtt-swipeAction' },
          h('span', {
            style: {
              opacity: progress, transform: 'scale(' + (0.7 + progress * 0.3) + ')',
              display: 'inline-flex', alignItems: 'center', gap: '7px',
              transition: dragging ? 'none' : 'opacity .2s,transform .2s',
              marginLeft: '2px',
            },
          },
            h('span', {
              style: {
                width: '18px', height: '18px', borderRadius: '50%',
                background: 'rgba(255,255,255,.25)', display: 'inline-flex',
                alignItems: 'center', justifyContent: 'center', flex: 'none',
              },
            }, h(CheckIcon)),
            isDone
              ? (progress > 0.98 ? '松手取消' : '取消完成')
              : (progress > 0.98 ? '松手完成' : '完成')
          )
        ),
        // 上层气泡
        h('div', {
          className: 'dtt-bubble',
          'data-todo-id': row.id,
          style: { transform: 'translateX(' + dx + 'px)' },
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onPointerCancel: onPointerUp,
          onTouchStart,
          onTouchMove,
          onTouchEnd,
          title: isDone ? '向右滑动取消完成' : '向右滑动完成',
        },
          justDone ? h('div', { className: 'dtt-checkMark' }, h(CheckIcon)) : null,
          h('div', { className: 'dtt-title' }, row.title),
          pill ? h('span', { className: 'dtt-pill ' + pillCls }, pill) : null
        )
      );
    }

    /* ---------------- 待办面板 ---------------- */

    function TodoPane() {
      const [tasks, setTasks] = useState([]);
      const [doneTasks, setDoneTasks] = useState([]);
      const [showDone, setShowDone] = useState(false);
      const [err, setErr] = useState(null);
      const [newTitle, setNewTitle] = useState('');
      const [loading, setLoading] = useState(true);
      // 截止日期选择：null = 不设期限
      const [dueDate, setDueDate] = useState(null);   // 'YYYY-MM-DD'
      const [dueTime, setDueTime] = useState('09:00');
      const [showPicker, setShowPicker] = useState(false);
      const dateInputRef = useRef(null);
      const timeInputRef = useRef(null);

      const load = useCallback(async () => {
        try {
          const [open, done] = await Promise.all([
            api('/api/tasks?view=next30'),
            api('/api/tasks?view=done'),
          ]);
          setTasks(Array.isArray(open) ? open : []);
          setDoneTasks(Array.isArray(done) ? done : []);
          setErr(null);
        } catch (e) {
          setErr('连不上待办服务：' + API);
        } finally {
          setLoading(false);
        }
      }, []);

      useEffect(() => {
        load();
        const t = setInterval(load, 20000);
        return () => clearInterval(t);
      }, [load]);

      const toggle = async (id) => {
        setTasks((prev) => prev.map((r) => (r.id === id ? { ...r, done: !r.done } : r)));
        try { await api('/api/tasks/' + id + '/complete', { method: 'POST' }); }
        catch (e) { /* 静默 */ }
        setTimeout(load, 260);
      };

      const uncomplete = async (id) => {
        setDoneTasks((prev) => prev.filter((r) => r.id !== id));
        try { await api('/api/tasks/' + id + '/complete', { method: 'POST' }); }
        catch (e) { /* 静默 */ }
        setTimeout(load, 260);
      };

      const add = async () => {
        const v = newTitle.trim();
        if (!v) return;
        setNewTitle('');
        const payload = { title: v, priority: 3 };
        if (dueDate) {
          payload.due_at = dueDate + 'T' + (dueTime || '09:00') + ':00+0800';
        }
        setDueDate(null);
        setShowPicker(false);
        try {
          await api('/api/tasks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        } catch (e) { /* 静默 */ }
        load();
      };

      // 快捷日期：今天 / 明天 / 本周末 / 自定义
      const quickDate = (kind) => {
        const d = new Date();
        if (kind === 'today') { /* 今天 */ }
        else if (kind === 'tomorrow') { d.setDate(d.getDate() + 1); }
        else if (kind === 'weekend') {
          const add2 = (6 - d.getDay() + 7) % 7 || 7;
          d.setDate(d.getDate() + add2);
        }
        const iso = d.getFullYear() + '-' +
          String(d.getMonth() + 1).padStart(2, '0') + '-' +
          String(d.getDate()).padStart(2, '0');
        setDueDate(iso);
        setShowPicker(false);
      };

      const dueLabel = () => {
        if (!dueDate) return null;
        const t = todayStr();
        const tm = (() => {
          const d = new Date(); d.setDate(d.getDate() + 1);
          return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
            '-' + String(d.getDate()).padStart(2, '0');
        })();
        if (dueDate === t) return '今天 ' + dueTime;
        if (dueDate === tm) return '明天 ' + dueTime;
        const p = dueDate.split('-');
        return p[1] + '/' + p[2] + ' ' + dueTime;
      };

      const groups = useMemo(() => {
        const g = { '逾期': [], '今天': [], '本周': [], '以后': [] };
        tasks.forEach((r) => g[groupOf((r.due_at || '').slice(0, 10))].push(r));
        return g;
      }, [tasks]);

      const t = todayStr();

      const renderRow = (row, isDone) => {
        const due = (row.due_at || '').slice(0, 10);
        let pill = null, cls = '';
        if (!isDone && due) {
          if (due < t) {
            pill = '逾期 ' + Math.round((new Date(t) - new Date(due)) / 864e5) + ' 天';
            cls = 'late';
          } else if (due === t) {
            pill = '今天'; cls = 'today';
          } else {
            pill = '剩 ' + Math.round((new Date(due) - new Date(t)) / 864e5) + ' 天';
            cls = 'soon';
          }
        }
        return h(SwipeRow, {
          key: row.id,
          row,
          isDone,
          pill,
          pillCls: cls,
          onComplete: toggle,
          onRestore: uncomplete,
        });
      };

      const openCount = tasks.length;

      // iOS Action Sheet：日期选择
      const dueSheet = showPicker && h('div', {
        className: 'dtt-sheetMask',
        onClick: () => setShowPicker(false),
      },
        h('div', { className: 'dtt-sheet', onClick: (e) => e.stopPropagation() },
          h('div', { className: 'dtt-sheetTitle' }, '设置截止日期'),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => quickDate('today'),
          }, h('span', { className: 'dtt-sheetIcon' }, '1'), h('span', null, '今天')),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => quickDate('tomorrow'),
          }, h('span', { className: 'dtt-sheetIcon' }, '2'), h('span', null, '明天')),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => quickDate('weekend'),
          }, h('span', { className: 'dtt-sheetIcon' }, '3'), h('span', null, '本周末')),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => {
              setShowPicker(false);
              setTimeout(() => dateInputRef.current && dateInputRef.current.showPicker
                ? dateInputRef.current.showPicker()
                : dateInputRef.current && dateInputRef.current.click(), 60);
            },
          }, h('span', { className: 'dtt-sheetIcon' }, '4'), h('span', null, '选择具体日期')),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => {
              setShowPicker(false);
              setTimeout(() => timeInputRef.current && timeInputRef.current.showPicker
                ? timeInputRef.current.showPicker()
                : timeInputRef.current && timeInputRef.current.click(), 60);
            },
          }, h('span', { className: 'dtt-sheetIcon' }, '5'),
             h('span', null, '时间：' + dueTime)),
          dueDate && h('button', {
            className: 'dtt-sheetItem',
            onClick: () => { setDueDate(null); setShowPicker(false); },
          }, h('span', { className: 'dtt-sheetIcon' }, '×'), h('span', null, '清除日期')),
          h('button', {
            className: 'dtt-sheetItem cancel',
            onClick: () => setShowPicker(false),
          }, '取消')
        )
      );

      return h('div', { className: 'dtt-root' },
        dueSheet,
        h('div', { className: 'dtt-body' },
          err && h('div', { className: 'dtt-err' }, err),

          !err && loading && h('div', { className: 'dtt-empty' }, '加载中…'),

          !err && !loading && openCount === 0 && doneTasks.length === 0 &&
            h('div', { className: 'dtt-empty' }, '没有待办'),

          // 未完成分组
          !err && ['逾期', '今天', '本周', '以后'].map((g) => {
            if (!groups[g].length) return null;
            return h('div', { key: g },
              h('div', { className: 'dtt-sec' }, g),
              h('div', null, groups[g].map((row) => renderRow(row, false)))
            );
          }),

          // 已完成折叠区
          !err && doneTasks.length > 0 && h('div', null,
            h('div', {
              className: 'dtt-disc' + (showDone ? ' on' : ''),
              onClick: () => setShowDone((v) => !v),
            },
              h('div', { className: 'dtt-discChev' }),
              h('span', { className: 'dtt-discText' }, '已完成'),
              h('span', { className: 'dtt-discNum' }, String(doneTasks.length))
            ),
            showDone && h('div', null,
              doneTasks.map((row) => renderRow(row, true))
            )
          )
        ),
        // 截止日期 / 提醒（收进 Action Sheet）
        dueSheet,

        // 隐藏的原生 input（由 sheet 触发）
        h('input', {
          ref: dateInputRef, type: 'date', style: { display: 'none' },
          onChange: (e) => { if (e.target.value) { setDueDate(e.target.value); } },
        }),
        h('input', {
          ref: timeInputRef, type: 'time', style: { display: 'none' },
          value: dueTime, onChange: (e) => setDueTime(e.target.value || '09:00'),
        }),

        h('div', { className: 'dtt-foot' },
          h('button', {
            className: 'dtt-plusBtn' + (dueDate ? ' active' : ''),
            title: dueDate ? '已设：' + dueLabel() : '设置截止日期',
            onClick: () => setShowPicker(true),
          },
            h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none' },
              h('rect', { x: 2, y: 3.5, width: 12, height: 10.5, rx: 2,
                stroke: 'currentColor', strokeWidth: 1.5 }),
              h('path', { d: 'M2 7h12', stroke: 'currentColor', strokeWidth: 1.5 }),
              h('path', { d: 'M5.5 2v2.5M10.5 2v2.5', stroke: 'currentColor',
                strokeWidth: 1.5, strokeLinecap: 'round' })
            )
          ),
          h('textarea', {
            className: 'dtt-input',
            rows: 1,
            placeholder: '加一件要做的事…',
            value: newTitle,
            onChange: (e) => setNewTitle(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); }
            },
          }),
          h('button', {
            className: 'dtt-sendBtn', onClick: add, disabled: !newTitle.trim(),
          }, '加')
        )
      );
    }

    /* ---------------- 传输面板 ---------------- */

    function TransferPane() {
      const [msgs, setMsgs] = useState([]);
      const [err, setErr] = useState(null);
      const [text, setText] = useState('');
      const [zoom, setZoom] = useState(null);
      const [prog, setProg] = useState(null);
      const [device, setDevice] = useState(detectDevice);
      // 多选下载模式
      const [selectMode, setSelectMode] = useState(false);
      const [selected, setSelected] = useState(() => new Set());
      const [downloading, setDownloading] = useState(null);   // {done, total, name}
      const [menuOpen, setMenuOpen] = useState(false);        // Action Sheet
      const bodyRef = useRef(null);
      const fileRef = useRef(null);

      const myDir = deviceDirection(device);          // 本机发送用的 direction
      const srcLabel = (dir) => (dir === 'down' ? '电脑' : '手机');
      const switchDevice = () => {
        const next = device === 'pc' ? 'phone' : 'pc';
        setDevice(next);
        try { localStorage.setItem(DEVICE_KEY, next); } catch (e) {}
      };

      const load = useCallback(async (toBottom) => {
        try {
          const rows = await api('/api/transfer/messages?limit=200');
          setMsgs(Array.isArray(rows) ? rows : []);
          setErr(null);
          if (toBottom) {
            requestAnimationFrame(() => {
              const el = bodyRef.current;
              if (el) el.scrollTop = el.scrollHeight;
            });
          }
        } catch (e) {
          setErr('连不上传输服务：' + API);
        }
      }, []);

      useEffect(() => {
        load(true);
        const t = setInterval(() => load(true), 8000);
        return () => clearInterval(t);
      }, [load]);

      const send = async () => {
        const v = text.trim();
        if (!v) return;
        setText('');
        try {
          await api('/api/transfer/text', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: v, direction: myDir }),
          });
        } catch (e) { /* 静默 */ }
        load(true);
      };

      const uploadOne = (file) => new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        const fd = new FormData();
        fd.append('direction', myDir);
        fd.append('file', file, file.name);
        setProg({ name: file.name, pct: 0 });
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            setProg({ name: file.name, pct: Math.round((e.loaded / e.total) * 100) });
          }
        };
        xhr.onload = () => { setProg(null); resolve(); };
        xhr.onerror = () => { setProg(null); resolve(); };
        xhr.open('POST', API + '/api/transfer/upload');
        xhr.send(fd);
      });

      const onPick = async (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        for (const f of files) await uploadOne(f);
        load(true);
      };

      const onPaste = (e) => {
        const items = (e.clipboardData && e.clipboardData.items) || [];
        const files = [];
        for (let i = 0; i < items.length; i++) {
          if (items[i].kind === 'file') {
            const f = items[i].getAsFile();
            if (f) files.push(f);
          }
        }
        if (files.length) {
          e.preventDefault();
          (async () => {
            for (const f of files) await uploadOne(f);
            load(true);
          })();
        }
      };

      const iconOf = (name) => {
        const n = (name || '').toLowerCase();
        if (/\.pdf$/.test(n)) return '📕';
        if (/\.(xlsx?|csv)$/.test(n)) return '📊';
        if (/\.docx?$/.test(n)) return '📄';
        if (/\.(pptx?)$/.test(n)) return '📽';
        if (/\.(zip|rar|7z)$/.test(n)) return '🗜';
        if (/\.(png|jpe?g|gif|webp|heic)$/.test(n)) return '🖼';
        if (/\.(mp4|mov|m4v|webm)$/.test(n)) return '🎬';
        return '📎';
      };

      // 按 direction 分组渲染（连续的同一方向合并为一个 group，只显示一次来源标题）
      const groups = useMemo(() => {
        const out = [];
        let cur = null;
        msgs.forEach((m) => {
          if (cur && cur.direction === m.direction) {
            cur.items.push(m);
          } else {
            cur = { direction: m.direction, items: [m] };
            out.push(cur);
          }
        });
        return out;
      }, [msgs]);


      // ── 多选下载 ──
      // 可下载项：有 url 的（文件/图片/视频）；纯文字不可下载
      const downloadable = (m) => Boolean(m.url);

      const toggleSelect = (id) => {
        setSelected((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id); else next.add(id);
          return next;
        });
      };

      const selectAll = () => {
        const ids = msgs.filter(downloadable).map((m) => m.id);
        setSelected((prev) => {
          const allSelected = ids.length > 0 && ids.every((id) => prev.has(id));
          return allSelected ? new Set() : new Set(ids);
        });
      };

      const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };

      // ── 多选保存：双模式 ──
      // 桌面（Chrome/Edge 支持 File System Access）→ 选文件夹，并行写入，零弹窗
      // 手机（iOS WebKit 不支持）            → 后端打包 zip，一次响应
      const canUseFsApi = typeof window !== 'undefined'
        && typeof window.showDirectoryPicker === 'function'
        && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');

      // 模式 A：目录直写
      const saveToDirectory = async (items) => {
        let dirHandle;
        try {
          dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        } catch (e) {
          if (e && e.name === 'AbortError') return false;   // 用户取消
          throw e;
        }

        setDownloading({ done: 0, total: items.length, pct: 0, speed: 0, mode: 'fs' });
        let done = 0, bytes = 0;
        const t0 = Date.now();

        // 并行下载、逐块写盘；并发 4 条，兼顾速度与目录句柄压力
        const CONCURRENCY = 4;
        let cursor = 0;
        const worker = async () => {
          while (true) {
            const idx = cursor++;
            if (idx >= items.length) return;
            const m = items[idx];
            try {
              const res = await fetch(API + m.url, { cache: 'no-store' });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              // 边下边写，避免大文件全量驻留内存
              const reader = res.body && res.body.getReader
                ? res.body.getReader() : null;
              const fh = await dirHandle.getFileHandle(m.fileName || ('file-' + idx), { create: true });
              const w = await fh.createWritable();
              if (reader) {
                while (true) {
                  const { done: rdone, value } = await reader.read();
                  if (rdone) break;
                  await w.write(value);
                  bytes += value.byteLength;
                  const elapsed = (Date.now() - t0) / 1000;
                  setDownloading((d) => d && {
                    ...d,
                    pct: Math.round(((idx + 0.5) / items.length) * 100),
                    speed: elapsed > 0 ? bytes / elapsed : 0,
                  });
                }
              } else {
                const blob = await res.blob();
                await w.write(blob);
                bytes += blob.size;
              }
              await w.close();
            } catch (e) {
              console.warn('[todo-transfer] 写入失败:', m.fileName, e);
            }
            done += 1;
            setDownloading((d) => d && {
              ...d,
              done,
              pct: Math.round((done / items.length) * 100),
            });
          }
        };
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));

        const elapsed = (Date.now() - t0) / 1000;
        setDownloading({ done: items.length, total: items.length, pct: 100,
          speed: elapsed > 0 ? bytes / elapsed : 0, mode: 'fs' });
        return true;
      };

      // 模式 B：后端打包 zip
      const saveAsZip = async (items) => {
        const ids = items.map((m) => m.id);
        setDownloading({ done: 0, total: items.length, pct: 0, speed: 0, mode: 'zip' });

        const blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', API + '/api/transfer/zip');
          xhr.responseType = 'blob';
          xhr.setRequestHeader('Content-Type', 'application/json');
          let lastLoaded = 0;
          let lastTs = Date.now();
          xhr.onprogress = (e) => {
            if (!e.lengthComputable) {
              setDownloading((d) => d && { ...d, pct: 50 });
              return;
            }
            const pct = Math.round((e.loaded / e.total) * 100);
            const now = Date.now();
            const dt = (now - lastTs) / 1000;
            let speed = 0;
            if (dt > 0.3) {
              speed = (e.loaded - lastLoaded) / dt;
              lastLoaded = e.loaded;
              lastTs = now;
            }
            setDownloading((d) => d && { ...d, pct, speed: speed || (d && d.speed) || 0 });
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
            else reject(new Error('HTTP ' + xhr.status));
          };
          xhr.onerror = () => reject(new Error('network'));
          xhr.send(JSON.stringify({ ids }));
        });

        const url = URL.createObjectURL(blob);
        const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const a = document.createElement('a');
        a.href = url;
        a.download = 'transfer-' + stamp + '-' + items.length + 'files.zip';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 2000);
        setDownloading({ done: items.length, total: items.length, pct: 100, speed: 0, mode: 'zip' });
        return true;
      };

      const downloadSelected = async () => {
        const items = msgs.filter((m) => selected.has(m.id) && downloadable(m));
        if (items.length === 0) return;
        try {
          const ok = canUseFsApi ? await saveToDirectory(items) : await saveAsZip(items);
          if (!ok) { setDownloading(null); return; }   // 用户取消选目录
          setTimeout(() => { setDownloading(null); exitSelect(); }, 900);
        } catch (e) {
          console.warn('[todo-transfer] 保存失败:', e);
          setDownloading(null);
          alert('保存失败：' + (e && e.message ? e.message : '未知错误'));
        }
      };

      const renderItem = (m) => {
        const canPick = downloadable(m);
        const isPicked = selected.has(m.id);
        const picking = selectMode && canPick;

        // 选择模式下的外层包裹：点击切换选中，并浮出勾选圈
        // 气泡容器：选择模式下变成「圈 + 内容」的横向布局
        const wrap = (child, isFileCard) => h('div', {
          key: m.id,
          className: 'dtt-bubWrap' + (picking ? ' pickable' : '')
            + (isPicked ? ' picked' : ''),
          onClick: picking ? (e) => { e.preventDefault(); e.stopPropagation(); toggleSelect(m.id); } : undefined,
        },
          h('div', {
            className: 'dtt-pickRow' + (picking ? ' picking' : '')
              + (isFileCard ? ' card' : ''),
          },
            picking && h('span', { className: 'dtt-pickDot' },
              isPicked ? h('svg', { width: 11, height: 9, viewBox: '0 0 11 9', fill: 'none' },
                h('path', { d: 'M1 4.5L4 7.5L10 1', stroke: '#fff', strokeWidth: 1.9,
                  strokeLinecap: 'round', strokeLinejoin: 'round' })) : null
            ),
            child
          )
        );

        if (m.kind === 'text') {
          // 文字消息不可下载，选择模式下置灰不可选
          return wrap(h('div', {
            className: 'dtt-bub' + (selectMode ? ' dim' : ''),
          }, m.body));
        }
        if (m.kind === 'image') {
          return wrap(h('div', { className: 'dtt-bub', style: { padding: '5px' } },
            h('img', {
              className: 'dtt-mimg', src: API + m.url, loading: 'lazy',
              onClick: picking ? undefined : () => setZoom(API + m.url),
            })));
        }
        if (m.kind === 'video') {
          return wrap(h('div', { className: 'dtt-bub', style: { padding: '5px' } },
            h('video', {
              className: 'dtt-mvid', src: API + m.url,
              controls: !picking, playsInline: true, preload: 'metadata',
            })));
        }
        return wrap(h('div', { className: 'dtt-bub', style: { padding: '5px' } },
          h('a', {
            className: 'dtt-fcard', href: picking ? undefined : (API + m.url),
            download: m.fileName, target: '_blank', rel: 'noreferrer',
            onClick: picking ? (e) => e.preventDefault() : undefined,
          },
            h('div', { className: 'dtt-ficon' }, iconOf(m.fileName)),
            h('div', { className: 'dtt-finfo' },
              h('div', { className: 'dtt-fname' }, m.fileName),
              h('div', { className: 'dtt-fsize' }, fmtBytes(m.size))
            )
          )));
      };

      const pickableCount = msgs.filter(downloadable).length;

      // iOS Action Sheet：半透明遮罩 + 底部卡片
      const actionSheet = menuOpen && h('div', {
        className: 'dtt-sheetMask',
        onClick: () => setMenuOpen(false),
      },
        h('div', {
          className: 'dtt-sheet',
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { className: 'dtt-sheetTitle' }, '更多操作'),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => { setMenuOpen(false); fileRef.current && fileRef.current.click(); },
          },
            h('span', { className: 'dtt-sheetIcon' }, '↑'),
            h('span', null, '发送文件')
          ),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => { setMenuOpen(false); setSelectMode(true); },
            disabled: pickableCount === 0,
          },
            h('span', { className: 'dtt-sheetIcon' }, '↓'),
            h('span', null, '多选保存' + (pickableCount > 0 ? '（' + pickableCount + ' 个文件）' : '（无可保存项）'))
          ),
          h('button', {
            className: 'dtt-sheetItem',
            onClick: () => { setMenuOpen(false); switchDevice(); },
          },
            h('span', { className: 'dtt-sheetIcon' }, '⇄'),
            h('span', null, '本机身份：' + (device === 'phone' ? '手机' : '电脑'))
          ),
          h('button', {
            className: 'dtt-sheetItem cancel',
            onClick: () => setMenuOpen(false),
          }, '取消')
        )
      );

      return h('div', { className: 'dtt-root' },
        actionSheet,
        // 多选下载工具条
        selectMode && h('div', { className: 'dtt-pickBar' + (downloading ? ' busy' : '') },
          // 上半行：操作按钮
          h('div', { className: 'dtt-pickBarRow' },
            h('button', { className: 'dtt-pickBarBtn', onClick: exitSelect,
              disabled: Boolean(downloading) }, '取消'),
            h('span', { className: 'dtt-pickBarInfo' },
              downloading
                ? (downloading.pct >= 100
                    ? '已保存 ' + downloading.total + ' 个文件'
                    : (downloading.mode === 'fs'
                        ? '写入中 ' + downloading.done + '/' + downloading.total
                        : '打包中 ' + downloading.pct + '%'))
                : '已选 ' + selected.size + ' 个'
            ),
            downloading
              ? null
              : h('button', { className: 'dtt-pickBarBtn', onClick: selectAll },
                  selected.size > 0 && selected.size >= pickableCount ? '全不选' : '全选'),
            h('button', {
              className: 'dtt-pickBarBtn primary',
              onClick: downloadSelected,
              disabled: selected.size === 0 || Boolean(downloading),
            }, downloading
                ? (downloading.mode === 'fs' ? '保存中…' : '打包中…')
                : (canUseFsApi ? '保存到文件夹' : '打包下载'))
          ),
          // 下半行：进度条 + 速度
          downloading && h('div', { className: 'dtt-pickProg' },
            h('div', { className: 'dtt-pickProgTrack' },
              h('div', {
                className: 'dtt-pickProgFill',
                style: { width: Math.max(2, downloading.pct) + '%' },
              })
            ),
            h('div', { className: 'dtt-pickProgMeta' },
              h('span', null, downloading.total + ' 个文件'),
              h('span', null, downloading.speed > 0
                ? fmtSpeed(downloading.speed)
                : '')
            )
          )
        ),

        h('div', { className: 'dtt-body', ref: bodyRef },
          err && h('div', { className: 'dtt-err' }, err),

          !err && msgs.length === 0 && h('div', { className: 'dtt-empty' },
            '还没有消息',
            h('br'),
            '下方输入框发文字，点 ＋ 发文件'
          ),

          !err && msgs.length > 0 && h('div', { className: 'dtt-chat' },
            groups.map((g, gi) => h('div', {
              key: 'g' + gi,
              className: 'dtt-msgGroup ' + g.direction
                + (g.direction === myDir ? ' mine' : ''),
            },
              h('div', { className: 'dtt-msgMeta' },
                h('span', { className: 'dtt-srcDot ' + g.direction }),
                h('span', null, srcLabel(g.direction)),
                g.direction === myDir
                  ? h('span', { className: 'dtt-mineTag' }, '本机')
                  : null
              ),
              g.items.map((m) => renderItem(m)),
              h('div', { className: 'dtt-time' }, fmtTime(g.items[g.items.length - 1].createdAt))
            ))
          )
        ),

        prog && h('div', { className: 'dtt-prog' },
          h('div', { className: 'dtt-ptext' },
            h('span', null, prog.name.length > 26 ? prog.name.slice(0, 23) + '…' : prog.name),
            h('span', null, prog.pct + '%')
          ),
          h('div', { className: 'dtt-pbar' },
            h('div', { className: 'dtt-pfill', style: { width: prog.pct + '%' } })
          )
        ),

        h('div', { className: 'dtt-foot' },
          // iOS 风格：一个「＋」圆钮，点开 Action Sheet 收纳次要操作
          h('button', {
            className: 'dtt-plusBtn' + (menuOpen ? ' open' : ''),
            title: '更多操作',
            onClick: () => setMenuOpen((v) => !v),
          },
            h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none' },
              h('path', {
                d: 'M8 3v10M3 8h10',
                stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round',
                style: {
                  transformOrigin: '8px 8px',
                  transform: menuOpen ? 'rotate(45deg)' : 'none',
                  transition: 'transform .2s cubic-bezier(.32,.72,0,1)',
                },
              })
            )
          ),
          h('input', {
            ref: fileRef, type: 'file', multiple: true,
            style: { display: 'none' }, onChange: onPick,
          }),
          h('textarea', {
            className: 'dtt-input', rows: 1,
            placeholder: '发消息、文件或视频…',
            value: text,
            onChange: (e) => setText(e.target.value),
            onPaste: onPaste,
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
            },
          }),
          h('button', {
            className: 'dtt-sendBtn', onClick: send, disabled: !text.trim(),
          }, '发送')
        ),

        zoom && h('div', { className: 'dtt-zoom', onClick: () => setZoom(null) },
          h('img', { src: zoom })
        )
      );
    }

    /* ---------------- 组合面板 ---------------- */

    function Panel() {
      const [tab, setTab] = useState('todo');
      const [counts, setCounts] = useState({ todo: 0, msg: 0 });

      useEffect(() => {
        let alive = true;
        const tick = () => {
          Promise.all([
            api('/api/tasks?view=next30').catch(() => []),
            api('/api/transfer/messages?limit=200').catch(() => []),
          ]).then(([t, m]) => {
            if (!alive) return;
            setCounts({
              todo: Array.isArray(t) ? t.length : 0,
              msg: Array.isArray(m) ? m.length : 0,
            });
          });
        };
        tick();
        const t = setInterval(tick, 20000);
        return () => { alive = false; clearInterval(t); };
      }, []);

      return h('div', {
        style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
      },
        h('div', { className: 'dtt-seg' },
          h('button', {
            className: 'dtt-segBtn' + (tab === 'todo' ? ' on' : ''),
            onClick: () => setTab('todo'),
          }, '待办',
            counts.todo > 0 ? h('span', { className: 'dtt-segNum' }, String(counts.todo)) : null
          ),
          h('button', {
            className: 'dtt-segBtn' + (tab === 'transfer' ? ' on' : ''),
            onClick: () => setTab('transfer'),
          }, '传输',
            counts.msg > 0 ? h('span', { className: 'dtt-segNum' }, String(counts.msg)) : null
          )
        ),
        tab === 'todo' ? h(TodoPane) : h(TransferPane)
      );
    }

    /* ---------------- 插件装配 ---------------- */

    const TYPE_ID = 'dsh-todo-transfer';
    const KIND = 'todo-transfer';

    function GuideArtworkTodo() {
      return h('svg', {
        width: 26, height: 26, viewBox: '0 0 36 36', fill: 'none',
        xmlns: 'http://www.w3.org/2000/svg', 'aria-hidden': true,
      },
        h('rect', { x: 6, y: 6, width: 24, height: 24, rx: 6,
          stroke: '#E8B64C', strokeWidth: 2 }),
        h('path', { d: 'M11 14.5l2.2 2.2 4-4.2', stroke: '#E8B64C',
          strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M21 14.5h4', stroke: '#E8B64C', strokeWidth: 2.2,
          strokeLinecap: 'round' }),
        h('path', { d: 'M11 22.5l2.2 2.2 4-4.2', stroke: '#7AA5D2',
          strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M21 22.5h4', stroke: '#7AA5D2', strokeWidth: 2.2,
          strokeLinecap: 'round' })
      );
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const slots = ctx.slots;
        const tabs = ctx.sidebarRightTabs;

        if (!slots || !tabs) {
          console.warn('[todo-transfer] 缺少 slots / sidebarRightTabs');
          return;
        }

        // 样式
        ctx.effect(() => {
          const id = 'dsh-todo-transfer/style'
          if (document.querySelector('style[data-plugin-css="' + id + '"]')) return
          const tag = document.createElement('style')
          tag.dataset.plugin = 'dsh-todo-transfer'
          tag.dataset.pluginCss = id
          tag.textContent = css
          document.head.appendChild(tag)
          return () => { tag.remove() }
        }, 'dsh-todo-transfer: styles')

        // ── iOS 防自动放大 ──
        // iOS Safari 有三个独立的放大触发器，全部封死：
        //   ① 输入框 font-size < 16px → 聚焦时强制放大整页
        //   ② 双击 / pinch → 手势缩放
        //   ③ 长按 → 弹出系统菜单，打断右滑手势
        ctx.effect(() => {
          const cleanups = []

          // ① viewport 禁缩放
          const vp = document.querySelector('meta[name="viewport"]')
          if (vp) {
            const prev = vp.getAttribute('content') || ''
            if (!/maximum-scale/.test(prev)) {
              vp.setAttribute('content', prev.replace(/\s*$/, '') +
                ', maximum-scale=1, minimum-scale=1, user-scalable=no')
              cleanups.push(() => vp.setAttribute('content', prev))
            }
          } else {
            const m = document.createElement('meta')
            m.name = 'viewport'
            m.content = 'width=device-width, initial-scale=1, maximum-scale=1, ' +
              'minimum-scale=1, user-scalable=no, viewport-fit=cover'
            document.head.appendChild(m)
            cleanups.push(() => m.remove())
          }

          // ② 双击放大拦截
          let lastTouch = 0
          const onTouchEnd = (e) => {
            const now = Date.now()
            if (now - lastTouch <= 300 && e.cancelable) e.preventDefault()
            lastTouch = now
          }
          document.addEventListener('touchend', onTouchEnd, { passive: false })
          cleanups.push(() => document.removeEventListener('touchend', onTouchEnd))

          // ③ Safari 专有 pinch 手势
          const stopGesture = (e) => { if (e.cancelable) e.preventDefault() }
          ;['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => {
            document.addEventListener(ev, stopGesture, { passive: false })
            cleanups.push(() => document.removeEventListener(ev, stopGesture))
          })

          return () => cleanups.forEach((fn) => fn())
        }, 'dsh-todo-transfer: ios-zoom-guard')

        // ① 标签类型（带 guide 入口）
        ctx.effect(() =>
          tabs.register({
            id: TYPE_ID,
            kind: KIND,
            priority: 'extension',
            title: () => '待办与传输',
            guide: [
              {
                id: 'main',
                commandId: 'todo-transfer.open',
                order: 20,
                title: () => '待办与传输',
                description: () => '查看今日待办、已完成记录，并与手机互传文件',
                icon: GuideArtworkTodo,
              },
            ],
          }),
          'dsh-todo-transfer: tab type'
        )

        // ② 面板内容
        ctx.effect(() =>
          slots.inject('sidebar.right.pane.tab', () =>
            slots.register({ name: 'sidebar.right.pane.tab', key: TYPE_ID }, Panel)
          ),
          'dsh-todo-transfer: tab body'
        )

        // ③ 标签标题
        ctx.effect(() =>
          slots.inject('sidebar.right.pane.tab.title', () =>
            slots.register(
              { name: 'sidebar.right.pane.tab.title', key: TYPE_ID },
              function PanelTitle() {
                return h('span', {
                  style: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
                },
                  h('span', { className: 'dtt-tabDot' }),
                  h('span', null, '待办与传输')
                )
              }
            )
          ),
          'dsh-todo-transfer: tab title'
        )

        // ④ 输入框下方的入口按钮已按要求移除
      },
    }
  },
})
