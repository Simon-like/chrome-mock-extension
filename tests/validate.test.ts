import { describe, expect, it } from 'vitest';
import { createRuleDraft, materializeRule } from '../src/core/store/defaults.js';
import {
  findShadowedRules,
  getEffectiveHostScope,
  hostScopesCanOverlap,
  validateMatch,
  validateRule,
} from '../src/core/store/validate.js';
import type { HttpMethod, Project, Rule } from '../src/core/types.js';

function makeRule(
  id: string,
  opts: {
    name?: string;
    url: string;
    urlMode?: 'contains' | 'wildcard' | 'regex';
    methods?: HttpMethod[];
    hosts?: string[];
    projectId?: string | null;
    enabled?: boolean;
  },
): Rule {
  const draft = createRuleDraft({
    name: opts.name ?? id,
    enabled: opts.enabled ?? true,
    projectId: opts.projectId ?? null,
    match: {
      urlMode: opts.urlMode ?? 'contains',
      url: opts.url,
      methods: opts.methods ?? [],
      hosts: opts.hosts ?? [],
    },
  });
  let seq = 0;
  return {
    ...materializeRule(draft, () => `${id}-v${++seq}`),
    id,
  };
}

function makeProject(
  id: string,
  mode: 'include' | 'exclude',
  patterns: string[],
): Project {
  return {
    id,
    name: id,
    hostScope: { mode, patterns },
    defaultShellTemplateId: null,
  };
}

describe('findShadowedRules（域名与项目作用域感知）', () => {
  it('同域名或均不限域名时，上方更宽规则遮蔽下方更窄规则', () => {
    const r1 = makeRule('r1', { url: '/api/user', hosts: ['dev.example.com'] });
    const r2 = makeRule('r2', { url: '/api/user/profile', methods: ['GET'], hosts: ['dev.example.com'] });
    const r3 = makeRule('r3', { url: '/api/order' });
    const r4 = makeRule('r4', { url: '/api/order/list', hosts: ['shop.example.com'] });

    const shadowed = findShadowedRules([r1, r2, r3, r4]);
    expect(shadowed.get('r2')).toBe('r1');
    expect(shadowed.get('r4')).toBe('r3');
  });

  it('不同规则级域名（hosts）不误报遮蔽', () => {
    const r1 = makeRule('r1', { url: '/api/goods/list', methods: ['GET'], hosts: ['dev1.example.com'] });
    const r2 = makeRule('r2', { url: '/api/goods/list', methods: ['GET'], hosts: ['dev2.example.com'] });

    const shadowed = findShadowedRules([r1, r2]);
    expect(shadowed.size).toBe(0);
  });

  it('上级通配域名（*.example.com / example.com）遮蔽子域名，反之不遮蔽', () => {
    const parent = makeRule('parent', { url: '/api/goods', hosts: ['*.example.com'] });
    const child = makeRule('child', { url: '/api/goods/list', hosts: ['dev.example.com'] });
    expect(findShadowedRules([parent, child]).get('child')).toBe('parent');
    expect(findShadowedRules([child, parent]).size).toBe(0);
  });

  it('不同项目（不同 include 域名白名单）下的同路径规则不误报遮蔽', () => {
    const projects = [
      makeProject('p-a', 'include', ['a.example.com']),
      makeProject('p-b', 'include', ['b.example.com']),
    ];
    const r1 = makeRule('r1', { url: '/api/list', projectId: 'p-a' });
    const r2 = makeRule('r2', { url: '/api/list', projectId: 'p-b' });

    expect(findShadowedRules([r1, r2], projects).size).toBe(0);
  });

  it('同一项目（或更宽项目白名单）下的规则仍能正确识别遮蔽', () => {
    const projects = [
      makeProject('p-root', 'include', ['example.com']),
      makeProject('p-sub', 'include', ['sub.example.com']),
    ];
    const r1 = makeRule('r1', { url: '/api/list', projectId: 'p-root' });
    const r2 = makeRule('r2', { url: '/api/list/detail', projectId: 'p-sub' });

    expect(findShadowedRules([r1, r2], projects).get('r2')).toBe('r1');
  });

  it('规则自身 hosts 覆盖项目 hostScope（与 matcher.ts 语义一致）', () => {
    const projects = [makeProject('p-a', 'include', ['a.example.com'])];
    const r1 = makeRule('r1', { url: '/api/list', projectId: 'p-a', hosts: ['override.example.com'] });
    const r2 = makeRule('r2', { url: '/api/list', projectId: 'p-a' });

    // r1 实际只作用于 override.example.com，不会遮蔽作用于 a.example.com 的 r2
    expect(findShadowedRules([r1, r2], projects).size).toBe(0);
  });

  it('项目 exclude 黑名单场景：排除不同域名时覆盖 include 规则，排除同一域名时不遮蔽', () => {
    const projects = [
      makeProject('p-exc-prod', 'exclude', ['prod.example.com']),
      makeProject('p-inc-dev', 'include', ['dev.example.com']),
      makeProject('p-inc-prod', 'include', ['prod.example.com']),
    ];
    const rExc = makeRule('r-exc', { url: '/api/list', projectId: 'p-exc-prod' });
    const rDev = makeRule('r-dev', { url: '/api/list', projectId: 'p-inc-dev' });
    const rProd = makeRule('r-prod', { url: '/api/list', projectId: 'p-inc-prod' });

    const shadowed = findShadowedRules([rExc, rDev, rProd], projects);
    expect(shadowed.get('r-dev')).toBe('r-exc');
    expect(shadowed.has('r-prod')).toBe(false);
  });

  it('规则限定了域名而下方规则不限域名时，不算完全遮蔽', () => {
    const narrow = makeRule('narrow', { url: '/api/list', hosts: ['dev.example.com'] });
    const wide = makeRule('wide', { url: '/api/list', hosts: [] });

    expect(findShadowedRules([narrow, wide]).size).toBe(0);
  });

  it('停用的规则不参与遮蔽判定', () => {
    const r1 = makeRule('r1', { url: '/api', enabled: false });
    const r2 = makeRule('r2', { url: '/api/list', enabled: true });

    expect(findShadowedRules([r1, r2]).size).toBe(0);
  });

  it('带端口场景：同域名不同端口不误报遮蔽，不带端口覆盖带端口、反之不覆盖', () => {
    const r5173 = makeRule('r5173', { url: '/api/list', hosts: ['localhost:5173'] });
    const r3000 = makeRule('r3000', { url: '/api/list', hosts: ['localhost:3000'] });
    expect(findShadowedRules([r5173, r3000]).size).toBe(0);

    const rAny = makeRule('rAny', { url: '/api/list', hosts: ['localhost'] });
    expect(findShadowedRules([rAny, r5173]).get('r5173')).toBe('rAny');
    expect(findShadowedRules([r5173, rAny]).size).toBe(0);
  });
});

describe('hostScopesCanOverlap', () => {
  it('区分不相交域名与重叠域名（含通配符、端口与项目排除）', () => {
    const a = getEffectiveHostScope(['dev1.example.com']);
    const b = getEffectiveHostScope(['dev2.example.com']);
    const wild = getEffectiveHostScope(['*.example.com']);
    const inlineGlob = getEffectiveHostScope(['dev*.example.com']);
    const otherGlob = getEffectiveHostScope(['prod*.example.com']);
    const excA = getEffectiveHostScope([], makeProject('p', 'exclude', ['dev1.example.com']));
    const p5173 = getEffectiveHostScope(['localhost:5173']);
    const p3000 = getEffectiveHostScope(['localhost:3000']);
    const pLocal = getEffectiveHostScope(['localhost']);

    expect(hostScopesCanOverlap(a, b)).toBe(false);
    expect(hostScopesCanOverlap(a, wild)).toBe(true);
    expect(hostScopesCanOverlap(a, inlineGlob)).toBe(true);
    expect(hostScopesCanOverlap(a, otherGlob)).toBe(false);
    expect(hostScopesCanOverlap(a, excA)).toBe(false);
    expect(hostScopesCanOverlap(b, excA)).toBe(true);
    expect(hostScopesCanOverlap(p5173, p3000)).toBe(false);
    expect(hostScopesCanOverlap(p5173, pLocal)).toBe(true);
  });
});

describe('validateRule / validateMatch 基础校验', () => {
  it('拦截非法正则并告警潜在 ReDoS 嵌套量词', () => {
    const bad = validateMatch({ urlMode: 'regex', url: '[unclosed', methods: [], hosts: [] });
    expect(bad.some((i) => i.level === 'error')).toBe(true);

    const redos = validateMatch({ urlMode: 'regex', url: '(a+)+$', methods: [], hosts: [] });
    expect(redos.some((i) => i.level === 'warning' && i.message.includes('嵌套量词'))).toBe(true);
  });

  it('规则名为空时报错', () => {
    const draft = createRuleDraft({ name: '   ' });
    const issues = validateRule(draft);
    expect(issues.some((i) => i.level === 'error' && i.field === 'name')).toBe(true);
  });
});
