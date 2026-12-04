# 2026-12-04 Mock Studio 1.0.3-beta 交付

> 类型：Delivery snapshot
> 状态：已构建并打包
> 日期：2026-12-04
> Owner：项目维护者
> 关联：[全局约束](../../governance/global-constraints.md)、[功能和工具清单](../../reference/mcp-capabilities.md)

## 变更摘要

1. **统一非默认端口（如 `localhost:5173`、`dev.example.com:8080`）的域名匹配、冲突校验与页面规则识别**
   - `src/core/engine/matcher.ts` 新增 `splitHostPort` 并在 `matchHostPattern` 中显式处理可选端口：规则或项目未写端口时（如 `localhost`、`*.example.com`）自动匹配该域名下的任意端口；显式指定端口时（如 `localhost:5173`、`*:5173`）仅匹配同一端口。同步在 `clearMatcherCache` 中清理 `hostGlobCache`。
   - `src/core/store/validate.ts` 的 `hostPatternCovers` 与 `hostPatternsCanOverlap` 同步端口语义：同主机不同端口（如 `localhost:5173` 与 `localhost:3000`）互不重叠、不误报重复或遮蔽；不带端口的 `localhost` 正确识别为覆盖 `localhost:5173`（反之不覆盖）。
   - `src/core/store/organize.ts` 的 `hostFromPageUrl` 改用 `url.host`（标准 80/443 自动省略端口，非默认端口保留 `host:port`），与 `normalizeRequest` / `captureToRuleDraft` 对齐；`src/hosts/popup/Popup.tsx` 复用 `hostFromPageUrl`，修复本地开发页抓包转 Mock 后 Popup「本页规则」及 MCP `get_page_context.pageRules` 漏显问题。
2. **测试覆盖与版本发布**
   - 补充 `tests/matcher.test.ts`、`tests/validate.test.ts`、`tests/pageRules.test.ts`、`tests/organize.test.ts` 单元测试（共新增 6 项）及 `mcp-server/e2e.mjs` 同主机不同端口回归用例（新增 2 项）。
   - 版本号升级至 `1.0.3-beta`（扩展 manifest `version: 1.0.3`，`version_name: 1.0.3-beta`）。

## 验证记录

- 单元测试（`npm test`）：17 个测试文件，345 项通过。
- 类型检查（`npm run typecheck`）：通过。
- MCP 构建与端到端测试（`npm --prefix mcp-server run e2e`）：71 项通过。
- Release 打包（`npm run release:pack`）：产出 `release/mock-studio-extension-v1.0.3-beta.zip`、`release/mock-studio-mcp-v1.0.3-beta.mjs`、`release/INSTALL.md`。
