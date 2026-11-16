import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BridgeTransport } from './bridge.js';
import { toolJson, type ControlContext } from './controlTools.js';

export function registerPageTools(server: McpServer, bridge: BridgeTransport, guard: ControlContext['guard']) {
  const request: BridgeTransport['request'] = async (message) => {
    try {
      return await bridge.request(message);
    } catch (error) {
      if ((error as Error).message.includes('未知的请求类型')) {
        throw new Error('该操作需要更新并重新加载 Chrome 中的 Mock Studio 扩展');
      }
      throw error;
    }
  };

  server.registerTool('clear_requests', {
    description: '清空本地请求记录。默认只清当前活动标签页，scope=all 清空所有标签页的记录。',
    inputSchema: { scope: z.enum(['active_tab', 'all']).optional() },
    annotations: { destructiveHint: true },
  }, guard(async (a) => {
    const scope = a.scope ?? 'active_tab';
    const data = await request({ type: 'CLEAR_CAPTURES', scope });
    if (data.kind !== 'capturesCleared') throw new Error('扩展未返回清空结果');
    return toolJson({ ok: true, scope });
  }));

  server.registerTool('replay_request', {
    description: '用户明确要求重新发送时调用。按请求 ID 在当前活动标签页的原始页面使用已有请求快照重发，可能触发真实业务操作。返回是否已发起。',
    inputSchema: { id: z.string().min(1).describe('来自 get_page_context 或 list_recent_requests 的请求 ID') },
    annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, guard(async (a) => {
    const data = await request({ type: 'REPLAY_CAPTURE', captureId: a.id });
    if (data.kind !== 'captureReplayed') throw new Error('扩展未返回重放结果');
    return toolJson({ queued: true, note: '可用 list_recent_requests 查看新请求的结果' });
  }));

  server.registerTool('get_page_engine_status', {
    description: '查看当前活动页面的引擎状态、已拦截数、Mock 命中数、规则加载前漏掉的请求数。',
    annotations: { readOnlyHint: true },
  }, guard(async () => {
    const data = await request({ type: 'GET_ENGINE_STATUS' });
    if (data.kind !== 'engineStatus') throw new Error('扩展未返回页面引擎状态');
    return toolJson(data.stats ? { injected: true, ...data.stats } : { injected: false });
  }));

  server.registerTool('probe_dynamic_support', {
    description: '仅在用户明确要求时探测当前页面是否允许执行动态响应 JS。执行探测可能产生站点 CSP 违规事件。',
  }, guard(async () => {
    const data = await request({ type: 'PROBE_DYNAMIC_SUPPORT' });
    if (data.kind !== 'dynamicSupport') throw new Error('扩展未返回探测结果');
    return toolJson(data.result);
  }));
}
