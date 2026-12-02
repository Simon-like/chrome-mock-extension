# 2026-12-02 Mock Studio 1.0.1-beta 交付

> 类型：Delivery snapshot
> 状态：已构建并打包
> 日期：2026-12-02
> Owner：项目维护者
> 关联：[功能和工具清单](../../reference/mcp-capabilities.md)、[MCP 使用指南](../../guides/mcp-usage.md)

## 变更摘要

1. **MCP 语义自动分组与可选项目归属**
   - `create_mock` 与 `create_mock_from_request` 新增 `group_name`、`project_name` 可选参数，并同步更新 MCP `instructions` 与 Prompts 指引。
   - 新增 5 级分组语义降级链路（`resolveAutoGroupName`，上限 16 字）：AI 对话总结 `group_name` → 活动页面 `<title>` 清洗提取 → 规则名模块前缀 → URL 业务路径段（跳过 `unified`/`bff`/`gateway`/`api` 等技术前缀）→ 保底 `分组 01`，确保新建接口始终有分组。
   - 不再按域名自动创建项目（避免产生大量 `host:port` 无语义项目）；已存在匹配域名的项目继续自动复用，仅在对话具有强项目倾向并传入简短语义 `project_name`（上限 14 字，自动拒绝裸域名/IP/端口）时创建并绑定项目。
2. **工作台批量操作与删除确认优化**
   - 规则列表选择入口升级为「批量操作」，批量选择与操作严格限定在当前可见/过滤后的规则集合，切换项目自动退出选择态。
   - 批量删除新增 `ConfirmRulesDelete` 确认弹窗，展示待删规则数量与清单，降低误删风险。
3. **Antigravity 本地 MCP 接入与文档维护**
   - 验证 Antigravity 通过 `~/.gemini/config/mcp_config.json` 接入本地 `mock-studio-mcp`，同步更新 [MCP 使用指南](../../guides/mcp-usage.md) 与 [功能与工具清单](../../reference/mcp-capabilities.md)。
   - 版本号升级至 `1.0.1-beta`（扩展 manifest `version: 1.0.1`，`version_name: 1.0.1-beta`）。

## 验证记录

- 单元测试（`npm test`）：16 个测试文件，327 项通过。
- 类型检查（`npm run typecheck`）：通过。
- MCP 构建与端到端测试（`npm --prefix mcp-server run e2e`）：67 项通过。
- Release 打包（`npm run release:pack`）：产出 `release/mock-studio-extension-v1.0.1-beta.zip`、`release/mock-studio-mcp-v1.0.1-beta.mjs`、`release/INSTALL.md`。
