/**
 * @vitest-environment happy-dom
 */

/**
 * 注入层测试 —— 引擎的心脏
 *
 * 为什么这些测试必须有：
 *   - 伪造 XHR 响应是全项目最容易写错的地方（原型上的只读 getter、事件派发时序）
 *   - 引擎跑在用户的每一个请求上，错了就是整站异常
 *   - 手工在浏览器里验证一遍要好几分钟，而且容易漏掉边界情况
 *
 * 注意 inject/index.ts 在 import 时就会执行 hook（副作用），
 * 所以必须用 dynamic import 并在之前把环境准备好。
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createDefaultStore,
  createResponseSpec,
  createRuleDraft,
  materializeRule,
} from '../src/core/store/defaults.js';
import { PAGE_CHANNEL } from '../src/shared/messages.js';
import type { EngineSnapshot } from '../src/shared/messages.js';
import type { Rule, RuleDraft } from '../src/core/types.js';

/** 记录注入层通过 postMessage 上报的事件 */
const reported: Array<{ type: string; entry?: Record<string, unknown> }> = [];

let seq = 0;
function rule(partial: Partial<RuleDraft>): Rule {
  return materializeRule(createRuleDraft(partial), () => `r${++seq}`, 1);
}

function snapshotOf(rules: Rule[], enabled = true): EngineSnapshot {
  const def = createDefaultStore();
  return {
    enabled,
    rules,
    groups: [],
    projects: [],
    shellTemplates: def.shellTemplates,
    captureEnabled: false, // 关掉采集，避免真实 fetch 被调用
    revision: ++seq,
  };
}

/**
 * 把规则快照推给引擎，模拟 content script 的下发。
 *
 * 这里不能直接用 window.postMessage：注入层出于安全会校验 event.source === window
 * （防止 iframe 或其他窗口伪造规则下发），而 happy-dom 的 postMessage 把 source
 * 设成了一个非 window 的 EventTarget。所以显式构造带 source 的 MessageEvent。
 * 产品代码的校验是正确的，这只是测试环境的适配。
 */
async function pushSnapshot(snapshot: EngineSnapshot): Promise<void> {
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { channel: PAGE_CHANNEL, type: 'RULES_SNAPSHOT', snapshot },
      source: window,
    }),
  );
  await new Promise((r) => setTimeout(r, 0));
}

/** 原始 fetch 的替身：命中它说明请求被放行了（没有被 mock） */
const passthroughFetch = vi.fn(
  async () => new Response('REAL', { status: 200, headers: { 'content-type': 'text/plain' } }),
);

beforeAll(async () => {
  // 装上原始 fetch 的替身，注入层会保存它作为 originalFetch
  window.fetch = passthroughFetch as unknown as typeof fetch;

  // 拦下注入层的上报，避免污染页面
  window.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as { channel?: string; type?: string; entry?: Record<string, unknown> };
    if (d?.channel === PAGE_CHANNEL && d.type === 'REQUEST_EVENT') {
      reported.push({ type: d.type, entry: d.entry });
    }
  });

  // 副作用式 import：这一行会安装 hook
  await import('../src/hosts/inject/index.js');
});

// ═══════════════════════════════════════════════════════════

describe('引擎安装', () => {
  it('暴露调试入口', () => {
    expect((window as unknown as { __MOCK_STUDIO__: unknown }).__MOCK_STUDIO__).toBeDefined();
  });

  it('fetch 与 XHR.send 都已被替换', () => {
    expect(window.fetch).not.toBe(passthroughFetch);
    expect(XMLHttpRequest.prototype.send).toBeDefined();
  });
});

describe('规则未就绪时 fail-open 放行', () => {
  it('没有快照时请求走原始 fetch，并记录漏网', async () => {
    passthroughFetch.mockClear();
    const res = await fetch('/api/before-ready');
    expect(await res.text()).toBe('REAL');
    expect(passthroughFetch).toHaveBeenCalledTimes(1);

    const api = (window as unknown as { __MOCK_STUDIO__: { stats: { missedBeforeReady: number } } })
      .__MOCK_STUDIO__;
    expect(api.stats.missedBeforeReady).toBeGreaterThan(0);
  });
});

describe('fetch 拦截', () => {
  it('命中规则时返回 mock 内容，且真实请求不发出', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          name: 'goods',
          match: { urlMode: 'contains', url: '/api/goods', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"list":[1,2,3]}' }) }],
        }),
      ]),
    );

    passthroughFetch.mockClear();
    const res = await fetch('/api/goods/list');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ list: [1, 2, 3] });
    // 关键：真实请求根本没发出 —— 这正是虚拟接口不会 404 的原因
    expect(passthroughFetch).not.toHaveBeenCalled();
  });

  it('未命中的请求正常放行', async () => {
    passthroughFetch.mockClear();
    const res = await fetch('/api/other/thing');
    expect(await res.text()).toBe('REAL');
    expect(passthroughFetch).toHaveBeenCalledTimes(1);
  });

  it('自定义状态码生效', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/boom', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 500, body: '{"err":1}' }) }],
        }),
      ]),
    );
    const res = await fetch('/api/boom');
    expect(res.status).toBe(500);
  });

  it('总开关关闭时全部放行', async () => {
    await pushSnapshot(
      snapshotOf(
        [
          rule({
            match: { urlMode: 'contains', url: '/api/goods', methods: [], hosts: [] },
            variants: [{ name: '默认', response: createResponseSpec({ body: '{"mocked":true}' }) }],
          }),
        ],
        false,
      ),
    );

    passthroughFetch.mockClear();
    const res = await fetch('/api/goods/list');
    expect(await res.text()).toBe('REAL');
    expect(passthroughFetch).toHaveBeenCalledTimes(1);
  });

  it('Request 对象作为入参也能识别', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/req-obj', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"ok":1}' }) }],
        }),
      ]),
    );
    const res = await fetch(new Request('https://localhost/api/req-obj'));
    expect(await res.json()).toEqual({ ok: 1 });
  });

  it('method 过滤生效', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/only-post', methods: ['POST'], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"posted":1}' }) }],
        }),
      ]),
    );

    passthroughFetch.mockClear();
    // GET 不该命中
    expect(await (await fetch('/api/only-post')).text()).toBe('REAL');
    // POST 该命中
    expect(await (await fetch('/api/only-post', { method: 'POST' })).json()).toEqual({ posted: 1 });
    expect(passthroughFetch).toHaveBeenCalledTimes(1);
  });

  it('套响应外壳', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/shelled', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '[7,8]',
            shellTemplateId: 'shell-status-message-data' }) }],
        }),
      ]),
    );
    const res = await fetch('/api/shelled');
    expect(await res.json()).toEqual({ status: 0, message: 'ok', data: [7, 8] });
  });

  it('204 / 205 / 304 空响应体状态码不会因默认 body 抛 TypeError', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/no-content', methods: ['DELETE'], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 204, body: '{}' }) }],
        }),
        rule({
          match: { urlMode: 'contains', url: '/api/reset-content', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 205, body: '{}' }) }],
        }),
        rule({
          match: { urlMode: 'contains', url: '/api/not-modified', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 304, body: '{}' }) }],
        }),
      ]),
    );

    const res204 = await fetch('/api/no-content', { method: 'DELETE' });
    expect(res204.status).toBe(204);
    expect(res204.statusText).toBe('No Content');
    expect(await res204.text()).toBe('');

    const res205 = await fetch('/api/reset-content');
    expect(res205.status).toBe(205);
    expect(res205.statusText).toBe('Reset Content');
    expect(await res205.text()).toBe('');

    const res304 = await fetch('/api/not-modified');
    expect(res304.status).toBe(304);
    expect(res304.statusText).toBe('Not Modified');
    expect(await res304.text()).toBe('');
  });
});

describe('fetch 取消与客户端超时（AbortSignal）', () => {
  it('调用前已 abort 的 signal 立即 reject，不放行真实请求', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/pre-aborted', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"ok":1}' }) }],
        }),
      ]),
    );

    passthroughFetch.mockClear();
    const ac = new AbortController();
    ac.abort(new DOMException('cancelled before send', 'AbortError'));

    await expect(fetch('/api/pre-aborted', { signal: ac.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(passthroughFetch).not.toHaveBeenCalled();
  });

  it('delayMs 延迟期间 abort 会立即以取消原因 reject', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/slow-abort', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"ok":1}', delayMs: 200 }) }],
        }),
      ]),
    );

    const ac = new AbortController();
    const started = Date.now();
    const promise = fetch('/api/slow-abort', { signal: ac.signal });
    setTimeout(() => ac.abort(), 20);

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(150);
  });

  it('behavior: timeout 在 signal 触发超时/取消时能够正常 reject', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/hang-timeout', methods: [], hosts: [] },
          variants: [
            { name: '超时', response: createResponseSpec({ behavior: 'timeout', body: '{}' }) },
          ],
        }),
      ]),
    );

    const ac = new AbortController();
    const timeoutErr = new DOMException('signal timed out', 'TimeoutError');
    const promise = fetch('/api/hang-timeout', { signal: ac.signal });
    setTimeout(() => ac.abort(timeoutErr), 20);

    await expect(promise).rejects.toBe(timeoutErr);
  });

  it('behavior: networkError 在延迟期间被 abort 时优先返回取消错误而非 Failed to fetch', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/neterr-abort', methods: [], hosts: [] },
          variants: [
            { name: '断网', response: createResponseSpec({ behavior: 'networkError', delayMs: 200 }) },
          ],
        }),
      ]),
    );

    const ac = new AbortController();
    const promise = fetch('/api/neterr-abort', { signal: ac.signal });
    setTimeout(() => ac.abort(), 20);

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('Request 对象携带的 signal 同样生效', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/req-signal', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"ok":1}', delayMs: 200 }) }],
        }),
      ]),
    );

    const ac = new AbortController();
    const req = new Request('https://localhost/api/req-signal', { signal: ac.signal });
    const promise = fetch(req);
    setTimeout(() => ac.abort(), 20);

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('XHR 拦截（axios 走这条）', () => {
  /** 用 onload 属性形式监听 */
  function xhrViaProperty(url: string, method = 'GET'): Promise<XMLHttpRequest> {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open(method, url);
      x.onload = () => resolve(x);
      x.onerror = () => reject(new Error('xhr error'));
      x.send();
    });
  }

  /** 用 addEventListener 形式监听 —— axios 实际用的是这种 */
  function xhrViaListener(url: string): Promise<XMLHttpRequest> {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('GET', url);
      x.addEventListener('loadend', () => resolve(x));
      x.addEventListener('error', () => reject(new Error('xhr error')));
      x.send();
    });
  }

  it('onload 属性形式能收到 mock 响应', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-prop', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"via":"prop"}' }) }],
        }),
      ]),
    );

    const x = await xhrViaProperty('/api/xhr-prop');
    expect(x.status).toBe(200);
    expect(x.readyState).toBe(4);
    expect(JSON.parse(x.responseText)).toEqual({ via: 'prop' });
  });

  it('addEventListener 形式同样能收到（这是 axios 的方式）', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-listener', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"via":"listener"}' }) }],
        }),
      ]),
    );

    const x = await xhrViaListener('/api/xhr-listener');
    expect(JSON.parse(x.responseText)).toEqual({ via: 'listener' });
  });

  it('响应头可读（axios 会读 content-type 决定是否自动 parse）', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-headers', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{}' }) }],
        }),
      ]),
    );

    const x = await xhrViaProperty('/api/xhr-headers');
    expect(x.getResponseHeader('content-type')).toBe('application/json');
    expect(x.getAllResponseHeaders()).toContain('content-type');
  });

  it('自定义状态码生效', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-401', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 401, body: '{"msg":"过期"}' }) }],
        }),
      ]),
    );

    const x = await xhrViaProperty('/api/xhr-401');
    expect(x.status).toBe(401);
    expect(x.statusText).toBe('Unauthorized');
  });

  it('responseURL 指向请求的地址', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-url', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{}' }) }],
        }),
      ]),
    );

    const x = await xhrViaProperty('/api/xhr-url');
    expect(x.responseURL).toContain('/api/xhr-url');
  });

  it('多个 XHR 实例互不干扰（getter 定义在实例上而非原型）', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          name: 'a',
          match: { urlMode: 'contains', url: '/api/multi-a', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"which":"a"}' }) }],
        }),
        rule({
          name: 'b',
          match: { urlMode: 'contains', url: '/api/multi-b', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 201, body: '{"which":"b"}' }) }],
        }),
      ]),
    );

    const [a, b] = await Promise.all([
      xhrViaProperty('/api/multi-a'),
      xhrViaProperty('/api/multi-b'),
    ]);

    expect(JSON.parse(a.responseText)).toEqual({ which: 'a' });
    expect(JSON.parse(b.responseText)).toEqual({ which: 'b' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(201);
  });

  it('204 状态码下 XHR 返回空响应体（responseType=json 时 response 为 null）', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-204', methods: ['DELETE'], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ status: 204, body: '{"ignored":1}' }) }],
        }),
      ]),
    );

    const x = await new Promise<XMLHttpRequest>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('DELETE', '/api/xhr-204');
      xhr.responseType = 'json';
      xhr.onload = () => resolve(xhr);
      xhr.onerror = () => reject(new Error('xhr error'));
      xhr.send();
    });
    expect(x.status).toBe(204);
    expect(x.statusText).toBe('No Content');
    expect(x.responseText).toBe('');
    expect(x.response).toBeNull();
  });

  it('delayMs 期间调用 xhr.abort() 触发 abort/loadend 且不再派发 load', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-abort', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{"ok":1}', delayMs: 80 }) }],
        }),
      ]),
    );

    const events: string[] = [];
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/xhr-abort');
    xhr.addEventListener('load', () => events.push('load'));
    xhr.addEventListener('abort', () => events.push('abort'));
    xhr.addEventListener('loadend', () => events.push('loadend'));
    xhr.send();

    // 延迟尚未结束前，readyState 不应提前变成 DONE(4)
    expect(xhr.readyState).toBe(1);

    xhr.abort();
    expect(events).toEqual(['abort', 'loadend']);
    expect(xhr.readyState).toBe(0);

    // 等超过 delayMs，确认原定时器已被清理，不会补发幽灵 load
    await new Promise((r) => setTimeout(r, 120));
    expect(events).toEqual(['abort', 'loadend']);
  });

  it('behavior: timeout 在设置 xhr.timeout 时触发 timeout/loadend（适配 axios timeout）', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-hang', methods: [], hosts: [] },
          variants: [{ name: '超时', response: createResponseSpec({ behavior: 'timeout', body: '{}' }) }],
        }),
      ]),
    );

    const events: string[] = [];
    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/xhr-hang');
      xhr.timeout = 30;
      xhr.addEventListener('load', () => events.push('load'));
      xhr.addEventListener('timeout', () => events.push('timeout'));
      xhr.addEventListener('loadend', () => {
        events.push('loadend');
        resolve();
      });
      xhr.send();
    });

    expect(events).toEqual(['timeout', 'loadend']);
  });

  it('xhr.timeout 小于 delayMs 时优先触发客户端 timeout 且抑制后续 load', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/xhr-slow-timeout', methods: [], hosts: [] },
          variants: [{ name: '慢', response: createResponseSpec({ body: '{"ok":1}', delayMs: 120 }) }],
        }),
      ]),
    );

    const events: string[] = [];
    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/xhr-slow-timeout');
      xhr.timeout = 25;
      xhr.addEventListener('load', () => events.push('load'));
      xhr.addEventListener('timeout', () => events.push('timeout'));
      xhr.addEventListener('loadend', () => {
        events.push('loadend');
        resolve();
      });
      xhr.send();
    });

    await new Promise((r) => setTimeout(r, 130));
    expect(events).toEqual(['timeout', 'loadend']);
  });
});

describe('延迟模拟', () => {
  it('fetch 按 delayMs 延后返回', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/slow', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{}', delayMs: 60 }) }],
        }),
      ]),
    );

    const started = Date.now();
    await fetch('/api/slow');
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
  });
});

describe('上报', () => {
  it('命中 mock 时上报规则信息，供 DevTools 面板展示', async () => {
    const r = rule({
      name: '上报测试',
      match: { urlMode: 'contains', url: '/api/reported', methods: [], hosts: [] },
      variants: [{ name: '默认', response: createResponseSpec({ body: '{"x":1}' }) }],
    });
    await pushSnapshot(snapshotOf([r]));

    reported.length = 0;
    await fetch('/api/reported');
    await new Promise((res) => setTimeout(res, 10));

    const hit = reported.find((e) => e.entry?.url && String(e.entry.url).includes('/api/reported'));
    expect(hit).toBeDefined();
    expect(hit!.entry!.mocked).toBe(true);
    expect(hit!.entry!.ruleName).toBe('上报测试');
    expect(hit!.entry!.ruleId).toBe(r.id);
  });

  it('保存可安全重放的 fetch 请求头和文本请求体', async () => {
    const r = rule({
      match: { urlMode: 'contains', url: '/api/replayable', methods: [], hosts: [] },
      variants: [{ name: '默认', response: createResponseSpec() }],
    });
    await pushSnapshot(snapshotOf([r]));

    reported.length = 0;
    await fetch('/api/replayable', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-case': 'replay' },
      body: '{"name":"Mock Studio"}',
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    const hit = reported.find((event) => String(event.entry?.url).includes('/api/replayable'));
    expect(hit, JSON.stringify(reported)).toBeDefined();
    expect(hit?.entry?.replay).toEqual({
      headers: { 'content-type': 'application/json', 'x-case': 'replay' },
      body: '{"name":"Mock Studio"}',
      bodyUnavailable: false,
    });
  });

  it('不读取 FormData 等不可安全序列化的请求体', async () => {
    const r = rule({
      match: { urlMode: 'contains', url: '/api/upload', methods: [], hosts: [] },
      variants: [{ name: '默认', response: createResponseSpec() }],
    });
    await pushSnapshot(snapshotOf([r]));

    const form = new FormData();
    form.set('name', 'fixture');
    reported.length = 0;
    await fetch('/api/upload', { method: 'POST', body: form });
    await new Promise((resolve) => setTimeout(resolve, 10));

    const hit = reported.find((event) => String(event.entry?.url).includes('/api/upload'));
    expect(hit, JSON.stringify(reported)).toBeDefined();
    expect(hit?.entry?.replay).toEqual({ headers: {}, body: null, bodyUnavailable: true });
  });

  it('保存 XHR 的请求头和文本请求体用于重放', async () => {
    const r = rule({
      match: { urlMode: 'contains', url: '/api/xhr-replay', methods: [], hosts: [] },
      variants: [{ name: '默认', response: createResponseSpec() }],
    });
    await pushSnapshot(snapshotOf([r]));

    reported.length = 0;
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/xhr-replay');
    xhr.setRequestHeader('content-type', 'application/x-www-form-urlencoded');
    xhr.send('name=fixture');
    await new Promise((resolve) => setTimeout(resolve, 10));

    const hit = reported.find((event) => String(event.entry?.url).includes('/api/xhr-replay'));
    expect(hit?.entry?.replay).toEqual({
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=fixture',
      bodyUnavailable: false,
    });
  });
});

describe('健壮性：引擎绝不能拖垮页面', () => {
  it('非法正则规则不影响其他请求', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          name: '坏正则',
          match: { urlMode: 'regex', url: '[invalid(', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{}' }) }],
        }),
      ]),
    );

    passthroughFetch.mockClear();
    // 不该抛异常，应该正常放行
    const res = await fetch('/api/anything');
    expect(await res.text()).toBe('REAL');
  });

  it('响应体是非法 JSON 时照样原样返回（允许草稿状态）', async () => {
    await pushSnapshot(
      snapshotOf([
        rule({
          match: { urlMode: 'contains', url: '/api/bad-json', methods: [], hosts: [] },
          variants: [{ name: '默认', response: createResponseSpec({ body: '{not json' }) }],
        }),
      ]),
    );

    const res = await fetch('/api/bad-json');
    expect(await res.text()).toBe('{not json');
  });
});
