/**
 * dsh-todo-transfer — host half.
 *
 * 职责：把后端地址注入到浏览器端，让 Client 半知道该 fetch 哪里。
 *
 * 后端（server/ 目录）默认监听 http://127.0.0.1:8450。如果部署在别处，
 * 在 cordis.patch.yml 里覆盖 apiBase：
 *
 *   - id: dsh-todo-transfer
 *     name: dsh-todo-transfer
 *     config:
 *       apiBase: https://my-host.example.com:8450
 *
 * Client 半读取 globalThis.__DSH_TODO_API__；这里在 apply 时写入它。
 */
export const name = 'dsh-todo-transfer'

/**
 * Config 用 schemastery schema（与 statusline-plus / dsh-notify 一致）。
 * schemastery 由 DSH 宿主内置（宿主自身与全部官方插件依赖它），
 * 因此不列入 package.json 的 dependencies —— 它永远可 require。
 *
 * 零依赖的含义：不引入 schemastery 之外的任何第三方包。
 */
let _Schema = null
function SchemaOf() {
  if (!_Schema) {
    // 延迟 require：宿主加载时 schemastery 一定已在模块表里
    _Schema = require('@deepseek-ai/schemastery')
  }
  return _Schema
}

export function apply(ctx, config) {
  let apiBase = 'http://127.0.0.1:8450'
  try {
    const Schema = SchemaOf()
    const cfg = Schema.object({
      apiBase: Schema.string().default('http://127.0.0.1:8450')
        .description('待办与传输后端的基础地址'),
    })(config ?? {})
    apiBase = String(cfg.apiBase || apiBase).replace(/\/+$/, '')
  } catch {
    // schema 解析失败（理论上不该发生）时用原始值回落
    const raw = (config && typeof config === 'object') ? config : {}
    apiBase = String(raw.apiBase || apiBase).replace(/\/+$/, '')
  }

  // 暴露给浏览器端。Client 半在模块加载时读这个值。
  // 用 ctx.effect 保证卸载时还原。
  ctx.effect(() => {
    const prev = globalThis.__DSH_TODO_API__
    globalThis.__DSH_TODO_API__ = apiBase
    return () => {
      if (prev === undefined) delete globalThis.__DSH_TODO_API__
      else globalThis.__DSH_TODO_API__ = prev
    }
  }, 'dsh-todo-transfer: inject apiBase')
}
