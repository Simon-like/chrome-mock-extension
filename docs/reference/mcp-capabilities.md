# Mock Studio 功能与 MCP 覆盖清单

频率按典型前端联调场景估算。高频指日常调试反复使用，中频指切换任务或整理规则时使用，低频指初始化、迁移或专项排查。项目暂无操作遥测。

| 插件功能 | 频率 | 原有 MCP 能力 | 补齐阶段 |
| --- | --- | --- | --- |
| 总开关（含 Alt+M 快捷键）、状态、启用数和虚拟接口数 | 高频 | 已支持 | — |
| 当前页面上下文、请求列表、URL 与 Mock 命中过滤 | 高频 | 已支持，活动页与全局查询 | — |
| 请求详情、响应预览、结构摘要、采样、原文 | 高频 | 已支持脱敏结果；页面面板还显示请求时使用的变体和生成诊断 | 4 |
| 新建覆盖规则、虚拟接口、按域名和接口路径自动归档 | 高频 | 已支持 | — |
| 按已捕获请求转规则 | 高频 | 可读详情后新建；缺少专门入口 | 4 |
| 查找规则、变体与命中统计 | 高频 | 规则摘要；缺少按项目、分组、开关筛选及完整配置 | 2 |
| 规则启停、切换生效变体 | 高频 | 已支持 | — |
| 修改响应体、状态码、延迟、响应头、超时和断网、外壳；静态、模板与动态响应 | 高频 | 已支持；多变体创建仍要求冗余 body | 2 |
| 规则名称、类型、URL 模式、请求方法、域名范围 | 高频 | 新建可配；现有规则无法修改 | 2 |
| 分组列表、组内规则统计、整组启停 | 高频 | 新建规则时可自动创建分组 | 1 |
| 创建、改名、迁移、展开折叠、排序、删除分组 | 中频 | 无专用工具 | 1 |
| 项目查找与切换；创建、改名、删除、域名包含/排除、默认外壳 | 中频 | 新建规则时可自动创建项目 | 1 |
| 规则复制、跨项目/分组移动、调整匹配优先级、删除 | 中频 | 单条删除 | 2 |
| 批量启停、移动、删除规则 | 中频 | 无 | 2 |
| 创建、复制、改名、删除与排序变体，错误场景预设 | 中频 | 创建、改名；场景可用响应参数表达 | 2 |
| 查看匹配冲突与遮蔽 | 中频 | 创建规则后检查；缺少独立查询 | 2 |
| 请求重新发送、清空采集记录 | 中频 | 无 | 4 |
| 外壳模板列表与继承（变体、分组/项目默认值） | 低频 | 可读模板与指定变体外壳 | 1 |
| JSON 导入合并/替换、导出与剪贴板导入 | 低频 | 无 | 3 |
| 采集开关、采集容量、主题、规则页长、存储占用 | 低频 | 状态可读采集开关 | 3 |
| 页面引擎与动态响应 CSP 探测 | 低频 | 无 | 4 |
| MCP 桥启停、连接状态、端口、配对码、客户端安装、请求读取与白名单 | 低频 | 部分状态可读 | 本机控制面 |
| Popup 当前页匹配视图、DevTools 列表/详情联动、复制、搜索、分页、表单输入、拖拽与面板尺寸 | 高频/中频 | 业务动作由对应工具表达 | 界面操作由 Chrome/DevTools 处理 |

分组状态根据规则计算。带保护条件的删除允许删除空组，发现空组使用独立的 `empty` 筛选。空组、全停用、部分启用和全启用分别对应 `empty`、`disabled`、`mixed`、`enabled`。全局 Mock 总开关单独返回，项目域名范围仍参与实际匹配。

相关实现入口：[Popup](../../src/hosts/popup/Popup.tsx)、[工作台](../../src/hosts/options/Options.tsx)、[DevTools](../../src/hosts/devtools/PanelApp.tsx)、[核心命令](../../src/core/command/types.ts)、[MCP 工具](../../mcp-server/src/tools.ts)。

## 当前工具参考

阶段 1–4 已接入。工具参数名采用下划线形式，返回的数据字段沿用扩展的驼峰命名。

| 类别 | 工具 | 关键参数与行为 |
| --- | --- | --- |
| 全局与页面 | `get_status`、`set_global_enabled`、`get_page_context` | 页面上下文对应最后聚焦窗口的活动标签页，附近期请求与站点匹配规则摘要 |
| 采集详情 | `list_recent_requests`、`get_request_detail` | 列表默认跨标签页，可用 `active_tab` 限定活动页，并按 URL 或 Mock 状态过滤；详情 `schema` 提供结构，`sample` 和 `full` 支持续读，每次最多 64 KiB；含请求时命中的变体和可用诊断 |
| 从请求生成规则 | `create_mock_from_request` | `id` 为请求 ID，默认带空数据和报错预设。支持 `group_name` / `project_name` 语义自动归档。使用脱敏响应，截断时须提供完整 `body` |
| 处理请求记录 | `replay_request`、`clear_requests` | 重放按 `id` 在活动标签页原始可见文档发起；清理默认 `active_tab`，`all` 清空全部标签页 |
| 引擎诊断 | `get_page_engine_status`、`probe_dynamic_support` | 查看引擎注入和命中统计；CSP 探测只在用户明确要求时调用 |
| 查找项目 | `list_projects`、`set_active_project` | 项目列表返回 ID、规则/分组数及当前选择；传 `id: null` 打开未归档视图 |
| 编辑项目 | `create_project`、`update_project`、`delete_project` | 支持 `host_scope: { mode, patterns }` 和 `default_shell_template_id`；默认 `detach`，可明确传 `cascade` 删除子项 |
| 查找分组 | `list_groups` | `project_id: null` 只查全局分组，省略查所有项目；可按 `state` 筛选 |
| 编辑分组 | `create_group`、`update_group`、`toggle_group`、`reorder_group`、`delete_group` | 整组启停作用于组内规则。未分组使用 `id: null`，可用 `project_id` 限定范围。删除默认 `detach` 保留规则，显式 `cascade` 同删规则；`only_disabled: true` 在写入时确认组内没有启用规则 |
| 查找规则 | `list_rules`、`get_rule`、`list_rule_conflicts` | 列表按 `project_id`、`group_id`、`enabled`、`url_filter` 筛选；详情可只取一个 `variant_id`；冲突工具返回可能的匹配遮蔽 |
| 新建及编辑规则 | `create_mock`、`update_rule` | 创建可传 `body` 或非空 `variants`；自动分组按「`group_name` → 页面标题 → 规则名前缀 → URL 业务路径 → `分组 01`」5 级语义降级（上限 16 字），默认不自动建域名项目，仅显式传语义 `project_name`（上限 14 字，拒绝裸域名）时创建项目；编辑现有规则的名称、类型与匹配字段 |
| 规则启停与优先级 | `toggle_mock`、`toggle_rules`、`reorder_rule`、`duplicate_rule` | 排序采用规则列表中的全局零基 `index`，索引越小越先匹配。复制会生成新规则和变体 ID |
| 归档与删除规则 | `move_rules`、`delete_mock`、`delete_rules` | 批量操作传规则 `ids`；指定具体分组时项目跟随分组，只指定项目会移到该项目的未分组 |
| 变体 | `add_variant`、`update_mock`、`set_active_variant`、`reorder_variant`、`delete_variant` | 添加时省略 `body` 可复制当前变体并覆盖指定字段；排序从零开始；删除生效变体后回落到剩余的第一个，至少保留一个变体 |
| 响应外壳 | `list_shell_templates` | 查询模板 ID；变体 `shell_template_id: null` 或省略时可继承默认外壳，`shell-raw` 返回裸数据 |
| 应用设置 | `get_settings`、`update_settings` | 可写主题、页长、采集开关与容量。请求读取开关、白名单和 MCP 配对由扩展界面配置 |
| 配置迁移 | `export_mock_config`、`import_mock_config` | 导出 Mock 数据和响应内容，不含本机设置。导入默认 `merge`，`replace` 替换 Mock 数据；两种模式均保留本机设置 |

重放使用浏览器本地快照，真实请求参数、请求头和请求体留在扩展内。读取权限关闭、请求域名被过滤、原始文档已离开或请求体无法序列化时，重放会拒绝。已提交重放可以通过请求列表查看结果。

`get_rule` 与配置导出会返回规则中保存的响应内容。上述采集工具返回的是脱敏的请求记录。

## 验证

- `npm test` 验证规则引擎、迁移、分组、变体、脱敏与详情分段。
- `npm --prefix mcp-server run e2e` 通过 MCP stdio、WebSocket 和真实 reducer 验证工具及写入语义，包括旧扩展无法忽略删除保护。
- 升级后执行 `npm run build` 并重新加载扩展，再用本地测试接口验证采集、重放、跳转后拒绝重放与 CSP 探测。
