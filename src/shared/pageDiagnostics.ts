import type { DynamicProbeResult, EngineStats } from './bridge.js';

export async function readTabEngineStats(tab?: chrome.tabs.Tab): Promise<EngineStats | null> {
  if (tab?.id === undefined || !/^https?:/.test(tab.url ?? '')) return null;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => {
        const stats = (window as unknown as { __MOCK_STUDIO__?: { stats: EngineStats } }).__MOCK_STUDIO__?.stats;
        if (!stats) return null;
        const { observed, mocked, rulesLoaded, missedBeforeReady } = stats;
        return { observed, mocked, rulesLoaded, missedBeforeReady };
      },
    });
    const stats = result?.result;
    return stats && Object.values(stats).every((value) => Number.isFinite(value)) ? stats : null;
  } catch {
    return null;
  }
}

export async function probeTabDynamicSupport(tab?: chrome.tabs.Tab): Promise<DynamicProbeResult> {
  if (tab?.id === undefined || !/^https?:/.test(tab.url ?? '')) {
    return { available: false, reason: '当前标签页不是 HTTP(S) 页面' };
  }
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => {
        const api = (window as unknown as {
          __MOCK_STUDIO__?: { probeDynamicSupport(): DynamicProbeResult };
        }).__MOCK_STUDIO__;
        return api?.probeDynamicSupport() ?? { available: false, reason: '引擎未注入，请刷新页面' };
      },
    });
    return result?.result ?? { available: false, reason: '探测无返回' };
  } catch (error) {
    return { available: false, reason: (error as Error).message };
  }
}
