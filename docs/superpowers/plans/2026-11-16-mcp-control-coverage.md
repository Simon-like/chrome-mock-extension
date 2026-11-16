# Mock Studio MCP 控制覆盖实施计划

目标是让 AI 通过项目、分组、规则和变体的明确 ID 完成完整的日常 Mock 调试。当前覆盖和频率见 [能力清单](../../reference/mcp-capabilities.md)。

所有状态变更复用 Command 和现有串行写通道。扩展端继续执行请求读取开关、域名白名单和脱敏，详见 [全局约束](../../governance/global-constraints.md)。

- [x] 阶段 1。注册项目与分组列表和写操作。扩展 `DELETE_GROUP` 接受可选的 `onlyDisabled`，在串行写入时检查是否有启用规则。覆盖空组、混合状态、默认保留规则和显式级联删除。
- [x] 阶段 2。扩展 `list_rules`，新增详细读取与规则匹配编辑。映射单条排序、复制、批量移动/启停/删除以及变体删除和排序。在 e2e 调用中校验真实 reducer 的状态变化。
- [x] 阶段 3。MCP 快照导入替换保留本机设置。导出排除配对设置，设置工具只暴露应用与采集字段，MCP 连接和请求读取权限由扩展界面配置。
- [x] 阶段 4。通过扩展桥补齐请求工作流。按可见记录 ID 转规则，保留采集权限检查，复用页面中的请求执行和 CSP 探测。以 Chrome 验证页面相关操作。
- [x] 更新使用指南与工具参考。运行 `npm test`、`npm run build`、`npm --prefix mcp-server run e2e` 和 `git diff --check`。
