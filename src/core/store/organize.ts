import type { Group, MockStore, Project } from '../types.js';

const TECHNICAL_PATH_SEGMENTS = new Set([
  'ajax',
  'api',
  'app',
  'bff',
  'gateway',
  'generic',
  'h5',
  'json',
  'm',
  'mock',
  'openapi',
  'rest',
  'rpc',
  'service',
  'unified',
  'web',
]);

export const GROUP_NAME_MAX_LENGTH = 16;
export const PROJECT_NAME_MAX_LENGTH = 14;
export const FALLBACK_GROUP_NAME = '分组 01';

export type AutoGroupNameSource = 'ai' | 'page_title' | 'rule_name' | 'url_path' | 'fallback';

export interface AutoGroupNameInput {
  groupName?: string | null;
  pageTitle?: string | null;
  ruleName?: string | null;
  url: string;
  maxLength?: number;
}

export interface AutoGroupNameResult {
  name: string;
  source: AutoGroupNameSource;
}

const GENERIC_PAGE_TITLES = new Set([
  'new tab',
  'untitled',
  'about:blank',
  'loading',
  'loading...',
  'error',
  'not found',
  '404',
  '500',
  'index',
  'home',
  '新标签页',
  '无标题',
  '加载中',
  '正在加载',
  '页面不存在',
  '首页',
]);

const HTTP_METHOD_WORDS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

export interface OrganizeResult {
  store: MockStore;
  organizedRuleCount: number;
  createdProjectCount: number;
  createdGroupCount: number;
}

export function sanitizeSemanticName(
  raw: string | null | undefined,
  maxLength: number,
): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-_|｜·•:：/\\]+|[-_|｜·•:：/\\]+$/g, '')
    .trim();
  if (!cleaned) return null;

  const chars = Array.from(cleaned);
  if (chars.length <= maxLength) return cleaned;

  const sliced = chars.slice(0, maxLength).join('');
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= Math.max(4, maxLength - 5)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

export function isRawHostLike(value: string): boolean {
  const text = value.trim().toLowerCase();
  if (!text || /\s/.test(text)) return false;
  if (/^https?:\/\//.test(text) || /^chrome:\/\//.test(text)) return true;
  if (/^localhost(:\d+)?(\/.*)?$/.test(text)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(text)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/.test(text);
}

export function deriveGroupNameFromPageTitle(
  pageTitle: string | null | undefined,
  maxLength = GROUP_NAME_MAX_LENGTH,
): string | null {
  if (!pageTitle) return null;
  const trimmed = pageTitle.replace(/\s+/g, ' ').trim();
  if (!trimmed || isRawHostLike(trimmed)) return null;

  // 去掉开头的环境标签，如 [测试]、【预发】、(dev)
  const withoutEnvTag = trimmed
    .replace(/^(?:\[[^\]]{1,12}\]|【[^】]{1,12}】|\([^)]{1,12}\))\s*/u, '')
    .trim();

  const segments = withoutEnvTag
    .split(/\s+[-—|｜·•_]\s+|\s*::\s*|\s*[|｜]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const lower = segment.toLowerCase();
    if (GENERIC_PAGE_TITLES.has(lower) || isRawHostLike(segment)) continue;
    const candidate = sanitizeSemanticName(segment, maxLength);
    if (candidate && Array.from(candidate).length >= 2) return candidate;
  }
  return null;
}

export function deriveGroupNameFromRuleName(
  ruleName: string | null | undefined,
  maxLength = GROUP_NAME_MAX_LENGTH,
): string | null {
  if (!ruleName) return null;
  const trimmed = ruleName.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(.+?)(?:\s+[·•\-—/]\s+|\s*[：:]\s+)/);
  if (!match) return null;
  const prefix = match[1]?.trim();
  if (!prefix) return null;
  const lower = prefix.toLowerCase();
  if (HTTP_METHOD_WORDS.has(lower) || isRawHostLike(prefix) || prefix.startsWith('/')) {
    return null;
  }
  const candidate = sanitizeSemanticName(prefix, maxLength);
  return candidate && Array.from(candidate).length >= 2 ? candidate : null;
}

export function deriveGroupNameFromUrl(
  url: string,
  maxLength = GROUP_NAME_MAX_LENGTH,
): string | null {
  const pathname = extractPathname(url);
  const segments = pathname
    .split('/')
    .map((segment) => safeDecode(segment).trim())
    .filter(Boolean);

  const meaningful = segments.find((segment) => {
    const lower = segment.toLowerCase();
    return !TECHNICAL_PATH_SEGMENTS.has(lower) && !/^v\d+$/.test(lower) && !/^gw\d+$/.test(lower);
  });

  return meaningful ? sanitizeSemanticName(meaningful, maxLength) : null;
}

export function deriveGroupName(url: string): string {
  return deriveGroupNameFromUrl(url, 64) || '其他接口';
}

export function resolveAutoGroupName(input: AutoGroupNameInput): AutoGroupNameResult {
  const maxLength = input.maxLength ?? GROUP_NAME_MAX_LENGTH;

  const fromAi = sanitizeSemanticName(input.groupName, maxLength);
  if (fromAi) return { name: fromAi, source: 'ai' };

  const fromTitle = deriveGroupNameFromPageTitle(input.pageTitle, maxLength);
  if (fromTitle) return { name: fromTitle, source: 'page_title' };

  const fromRule = deriveGroupNameFromRuleName(input.ruleName, maxLength);
  if (fromRule) return { name: fromRule, source: 'rule_name' };

  const fromUrl = deriveGroupNameFromUrl(input.url, maxLength);
  if (fromUrl) return { name: fromUrl, source: 'url_path' };

  return { name: FALLBACK_GROUP_NAME, source: 'fallback' };
}

export function normalizeSemanticProjectName(
  raw: string | null | undefined,
  maxLength = PROJECT_NAME_MAX_LENGTH,
): string | null {
  const cleaned = sanitizeSemanticName(raw, maxLength);
  if (!cleaned || isRawHostLike(cleaned)) return null;
  return cleaned;
}

export function findProjectByName(store: MockStore, name: string): Project | undefined {
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  return store.projects.find((project) => project.name.trim().toLowerCase() === key);
}

export function normalizeHostPatterns(hosts: string[]): string[] {
  return [...new Set(hosts.map((host) => host.trim().toLowerCase()).filter(Boolean))].sort();
}

export function hostFromPageUrl(pageUrl?: string | null): string | null {
  if (!pageUrl) return null;
  try {
    const url = new URL(pageUrl);
    // 用 url.host 保留非默认端口（如 localhost:5173），与 normalizeRequest / captureToRuleDraft 对齐；
    // 标准 80/443 端口下 URL.host 自动省略端口号。
    return /^https?:$/.test(url.protocol) ? url.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function findProjectByHosts(store: MockStore, hosts: string[]): Project | undefined {
  const key = hostKey(hosts);
  if (!key) return undefined;
  return store.projects.find(
    (project) => project.hostScope.mode === 'include' && hostKey(project.hostScope.patterns) === key,
  );
}

export function findGroup(
  store: MockStore,
  projectId: string | null,
  name: string,
): Group | undefined {
  const key = name.trim().toLowerCase();
  return store.groups.find(
    (group) => group.projectId === projectId && group.name.trim().toLowerCase() === key,
  );
}

export function projectNameFromHosts(hosts: string[]): string {
  const normalized = normalizeHostPatterns(hosts);
  if (normalized.length === 0) return '未命名项目';
  return normalized.length === 1 ? normalized[0]! : `${normalized[0]} 等 ${normalized.length} 个域名`;
}

export function organizeLegacyRules(
  store: MockStore,
  idFactory: () => string,
): OrganizeResult {
  const projects = [...store.projects];
  const groups = [...store.groups];
  let organizedRuleCount = 0;
  let createdProjectCount = 0;
  let createdGroupCount = 0;

  const rules = store.rules.map((rule) => {
    if (rule.groupId) return rule;

    let projectId = rule.projectId;
    const hosts = normalizeHostPatterns(rule.match.hosts);

    if (!projectId && hosts.length > 0) {
      let project = findProjectByHosts({ ...store, projects, groups }, hosts);
      if (!project) {
        project = {
          id: idFactory(),
          name: projectNameFromHosts(hosts),
          hostScope: { mode: 'include', patterns: hosts },
          defaultShellTemplateId: null,
        };
        projects.push(project);
        createdProjectCount++;
      }
      projectId = project.id;
    }

    const groupName = deriveGroupName(rule.match.url);
    let group = findGroup({ ...store, projects, groups }, projectId, groupName);
    if (!group) {
      group = {
        id: idFactory(),
        name: groupName,
        projectId,
        collapsed: false,
        defaultShellTemplateId: null,
      };
      groups.push(group);
      createdGroupCount++;
    }

    organizedRuleCount++;
    return { ...rule, projectId, groupId: group.id };
  });

  return {
    store: { ...store, projects, groups, rules },
    organizedRuleCount,
    createdProjectCount,
    createdGroupCount,
  };
}

function extractPathname(value: string): string {
  try {
    return new URL(value).pathname;
  } catch {
    return value.split(/[?#]/, 1)[0] ?? '';
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hostKey(hosts: string[]): string {
  return normalizeHostPatterns(hosts).join('\n');
}
