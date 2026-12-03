# 2026-12-03 Mock Studio 1.0.2-beta 交付

> 类型：Delivery snapshot
> 状态：已构建并打包
> 日期：2026-12-03
> Owner：项目维护者
> 关联：[全局约束](../../governance/global-constraints.md)、[功能和工具清单](../../reference/mcp-capabilities.md)

## 变更摘要

1. **修复多域名 / 多项目场景下的规则遮蔽与重复冲突误报**
   - `src/core/store/validate.ts` 新增 `getEffectiveHostScope` 与 `hostScopesCanOverlap`，并与 `src/core/engine/matcher.ts` 的 `matchHostPattern` 保持同一套域名作用域语义（规则 `hosts` 优先于项目 `hostScope`，覆盖 `include`、`exclude`、通配符与不限域名）。
   - `findShadowedRules(rules, projects?)` 纳入域名作用域覆盖判断，避免不同测试域名或不同项目下的同路径规则在工作台和 MCP 工具（`create_mock`、`create_mock_from_request`、`update_rule`、`list_rule_conflicts`）中被误报为「被上方规则遮蔽而永不命中」。
   - `mcp-server/src/tools.ts` 的 `duplicateNotes` 同步复用生效域名重叠判断，不同域名/项目的同路径规则不再触发误报重复提示。
2. **测试覆盖与版本发布**
   - 新增 `tests/validate.test.ts`（12 项单元测试），覆盖多域名、通配域名、项目白名单/黑名单、规则覆盖项目作用域、以及基础规则校验。
   - `mcp-server/e2e.mjs` 新增 2 项端到端回归用例，验证不同域名同 URL 的 `create_mock` 与 `list_rule_conflicts` 不产生误报。
   - 版本号升级至 `1.0.2-beta`（扩展 manifest `version: 1.0.2`，`version_name: 1.0.2-beta`）。

## 验证记录

- 单元测试（`npm test`）：17 个测试文件，339 项通过。
- 类型检查（`npm run typecheck`）：通过。
- MCP 构建与端到端测试（`npm --prefix mcp-server run e2e`）：69 项通过。
- Release 打包（`npm run release:pack`）：产出 `release/mock-studio-extension-v1.0.2-beta.zip`、`release/mock-studio-mcp-v1.0.2-beta.mjs`、`release/INSTALL.md`。
