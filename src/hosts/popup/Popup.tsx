/**
 * Popup —— 轻量控制面板
 *
 * 职责刻意限制为：总开关、规则概览、快速跳转。
 * Popup 一关就整个销毁，state 全没，所以不放任何编辑功能。
 */

import { useEffect, useState } from 'react';
import { useStore } from '@ui/useStore.js';
import { Switch } from '@ui/Switch.js';
import type { Rule } from '@core/types.js';
import { selectPageRules } from '@core/store/pageRules.js';
import { hostFromPageUrl } from '@core/store/organize.js';
import { fetchCaptures } from '@shared/rpc.js';
import { probeTabDynamicSupport, readTabEngineStats } from '@shared/pageDiagnostics.js';
import type { EngineStats } from '@shared/bridge.js';

interface PageContext {
  host: string;
  hitRuleIds: string[];
}

export function Popup() {
  const { store, loading, error, run } = useStore();
  const [engineStats, setEngineStats] = useState<EngineStats | null>(null);
  const [pageContext, setPageContext] = useState<PageContext | null | undefined>(undefined);

  useEffect(() => {
    void readEngineStats().then(setEngineStats);
    void readPageContext().then(setPageContext);
  }, []);

  if (loading) {
    return <div style={{ width: 340, padding: 16 }} className="muted">加载中…</div>;
  }

  if (error || !store) {
    return (
      <div style={{ width: 340, padding: 16 }}>
        <p className="bad">{error ?? '状态不可用'}</p>
      </div>
    );
  }

  const activeRules = store.rules.filter((r) => r.enabled);
  const pageRules = selectPageRules(
    store,
    pageContext?.host ?? null,
    pageContext?.hitRuleIds ?? [],
  );
  const virtualCount = pageRules.rules.filter((r) => r.enabled && r.kind === 'virtual').length;

  return (
    <div style={{ width: 340, padding: 14 }}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <strong style={{ fontSize: 14 }}>Mock Studio</strong>
        <button
          className={store.enabled ? 'primary' : ''}
          onClick={() =>
            void run({ type: 'SET_GLOBAL_ENABLED', payload: { enabled: !store.enabled } })
          }
        >
          {store.enabled ? '已启用' : '已停用'}
        </button>
      </div>

      <div className="muted" style={{ fontSize: 11, marginBottom: 12 }}>
        快捷键 Alt+M 可直接切换总开关
      </div>

      {/* 虚拟接口的风险提示：关掉总开关后这些接口会真的 404 */}
      {store.enabled && virtualCount > 0 && (
        <div
          style={{
            padding: '6px 9px',
            marginBottom: 10,
            borderRadius: 6,
            background: 'rgba(217,119,6,.12)',
            fontSize: 11,
          }}
          className="warn"
        >
          本页有 {virtualCount} 个虚拟接口正在生效。停用后这些请求会真的失败。
        </div>
      )}

      <Stat
        label="本页启用"
        value={`${pageRules.enabledCount} / ${pageRules.rules.length}`}
        highlight={pageRules.enabledCount > 0}
      />
      <Stat label="全部规则" value={`${activeRules.length} / ${store.rules.length} 启用`} />
      {engineStats && (
        <>
          <Stat label="本页已拦截" value={String(engineStats.observed + engineStats.mocked)} />
          <Stat label="本页 Mock 命中" value={String(engineStats.mocked)} highlight={engineStats.mocked > 0} />
          {engineStats.missedBeforeReady > 0 && (
            <div className="warn" style={{ fontSize: 11, marginTop: 8 }}>
              有 {engineStats.missedBeforeReady} 个请求在规则加载前发出，刷新页面可确保全部生效
            </div>
          )}
        </>
      )}

      <div style={{ marginTop: 12 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <strong style={{ fontSize: 12 }}>本页规则</strong>
          <span className="muted mono" style={{ fontSize: 10 }}>{pageContext?.host ?? '非网页标签'}</span>
        </div>
        {pageContext === undefined ? (
          <div className="muted" style={{ padding: '8px 0', fontSize: 11 }}>正在识别当前页面…</div>
        ) : pageRules.rules.length > 0 ? (
          <div style={{ maxHeight: 190, overflowY: 'auto' }}>
            {pageRules.rules.map((r) => (
              <RuleRow
                key={r.id}
                rule={r}
                onToggle={(enabled) =>
                  void run({ type: 'TOGGLE_RULE', payload: { id: r.id, enabled } })
                }
              />
            ))}
          </div>
        ) : (
          <div className="muted" style={{ padding: '8px 0', fontSize: 11 }}>
            当前页面还没有命中或绑定域名的规则
          </div>
        )}
        {pageRules.hiddenGlobalCount > 0 && (
          <button
            className="ghost"
            style={{ width: '100%', marginTop: 4, fontSize: 10 }}
            onClick={() => chrome.runtime.openOptionsPage()}
          >
            另有 {pageRules.hiddenGlobalCount} 条未限定域名的历史规则
            {pageRules.hiddenGlobalEnabledCount > 0 ? `（${pageRules.hiddenGlobalEnabledCount} 条启用）` : ''}，去整理
          </button>
        )}
      </div>

      <DynamicProbe />

      <div className="row" style={{ marginTop: 14, gap: 6 }}>
        <button style={{ flex: 1 }} onClick={() => chrome.runtime.openOptionsPage()}>
          管理规则
        </button>
      </div>
    </div>
  );
}

/**
 * 动态响应可行性探测（Spike 工具，见 docs/experiments/SPIKE-0002-dynamic-response.md）
 *
 * 为什么做成手动按钮而不是自动跑：探测被 CSP 拦下会派发 securitypolicyviolation，
 * 站点若配了 report-uri 就会收到一条我们制造的告警。这属于「在别人家里留脚印」，
 * 必须由人主动按下才做。
 */
function DynamicProbe() {
  const [result, setResult] = useState<{ available: boolean; reason?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const probe = async () => {
    setBusy(true);
    setResult(await probeDynamicSupport());
    setBusy(false);
  };

  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
      <button className="ghost" style={{ width: '100%' }} disabled={busy} onClick={probe}>
        {busy ? '探测中…' : '探测：本站能否用动态响应'}
      </button>
      {result && (
        <div
          className={result.available ? 'ok' : 'warn'}
          style={{ fontSize: 11, marginTop: 6, lineHeight: 1.5 }}
        >
          {result.available
            ? '✓ 本站允许 new Function —— 动态响应可以落地'
            : `✗ 本站 CSP 禁用了 unsafe-eval —— 动态响应在此站不可用${
                result.reason ? `（${result.reason}）` : ''
              }`}
        </div>
      )}
    </div>
  );
}

async function probeDynamicSupport() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return probeTabDynamicSupport(tab);
  } catch (error) {
    return { available: false, reason: (error as Error).message };
  }
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div
      className="row"
      style={{ justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--border)' }}
    >
      <span className="muted">{label}</span>
      <strong className={highlight ? 'ok' : undefined}>{value}</strong>
    </div>
  );
}

function RuleRow({ rule, onToggle }: { rule: Rule; onToggle: (enabled: boolean) => void }) {
  return (
    <div className="row" style={{ padding: '5px 0', gap: 6 }}>
      {/* 开关而非复选框 —— 全局统一：开关是状态，复选框是选择。见 ui/Switch.tsx */}
      <Switch
        size="sm"
        checked={rule.enabled}
        onChange={onToggle}
        label={`启用 / 停用「${rule.name}」`}
        title={rule.enabled ? '已启用 —— 点击停用' : '已停用 —— 点击启用'}
      />
      <span className={`tag tag-${rule.kind}`}>{rule.kind === 'virtual' ? '虚拟' : '覆盖'}</span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {rule.name}
      </span>
      {/* 命中数是诊断线索：0 表示 URL 没匹配上 */}
      <span className="muted mono" style={{ fontSize: 10 }}>
        {rule.meta.hitCount}
      </span>
    </div>
  );
}

async function readEngineStats(): Promise<EngineStats | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return readTabEngineStats(tab);
  } catch {
    return null;
  }
}

async function readPageContext(): Promise<PageContext | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const host = hostFromPageUrl(tab?.url);
    if (!tab?.id || !host) return null;
    const captures = await fetchCaptures(tab.id);
    const hitRuleIds = [...captures]
      .reverse()
      .map((entry) => entry.ruleId)
      .filter((id): id is string => !!id);
    return { host, hitRuleIds };
  } catch {
    return null;
  }
}
