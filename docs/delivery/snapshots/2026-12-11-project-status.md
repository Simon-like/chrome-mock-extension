# 2026-12-11 Mock Studio 1.0.4-beta 交付

> 类型：Delivery snapshot
> 状态：已构建并打包
> 日期：2026-12-11
> Owner：项目维护者
> 关联：[全局约束](../../governance/global-constraints.md)、[ADR-0003 MCP 本地桥安全边界](../../architecture/decisions/ADR-0003-local-mcp-bridge-security.md)

## 变更摘要

1. **封堵 MCP 出站请求脱敏（G-07）的多处边界逃逸**
   - `src/core/mcp/redact.ts` 的 `redactValue` 补齐数组内字符串元素与顶层字符串的按值脱敏，并在超出递归深度上限（`MAX_DEPTH`）时对未展开的复杂对象/数组保守打码（`[REDACTED]`）而非原样透传。
   - `redactUrl` 改为逐条遍历 `searchParams.entries()`，修复同名查询参数第二项起绕过检测的问题；新增 URL `username`/`password`（userinfo）及 OAuth/SPA `#hash` 片段脱敏，非法 URL 兜底同步截断 `?` 与 `#`。
   - `redactText` 新增残缺/单行 JSON `"key": value`（含在 256 KiB 采集上限处被截断未闭合的字符串）、裸 `Bearer <token>`、裸邮箱、大陆手机号与身份证号打码，并收紧 `key=value` 右边界避免吞掉 HTML/JSON 引号；同步增强 `looksLikeSecret` 识别 `Bearer <token>`，收紧 `CN_ID` 为合法出生年月形态以避免误伤 18 位雪花 ID。
2. **测试覆盖与版本发布**
   - 补充 `tests/redact.test.ts` 单元测试（新增 9 项，共 50 项）及 `mcp-server/e2e.mjs` 截断 JSON / 数组 PII / OAuth hash URL 端到端回归用例（新增 1 项）。
   - 版本号升级至 `1.0.4-beta`（扩展 manifest `version: 1.0.4`，`version_name: 1.0.4-beta`）。

## 验证记录

- 单元测试（`npm test`）：17 个测试文件，354 项通过。
- 类型检查（`npm run typecheck`）：通过。
- MCP 构建与端到端测试（`npm --prefix mcp-server run e2e`）：72 项通过。
- Release 打包（`npm run release:pack`）：产出 `release/mock-studio-extension-v1.0.4-beta.zip`、`release/mock-studio-mcp-v1.0.4-beta.mjs`、`release/INSTALL.md`。
