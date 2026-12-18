# 2026-12-18 Mock Studio 1.0.5-beta 交付

> 类型：Delivery snapshot
> 状态：已构建并打包
> 日期：2026-12-18
> Owner：项目维护者
> 关联：[全局约束](../../governance/global-constraints.md)（G-02、G-05）、[ADR-0001 拦截策略](../../architecture/decisions/ADR-0001-interception-strategy.md)

## 变更摘要

1. **修复 MAIN world 拦截引擎（`src/hosts/inject/index.ts`）空响应体状态码崩溃与请求生命周期保真度**
   - `fetch` 命中 `204` / `205` / `304`（Fetch 规范 null-body 状态码）规则时传 `null` 构造 `Response`，避免因默认响应体 `{}` 触发 `TypeError: Response with null body status cannot have body`；同步补齐 `205 Reset Content`、`304 Not Modified` 状态文案，并对齐 XHR 空响应体语义。
   - `fetch` 补齐 `AbortSignal` 支持（同时兼容 `init.signal` 与 `Request.signal`）：调用前已取消的 signal 立即 reject 且不触发真实请求；`delayMs` 延迟、`behavior: 'timeout'` 挂起及 `behavior: 'networkError'` 延迟期间响应 `abort` 事件并透传 `signal.reason`（含 `AbortSignal.timeout()` 的 `TimeoutError`），结束后清理定时器与监听器。
   - `XMLHttpRequest` 补齐 `abort()` 拦截与客户端 `xhr.timeout` 定时触发（适配 Axios 取消与超时测试）；响应属性改为在 `delayMs` 到期时再切到 `readyState = 4`，避免延迟期间状态提前就绪，并在复用同一 XHR 实例重新 `open()` 时清理历史 Mock 实例属性与在途定时器。
2. **测试覆盖与版本发布**
   - 补充 `tests/inject.test.ts` 单元测试（新增 10 项，共 33 项），覆盖 `204`/`205`/`304`、Fetch `AbortSignal` 各类取消与超时路径、XHR `abort()`、`xhr.timeout` 与 `readyState` 时序。
   - 版本号升级至 `1.0.5-beta`（扩展 manifest `version: 1.0.5`，`version_name: 1.0.5-beta`）。

## 验证记录

- 单元测试（`npm test`）：17 个测试文件，364 项通过。
- 类型检查（`npm run typecheck`）：通过。
- MCP 构建与端到端测试（`npm --prefix mcp-server run e2e`）：72 项通过。
- Release 打包（`npm run release:pack`）：产出 `release/mock-studio-extension-v1.0.5-beta.zip`、`release/mock-studio-mcp-v1.0.5-beta.mjs`、`release/INSTALL.md`。
