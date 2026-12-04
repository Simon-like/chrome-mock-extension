/**
 * 规则匹配器 —— 引擎心脏之一
 *
 * ⚠️ 这个模块跑在【用户的每一个请求】上。
 * 任何异常或卡顿都会直接毁掉整个页面，健壮性要求比 UI 代码高一个数量级。
 * 三条铁律：
 *   1. 永远不抛异常（内部全部 try/catch，失败返回「不匹配」）
 *   2. 永远不阻塞（正则有耗时预算）
 *   3. 纯函数，零副作用
 *
 * 详见设计文档 05 §5.1、§5.2。
 */

import type {
  HostScope,
  MatchCondition,
  MockStore,
  Project,
  RequestInfo,
  Rule,
} from '../types.js';

/** 单次正则匹配的耗时预算（毫秒）。超过则判定该正则有 ReDoS 风险 */
const REGEX_TIME_BUDGET_MS = 50;

/**
 * 正则可测试的 URL 最大长度。
 *
 * 灾难性回溯的耗时随输入长度指数增长。截断输入是唯一能【事前】封顶的手段
 * （JS 没有正则超时机制）。2048 对正常 URL 完全够用（浏览器地址栏上限也在这个量级）。
 */
const REGEX_MAX_INPUT_LENGTH = 2048;

/** 被判定为危险的正则，加入黑名单不再执行 */
const bannedPatterns = new Set<string>();

/**
 * ReDoS 静态风险检测：分组内含量词，且该分组本身又被量词修饰。
 * 形如 (a+)+ (a*)* (\d+)* —— 匹配失败时会指数级回溯。
 *
 * 与 store/validate.ts 里的同名逻辑保持一致，但这里是【引擎侧的强制拦截】，
 * validate 那边只是给 UI 的提示。两处都要有：
 *   - validate：保存规则时警告用户
 *   - 这里：即使用户忽略警告存下了，引擎也不会执行它
 */
function hasNestedQuantifier(pattern: string): boolean {
  return /\([^)]*[+*][^)]*\)\s*[+*]/.test(pattern);
}

export interface MatchResult {
  rule: Rule;
  /** 在 rules 数组中的下标，UI 用来提示「被上面的规则遮蔽」 */
  index: number;
}

/**
 * 找出命中的规则。
 *
 * 策略是【先到先得】：从上往下遍历，第一条匹配的生效。
 * 不用「最长匹配优先」或优先级字段，因为列表顺序即匹配顺序，
 * 所见即所得，用户可预测、可通过拖拽控制。详见设计文档 05 §5.1。
 */
export function findMatchingRule(
  store: MockStore,
  req: RequestInfo,
): MatchResult | null {
  if (!store.enabled) return null;

  if (!Array.isArray(store.rules)) return null;

  const projects = buildProjectMap(store);

  for (let i = 0; i < store.rules.length; i++) {
    const rule = store.rules[i];
    if (!rule) continue;
    // 分组没有独立开关 —— 停用一个分组就是把它里面的规则全部停用
    if (!rule.enabled) continue;
    if (!matchRule(rule, req, projects.get(rule.projectId ?? ''))) continue;
    return { rule, index: i };
  }
  return null;
}

/**
 * 单条规则是否匹配 —— 导出供 UI 做「这条规则会命中哪些历史请求」的预览。
 *
 * project 可选：传了就参与域名作用域判断。
 */
export function matchRule(rule: Rule, req: RequestInfo, project?: Project): boolean {
  const m = rule.match;
  return (
    matchHostScope(m.hosts, project?.hostScope, req.host) &&
    matchMethod(m, req) &&
    matchUrl(m, req.url)
  );
}

function buildProjectMap(store: MockStore): Map<string, Project> {
  const map = new Map<string, Project>();
  // 快照可能来自旧版本或构造不全，缺字段时按「没有项目」处理而不是抛异常 ——
  // 引擎跑在用户每个请求上，任何异常都会毁掉整个页面
  if (!Array.isArray(store.projects)) return map;
  for (const p of store.projects) map.set(p.id, p);
  return map;
}

/**
 * 域名作用域判断。
 *
 * 优先级：规则自己的 hosts 非空时【覆盖】项目设置。
 * 这样项目管住大多数情况，个别规则仍可开例外。
 */
export function matchHostScope(
  ruleHosts: string[],
  projectScope: HostScope | undefined,
  host: string,
): boolean {
  if (ruleHosts.length > 0) return matchHost(ruleHosts, host);
  if (!projectScope || projectScope.patterns.length === 0) return true; // 不限域名
  const hit = projectScope.patterns.some((p) => matchHostPattern(p, host));
  return projectScope.mode === 'exclude' ? !hit : hit;
}

/** 空数组 = 不限制 */
export function matchHost(hosts: string[], host: string): boolean {
  if (hosts.length === 0) return true;
  return hosts.some((h) => matchHostPattern(h, host));
}

/**
 * 拆分 host 字符串为 hostname 与可选端口。
 * 支持普通域名、IPv4、带方括号的 IPv6（如 `[::1]:5173`）以及通配模式（如 `*.jd.com:8080`）。
 */
export function splitHostPort(raw: string): { hostname: string; port: string | null } {
  const s = raw.trim().toLowerCase();
  const match = s.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
  if (match) {
    return { hostname: match[1]!, port: match[2]! };
  }
  return { hostname: s, port: null };
}

/**
 * 域名匹配。支持可选端口，三种主机写法：
 *   jdpay.com     精确 + 自动含子域（api.jdpay.com 命中）
 *   *.jdpay.com   通配子域，同时也命中裸域 jdpay.com
 *   *-test.jd.com  * 可出现在任意位置，匹配除点号外的任意字符
 *
 * 端口规则：
 *   - pattern 未指定端口（如 localhost、*.jd.com）：匹配该域名下的任意端口
 *   - pattern 显式指定端口（如 localhost:5173）：仅匹配同一端口
 *
 * 最后一种用通配转正则实现，且 * 不跨越点号 —— 否则 *.jd.com
 * 会把 evil.com/jd.com 之类的东西也匹配上。
 */
export function matchHostPattern(pattern: string, host: string): boolean {
  const p = splitHostPort(pattern);
  const h = splitHostPort(host);
  if (!p.hostname) return false;

  if (p.port !== null && p.port !== h.port) return false;

  if (p.hostname === '*') return true;
  if (!h.hostname) return false;

  // *.example.com：通配子域，同时也命中裸域
  if (p.hostname.startsWith('*.') && !p.hostname.slice(2).includes('*')) {
    const base = p.hostname.slice(2);
    return h.hostname === base || h.hostname.endsWith('.' + base);
  }

  if (p.hostname.includes('*')) {
    const re = hostGlobToRegExp(p.hostname);
    return re ? re.test(h.hostname) : false;
  }

  return h.hostname === p.hostname || h.hostname.endsWith('.' + p.hostname);
}

const hostGlobCache = new Map<string, RegExp | null>();

function hostGlobToRegExp(pattern: string): RegExp | null {
  let re = hostGlobCache.get(pattern);
  if (re !== undefined) return re;
  try {
    // 先整体转义，再把 \* 换成「除点号外任意字符」—— 不跨段，避免误匹配
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp('^' + escaped.replace(/\\\*/g, '[^.]*') + '$');
  } catch {
    re = null;
  }
  hostGlobCache.set(pattern, re);
  return re;
}

function matchMethod(m: MatchCondition, req: RequestInfo): boolean {
  if (m.methods.length === 0) return true;
  return m.methods.includes(req.method);
}

export function matchUrl(m: MatchCondition, url: string): boolean {
  if (!m.url) return false; // 空匹配条件视为不匹配，避免误伤全站

  switch (m.urlMode) {
    case 'contains':
      return url.includes(m.url);
    case 'wildcard':
      return testWildcard(m.url, url);
    case 'regex':
      return testRegExp(m.url, url);
    default:
      return false;
  }
}

// ───────────────────────────────────────────────────────────
// 通配符
// ───────────────────────────────────────────────────────────

const wildcardCache = new Map<string, RegExp | null>();

/**
 * 通配符转正则。* 匹配任意字符（含 /），因为用户写 /api/*\/list 时
 * 通常期望跨路径段匹配。
 */
export function testWildcard(pattern: string, url: string): boolean {
  let re = wildcardCache.get(pattern);
  if (re === undefined) {
    re = compileWildcard(pattern);
    wildcardCache.set(pattern, re);
  }
  if (re === null) return false;
  try {
    return re.test(url);
  } catch {
    return false;
  }
}

function compileWildcard(pattern: string): RegExp | null {
  try {
    // 先整体转义，再把转义后的 \* 换回 .*
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const body = escaped.replace(/\\\*/g, '.*');
    return new RegExp(body);
  } catch {
    return null;
  }
}

// ───────────────────────────────────────────────────────────
// 正则
// ───────────────────────────────────────────────────────────

const regexCache = new Map<string, RegExp | null>();

/**
 * 安全的正则测试。
 *
 * 两个必须处理的风险：
 *   1. 非法正则会抛异常 —— 不 catch 的话整个 hook 崩溃，页面所有请求全挂
 *   2. 灾难性回溯（ReDoS）—— 像 (a+)+$ 这种遇到特定输入会指数级耗时，卡死页面
 *
 * 对风险 2 用三道防线，缺一不可：
 *
 *   防线一（事前拦截）：静态检测嵌套量词，命中直接拒绝执行。
 *     这是唯一能防住【第一次】的手段。实测 (a+)+$ 匹配 30 个 a 要 42 秒 ——
 *     纯靠事后测耗时的话，用户页面已经卡死了。
 *
 *   防线二（输入封顶）：截断超长 URL。
 *     回溯耗时随输入长度指数增长，封顶输入等于封顶最坏耗时。
 *
 *   防线三（事后兜底）：测量耗时，超预算永久拉黑。
 *     兜住启发式漏掉的模式（比如交替分支型 (a|a)*）。
 */
export function testRegExp(pattern: string, url: string): boolean {
  if (bannedPatterns.has(pattern)) return false;

  // 防线一：静态风险模式，直接拒绝执行并拉黑
  if (hasNestedQuantifier(pattern)) {
    bannedPatterns.add(pattern);
    return false;
  }

  let re = regexCache.get(pattern);
  if (re === undefined) {
    re = compileRegExp(pattern);
    regexCache.set(pattern, re);
  }
  if (re === null) return false;

  // 防线二：截断输入
  const input =
    url.length > REGEX_MAX_INPUT_LENGTH ? url.slice(0, REGEX_MAX_INPUT_LENGTH) : url;

  // 防线三：耗时兜底
  const start = now();
  try {
    const result = re.test(input);
    if (now() - start > REGEX_TIME_BUDGET_MS) {
      bannedPatterns.add(pattern);
    }
    return result;
  } catch {
    return false;
  }
}

function compileRegExp(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

/** 被拉黑的正则列表 —— UI 用来提示用户 */
export function getBannedPatterns(): string[] {
  return [...bannedPatterns];
}

export function clearBannedPatterns(): void {
  bannedPatterns.clear();
}

/** core 不能依赖 performance（Node 环境测试时可能没有），做个降级 */
function now(): number {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now()
    : Date.now();
}

/** 规则变更后清缓存，避免用旧的编译结果 */
export function clearMatcherCache(): void {
  hostGlobCache.clear();
  wildcardCache.clear();
  regexCache.clear();
}
