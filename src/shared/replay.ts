import type { CapturedRequest } from './messages.js';

export function buildReplayInit(entry: CapturedRequest): RequestInit {
  const method = entry.method.toUpperCase();
  const canHaveBody = method !== 'GET' && method !== 'HEAD';
  const replay = entry.replay;
  if (canHaveBody && !replay) {
    throw new Error('旧记录没有请求体快照，请重新触发一次请求后再试');
  }
  if (replay?.bodyUnavailable) {
    throw new Error('该请求使用了 FormData、Blob 或流式请求体，暂不支持重放');
  }
  return {
    method,
    headers: replay?.headers ?? {},
    credentials: 'include',
    ...(canHaveBody && replay?.body != null ? { body: replay.body } : {}),
  };
}
