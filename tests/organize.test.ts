import { describe, expect, it } from 'vitest';
import { createDefaultStore, createRuleDraft, materializeRule } from '../src/core/store/defaults.js';
import {
  deriveGroupName,
  deriveGroupNameFromPageTitle,
  deriveGroupNameFromRuleName,
  FALLBACK_GROUP_NAME,
  findProjectByHosts,
  GROUP_NAME_MAX_LENGTH,
  hostFromPageUrl,
  isRawHostLike,
  normalizeSemanticProjectName,
  organizeLegacyRules,
  PROJECT_NAME_MAX_LENGTH,
  resolveAutoGroupName,
  sanitizeSemanticName,
} from '../src/core/store/organize.js';

function ids() {
  let index = 0;
  return () => `generated-${++index}`;
}

describe('deriveGroupName', () => {
  it('跳过网关与版本前缀，选择第一个业务路径段', () => {
    expect(deriveGroupName('/gateway/api/jinying/requirement/query')).toBe('jinying');
    expect(deriveGroupName('/api/gw2/generic/jkActivity/newh5/m/query')).toBe('jkActivity');
  });

  it('无法识别业务路径时回落到其他接口', () => {
    expect(deriveGroupName('/api/v2')).toBe('其他接口');
  });
});

describe('organizeLegacyRules', () => {
  it('按 hosts 创建项目并按 URL 创建分组', () => {
    const id = ids();
    const base = createDefaultStore();
    base.rules.push(
      materializeRule(
        createRuleDraft({
          name: '活动查询',
          match: {
            urlMode: 'contains',
            url: '/gateway/api/jinying/requirement/query',
            methods: ['POST'],
            hosts: ['IDT.JD.COM'],
          },
        }),
        id,
      ),
    );

    const result = organizeLegacyRules(base, id);
    expect(result.createdProjectCount).toBe(1);
    expect(result.createdGroupCount).toBe(1);
    expect(result.store.projects[0]).toMatchObject({
      name: 'idt.jd.com',
      hostScope: { mode: 'include', patterns: ['idt.jd.com'] },
    });
    expect(result.store.groups[0]!.name).toBe('jinying');
    expect(result.store.rules[0]).toMatchObject({
      projectId: result.store.projects[0]!.id,
      groupId: result.store.groups[0]!.id,
    });
  });

  it('复用相同域名项目与业务分组', () => {
    const id = ids();
    const base = createDefaultStore();
    for (const url of ['/api/orders/list', '/gateway/orders/detail']) {
      base.rules.push(
        materializeRule(
          createRuleDraft({
            name: url,
            match: { urlMode: 'contains', url, methods: [], hosts: ['shop.test'] },
          }),
          id,
        ),
      );
    }

    const result = organizeLegacyRules(base, id);
    expect(result.store.projects).toHaveLength(1);
    expect(result.store.groups).toHaveLength(1);
    expect(new Set(result.store.rules.map((rule) => rule.groupId)).size).toBe(1);
    expect(findProjectByHosts(result.store, ['SHOP.TEST'])?.id).toBe(result.store.projects[0]!.id);
  });

  it('没有 hosts 时只建全局分组，不猜项目', () => {
    const id = ids();
    const base = createDefaultStore();
    base.rules.push(
      materializeRule(
        createRuleDraft({
          match: { urlMode: 'contains', url: '/api/benefits/list', methods: [], hosts: [] },
        }),
        id,
      ),
    );

    const result = organizeLegacyRules(base, id);
    expect(result.store.projects).toEqual([]);
    expect(result.store.groups[0]).toMatchObject({ name: 'benefits', projectId: null });
    expect(result.store.rules[0]!.projectId).toBeNull();
  });

  it('保留已有分组归属', () => {
    const id = ids();
    const base = createDefaultStore();
    base.groups.push({
      id: 'manual-group',
      name: '人工分组',
      projectId: null,
      collapsed: false,
      defaultShellTemplateId: null,
    });
    base.rules.push(materializeRule(createRuleDraft({ groupId: 'manual-group' }), id));

    const result = organizeLegacyRules(base, id);
    expect(result.organizedRuleCount).toBe(0);
    expect(result.store.rules[0]!.groupId).toBe('manual-group');
  });
});

describe('hostFromPageUrl', () => {
  it('只接受 http(s) 活动页，保留非默认端口并省略默认端口', () => {
    expect(hostFromPageUrl('https://IDT.JD.COM/path')).toBe('idt.jd.com');
    expect(hostFromPageUrl('https://IDT.JD.COM:443/path')).toBe('idt.jd.com');
    expect(hostFromPageUrl('http://localhost:5173/dashboard')).toBe('localhost:5173');
    expect(hostFromPageUrl('chrome://extensions')).toBeNull();
  });
});

describe('semantic auto-grouping & project naming', () => {
  it('sanitizeSemanticName 清洗空白/符号并按上限截断', () => {
    expect(sanitizeSemanticName('  -- 经营问数 ·  ', GROUP_NAME_MAX_LENGTH)).toBe('经营问数');
    expect(sanitizeSemanticName('这是一个非常非常非常非常长的业务分组名称', 10)).toBe('这是一个非常非常非常');
    expect(sanitizeSemanticName('Order Checkout Service Flow', 16)).toBe('Order Checkout');
    expect(sanitizeSemanticName('   ---   ', 16)).toBeNull();
  });

  it('isRawHostLike 识别裸域名、IP 与端口', () => {
    expect(isRawHostLike('glink-test3.jdtest.net')).toBe(true);
    expect(isRawHostLike('local.jdtest.net:5173')).toBe(true);
    expect(isRawHostLike('localhost:3000')).toBe(true);
    expect(isRawHostLike('127.0.0.1:8080')).toBe(true);
    expect(isRawHostLike('智联经营分析')).toBe(false);
    expect(isRawHostLike('Mock Studio')).toBe(false);
  });

  it('deriveGroupNameFromPageTitle 提取页面核心语义并忽略通用标题', () => {
    expect(deriveGroupNameFromPageTitle('[测试] 经营问数 - 智联运营平台')).toBe('经营问数');
    expect(deriveGroupNameFromPageTitle('【预发】订单列表 | 京东零售后台')).toBe('订单列表');
    expect(deriveGroupNameFromPageTitle('新标签页')).toBeNull();
    expect(deriveGroupNameFromPageTitle('local.jdtest.net:5173')).toBeNull();
  });

  it('deriveGroupNameFromRuleName 提取规则模块前缀并跳过方法名', () => {
    expect(deriveGroupNameFromRuleName('深度归因演示 · 专项列表')).toBe('深度归因演示');
    expect(deriveGroupNameFromRuleName('定时任务 - 历史详情')).toBe('定时任务');
    expect(deriveGroupNameFromRuleName('POST /api/orders')).toBeNull();
    expect(deriveGroupNameFromRuleName('商品列表')).toBeNull();
  });

  it('resolveAutoGroupName 按 5 级语义链路降级，始终返回分组', () => {
    // L1: AI 总结
    expect(
      resolveAutoGroupName({
        groupName: '经营问数联调',
        pageTitle: '首页 - 智联后台',
        ruleName: '归因 · 概览',
        url: '/gateway/api/unified/aiStrategyInquiry/queryOverview',
      }),
    ).toEqual({ name: '经营问数联调', source: 'ai' });

    // L2: 页面标题
    expect(
      resolveAutoGroupName({
        pageTitle: '[测试] 定时任务管理 - 智联平台',
        ruleName: '归因 · 概览',
        url: '/gateway/api/unified/aistrategyTask/queryList',
      }),
    ).toEqual({ name: '定时任务管理', source: 'page_title' });

    // L3: 规则名前缀
    expect(
      resolveAutoGroupName({
        pageTitle: '新标签页',
        ruleName: '深度归因 · 专项列表',
        url: '/gateway/api/unified/aiStrategyAttributionProject/listProjects',
      }),
    ).toEqual({ name: '深度归因', source: 'rule_name' });

    // L4: URL 业务路径段（跳过 gateway/api/unified）
    expect(
      resolveAutoGroupName({
        pageTitle: '',
        ruleName: '专项列表',
        url: '/gateway/api/unified/aiStrategy/listProjects',
      }),
    ).toEqual({ name: 'aiStrategy', source: 'url_path' });

    // L5: 保底组名
    expect(
      resolveAutoGroupName({
        pageTitle: 'localhost:5173',
        ruleName: '未知接口',
        url: '/api/v2',
      }),
    ).toEqual({ name: FALLBACK_GROUP_NAME, source: 'fallback' });
  });

  it('normalizeSemanticProjectName 拒绝裸域名并限制长度', () => {
    expect(normalizeSemanticProjectName('glink-test3.jdtest.net')).toBeNull();
    expect(normalizeSemanticProjectName('local.jdtest.net:5173')).toBeNull();
    expect(normalizeSemanticProjectName('智联经营分析平台超长名称测试', PROJECT_NAME_MAX_LENGTH)).toBe(
      '智联经营分析平台超长名称测试'.slice(0, PROJECT_NAME_MAX_LENGTH),
    );
    expect(normalizeSemanticProjectName('智联运营台')).toBe('智联运营台');
  });
});
