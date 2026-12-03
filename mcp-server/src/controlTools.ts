import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Command, CommandResult } from '../../src/core/command/types.js';
import { HTTP_METHODS, type MockStore } from '../../src/core/types.js';
import { estimateStoreBytes, LOCAL_STORAGE_QUOTA_BYTES } from '../../src/core/store/storageUsage.js';
import { findShadowedRules } from '../../src/core/store/validate.js';

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export interface ControlContext {
  getState: () => Promise<MockStore>;
  dispatch: (command: Command) => Promise<CommandResult>;
  guard: <A extends object>(fn: (args: A) => Promise<ToolResult>) => (args: A) => Promise<ToolResult>;
}

const id = z.string().min(1);
const name = z.string().trim().min(1);
const index = z.number().int().nonnegative();
const scope = z.object({ mode: z.enum(['include', 'exclude']), patterns: z.array(name) });
const shell = id.nullable().optional().describe('外壳 ID 来自 list_shell_templates，null 清除默认外壳');
const cascade = z.enum(['detach', 'cascade']).optional();
const destructive = { destructiveHint: true };
const readOnly = { readOnlyHint: true };

export const toolJson = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

export function registerOrganizationTools(server: McpServer, { getState, dispatch, guard }: ControlContext) {
  server.registerTool('list_projects', {
    description: '列出项目 ID、域名范围、默认外壳、当前选中项目及项目内规则与分组数量。',
    annotations: readOnly,
  }, guard(async () => {
    const store = await getState();
    return toolJson({
      activeProjectId: store.activeProjectId,
      projects: store.projects.map((project) => ({
        ...project,
        ruleCount: store.rules.filter((rule) => rule.projectId === project.id).length,
        groupCount: store.groups.filter((group) => group.projectId === project.id).length,
      })),
    });
  }));

  server.registerTool('create_project', {
    description: '创建项目，可同时设置域名范围和默认外壳。activate 默认为 true，设为 false 时保留当前选择。',
    inputSchema: { name, activate: z.boolean().optional(), host_scope: scope.optional(), default_shell_template_id: shell },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'CREATE_PROJECT',
    payload: {
      name: a.name,
      activate: a.activate,
      hostScope: a.host_scope,
      defaultShellTemplateId: a.default_shell_template_id,
    },
  }))));

  server.registerTool('update_project', {
    description: '修改已有项目的名称、包含或排除域名范围、默认响应外壳。项目 ID 来自 list_projects。',
    inputSchema: { id, name: name.optional(), host_scope: scope.optional(), default_shell_template_id: shell },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'UPDATE_PROJECT',
    payload: {
      id: a.id,
      patch: {
        ...(a.name !== undefined ? { name: a.name } : {}),
        ...(a.host_scope !== undefined ? { hostScope: a.host_scope } : {}),
        ...(a.default_shell_template_id !== undefined ? { defaultShellTemplateId: a.default_shell_template_id } : {}),
      },
    },
  }))));

  server.registerTool('set_active_project', {
    description: '切换工作台当前查看的项目，id 为 null 时查看未归档规则。项目选择不改变规则的匹配范围。',
    inputSchema: { id: id.nullable() },
  }, guard(async (a) => toolJson(await dispatch({ type: 'SET_ACTIVE_PROJECT', payload: a }))));

  server.registerTool('delete_project', {
    description: '删除项目。默认 detach，保留并解除分组和规则的项目归属；cascade 同时删除项目内的分组和规则。',
    inputSchema: { id, cascade },
    annotations: destructive,
  }, guard(async (a) => toolJson(await dispatch({ type: 'DELETE_PROJECT', payload: a }))));

  server.registerTool('list_groups', {
    description: '列出分组及规则启停统计，可筛选项目或状态。清理全停用分组时查 disabled，可另查空组 empty。',
    inputSchema: {
      project_id: id.nullable().optional().describe('省略查看所有项目，null 只看全局分组'),
      state: z.enum(['empty', 'disabled', 'mixed', 'enabled']).optional(),
    },
    annotations: readOnly,
  }, guard(async (a) => {
    const store = await getState();
    const counts = new Map<string, { ruleCount: number; enabledRuleCount: number }>();
    for (const rule of store.rules) {
      if (rule.groupId === null) continue;
      const count = counts.get(rule.groupId) ?? { ruleCount: 0, enabledRuleCount: 0 };
      count.ruleCount++;
      if (rule.enabled) count.enabledRuleCount++;
      counts.set(rule.groupId, count);
    }
    const projectNames = new Map(store.projects.map((project) => [project.id, project.name]));
    const groups = store.groups.map((group, index) => {
      const { ruleCount, enabledRuleCount } = counts.get(group.id) ?? { ruleCount: 0, enabledRuleCount: 0 };
      let state = 'mixed';
      if (ruleCount === 0) state = 'empty';
      else if (enabledRuleCount === 0) state = 'disabled';
      else if (ruleCount === enabledRuleCount) state = 'enabled';
      return {
        ...group,
        index,
        projectName: group.projectId === null ? null : projectNames.get(group.projectId) ?? null,
        ruleCount,
        enabledRuleCount,
        state,
      };
    }).filter((group) =>
      (a.project_id === undefined || group.projectId === a.project_id) &&
      (a.state === undefined || a.state === group.state),
    );
    return toolJson({ globalEnabled: store.enabled, total: groups.length, groups });
  }));

  server.registerTool('create_group', {
    description: '在项目内创建分组。project_id 可通过 list_projects 查询，省略或传 null 创建全局分组。',
    inputSchema: { name, project_id: id.nullable().optional() },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'CREATE_GROUP',
    payload: { name: a.name, projectId: a.project_id },
  }))));

  server.registerTool('update_group', {
    description: '分组改名、折叠、设置默认外壳或跨项目迁移。迁移时组内规则一起移动，project_id 为 null 时移至全局。',
    inputSchema: {
      id,
      name: name.optional(),
      project_id: id.nullable().optional(),
      collapsed: z.boolean().optional(),
      default_shell_template_id: shell,
    },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'UPDATE_GROUP',
    payload: {
      id: a.id,
      patch: {
        ...(a.name !== undefined ? { name: a.name } : {}),
        ...(a.project_id !== undefined ? { projectId: a.project_id } : {}),
        ...(a.collapsed !== undefined ? { collapsed: a.collapsed } : {}),
        ...(a.default_shell_template_id !== undefined ? { defaultShellTemplateId: a.default_shell_template_id } : {}),
      },
    },
  }))));

  server.registerTool('toggle_group', {
    description: '启用或停用组内所有规则。id 为 null 时操作未分组规则，可用 project_id 限定项目，传 null 仅操作全局规则。',
    inputSchema: {
      id: id.nullable(),
      enabled: z.boolean(),
      project_id: id.nullable().optional().describe('仅在 id 为 null 时适用'),
    },
  }, guard(async (a) => {
    if (a.id !== null && a.project_id !== undefined) throw new Error('project_id 仅用于未分组规则');
    return toolJson(await dispatch({
      type: 'TOGGLE_GROUP',
      payload: { id: a.id, enabled: a.enabled, projectId: a.project_id },
    }));
  }));

  server.registerTool('reorder_group', {
    description: '调整分组展示位置，to_index 是 list_groups 返回的全局零基索引，分组顺序只影响展示。',
    inputSchema: { id, to_index: index },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'REORDER_GROUP', payload: { id: a.id, toIndex: a.to_index },
  }))));

  server.registerTool('delete_group', {
    description: '删除一个分组。默认 detach，保留规则并移到未分组；cascade 同时删除组内规则。only_disabled 为 true 时，写入前若仍有启用规则则拒绝。',
    inputSchema: { id, cascade, only_disabled: z.boolean().optional() },
    annotations: destructive,
  }, guard(async (a) => toolJson(await dispatch({
    type: 'DELETE_GROUP',
    payload: { id: a.id, cascade: a.cascade, onlyDisabled: a.only_disabled },
  }))));
}

export function registerRuleControlTools(server: McpServer, { getState, dispatch, guard }: ControlContext) {
  const ids = z.array(id).nonempty().describe('规则 ID 列表，来自 list_rules');
  const variant = { rule_id: id, variant_id: id };
  server.registerTool('get_rule', {
    description: '按 ID 查询规则完整配置，含匹配条件、响应源码、变体列表和命中统计。可指定单个变体以缩小结果。',
    inputSchema: { id, variant_id: id.optional() },
    annotations: readOnly,
  }, guard(async (a) => {
    const rule = (await getState()).rules.find((item) => item.id === a.id);
    if (!rule) throw new Error('规则不存在');
    if (a.variant_id === undefined) return toolJson(rule);
    const variants = rule.variants.filter((item) => item.id === a.variant_id);
    if (!variants.length) throw new Error('变体不存在');
    return toolJson({ ...rule, variants });
  }));

  server.registerTool('update_rule', {
    description: '更新规则名称、类型和匹配条件。省略的字段保留原值，清空 methods 或 hosts 用空数组。',
    inputSchema: {
      id,
      name: name.optional(),
      kind: z.enum(['override', 'virtual']).optional(),
      url: name.optional(),
      url_mode: z.enum(['contains', 'wildcard', 'regex']).optional(),
      methods: z.array(z.enum(HTTP_METHODS)).optional(),
      hosts: z.array(name).optional(),
    },
  }, guard(async (a) => {
    await dispatch({
      type: 'UPDATE_RULE',
      payload: {
        id: a.id,
        patch: {
          ...(a.name !== undefined ? { name: a.name } : {}),
          ...(a.kind !== undefined ? { kind: a.kind } : {}),
        },
        matchPatch: {
          ...(a.url !== undefined ? { url: a.url } : {}),
          ...(a.url_mode !== undefined ? { urlMode: a.url_mode } : {}),
          ...(a.methods !== undefined ? { methods: a.methods } : {}),
          ...(a.hosts !== undefined ? { hosts: a.hosts } : {}),
        },
      },
    });
    const store = await getState();
    return toolJson({ ok: true, conflicts: ruleConflicts(store).filter(
      (entry) => entry.ruleId === a.id || entry.shadowedById === a.id,
    ) });
  }));

  server.registerTool('list_rule_conflicts', {
    description: '检查启用规则的匹配遮蔽，返回被遮蔽规则以及匹配优先级更高的规则 ID。',
    annotations: readOnly,
  }, guard(async () => toolJson({ conflicts: ruleConflicts(await getState()) })));

  server.registerTool('duplicate_rule', {
    description: '复制已有规则及全部响应变体，生成新的 ID。副本在原规则之后，继承原有启停和归属。',
    inputSchema: { id },
  }, guard(async (a) => toolJson(await dispatch({ type: 'DUPLICATE_RULE', payload: a }))));

  server.registerTool('reorder_rule', {
    description: '修改规则的匹配优先级，to_index 为 list_rules 的全局零基索引。越靠前越先匹配。',
    inputSchema: { id, to_index: index },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'REORDER_RULE', payload: { id: a.id, toIndex: a.to_index },
  }))));

  server.registerTool('toggle_rules', {
    description: '一次启用或停用多条规则，规则 ID 来自 list_rules，传一个 ID 也可以。',
    inputSchema: { ids, enabled: z.boolean() },
  }, guard(async (a) => toolJson(await dispatch({ type: 'TOGGLE_RULES', payload: a }))));

  server.registerTool('move_rules', {
    description: '移动一条或多条规则并保持优先级。group_id 为具体分组时项目随分组；只指定 project_id 则移到该项目的未分组。',
    inputSchema: {
      ids,
      project_id: id.nullable().optional().describe('null 表示全局'),
      group_id: id.nullable().optional().describe('null 移出分组，省略项目时保留各规则的项目归属'),
    },
  }, guard(async (a) => {
    if (a.group_id === undefined && a.project_id === undefined) throw new Error('请指定项目或分组');
    if (typeof a.group_id === 'string' && a.project_id !== undefined) {
      throw new Error('选择具体分组时，项目由分组决定');
    }
    return toolJson(await dispatch({
      type: 'MOVE_RULES',
      payload: { ids: a.ids, groupId: a.group_id ?? null, projectId: a.project_id },
    }));
  }));

  server.registerTool('delete_rules', {
    description: '一次删除指定的多条规则及其变体。规则 ID 来自 list_rules，传一个 ID 也可以。',
    inputSchema: { ids },
    annotations: destructive,
  }, guard(async (a) => toolJson(await dispatch({ type: 'DELETE_RULES', payload: a }))));

  server.registerTool('delete_variant', {
    description: '删除规则中的一个变体。至少保留一个变体，删除生效变体时切换到剩余的第一个。',
    inputSchema: variant,
    annotations: destructive,
  }, guard(async (a) => toolJson(await dispatch({
    type: 'DELETE_VARIANT', payload: { ruleId: a.rule_id, variantId: a.variant_id },
  }))));

  server.registerTool('reorder_variant', {
    description: '调整变体展示顺序，to_index 为规则内的零基索引，当前生效变体由 ID 决定。',
    inputSchema: { ...variant, to_index: index },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'REORDER_VARIANT', payload: { ruleId: a.rule_id, variantId: a.variant_id, toIndex: a.to_index },
  }))));
}

function ruleConflicts(store: MockStore) {
  return [...findShadowedRules(store.rules, store.projects)].map(([ruleId, shadowedById]) => ({
    ruleId,
    shadowedById,
  }));
}

export function registerSettingsTools(server: McpServer, { getState, dispatch, guard }: ControlContext) {
  server.registerTool('get_settings', {
    description: '查看界面主题、规则页长、请求采集设置和本地存储用量，以及当前请求读取权限状态。',
    annotations: readOnly,
  }, guard(async () => {
    const store = await getState();
    const { theme, pageSize, captureEnabled, captureMaxCount, aiReadEnabled, aiHostWhitelist } = store.settings;
    return toolJson({
      theme, pageSize, captureEnabled, captureMaxCount, aiReadEnabled, aiHostWhitelist,
      storageUsedBytes: estimateStoreBytes(store),
      storageLimitBytes: LOCAL_STORAGE_QUOTA_BYTES,
    });
  }));

  server.registerTool('update_settings', {
    description: '修改主题、分页和请求采集设置。请求读取权限、白名单和 MCP 连接设置由扩展界面配置。',
    inputSchema: {
      theme: z.enum(['signal', 'circuit', 'slate']).optional(),
      page_size: z.number().int().min(5).max(100).optional(),
      capture_enabled: z.boolean().optional(),
      capture_max_count: z.number().int().min(20).max(2000).optional(),
    },
  }, guard(async (a) => toolJson(await dispatch({
    type: 'UPDATE_SETTINGS',
    payload: { patch: {
      ...(a.theme !== undefined ? { theme: a.theme } : {}),
      ...(a.page_size !== undefined ? { pageSize: a.page_size } : {}),
      ...(a.capture_enabled !== undefined ? { captureEnabled: a.capture_enabled } : {}),
      ...(a.capture_max_count !== undefined ? { captureMaxCount: a.capture_max_count } : {}),
    } },
  }))));

  server.registerTool('export_mock_config', {
    description: '导出可重新导入的 Mock 配置，含项目、分组、规则、响应模板和全局开关。返回配置中的响应原文。',
    annotations: readOnly,
  }, guard(async () => {
    const { schemaVersion, enabled, activeProjectId, rules, projects, groups, shellTemplates } = await getState();
    return toolJson({ schemaVersion, enabled, activeProjectId, rules, projects, groups, shellTemplates });
  }));

  server.registerTool('import_mock_config', {
    description: '导入 Mock 配置。merge 按 ID 合并，replace 替换 Mock 配置。两种模式都保留本机设置和配对配置。',
    inputSchema: {
      config: z.object({ rules: z.array(z.record(z.unknown())) }).passthrough(),
      mode: z.enum(['merge', 'replace']).optional().describe('默认 merge，replace 会覆盖已有 Mock 配置'),
    },
    annotations: destructive,
  }, guard(async (a) => toolJson(await dispatch({
    type: 'IMPORT_STORE',
    payload: { raw: a.config, mode: a.mode ?? 'merge', preserveSettings: true },
  }))));
}
