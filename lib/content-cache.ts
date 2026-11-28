/**
 * 数据域（blog-data / friends-data）拉不到时的兜底。
 *
 * Cloudflare Pages 给静态资源的是 `cache-control: public, max-age=0, must-revalidate`，
 * 浏览器必须回源验证，等于没有离线能力：数据域一断，文章正文和列表就只剩骨架。
 * 这里把成功取到的 posts.json / posts-N.json / posts/<slug>.md 复制一份进
 * Cache Storage，网络失败或超时就拿旧副本顶上，并在调用方标记 stale。
 *
 * Cache Storage 只在 https 或 localhost 下可用，取不到缓存时照旧抛错，
 * 由页面原有的错误面板 + 自动刷新处理。
 */
const CACHE_NAME = 'blog-content-v1';

/** 单次请求上限：数据域正常时 1 秒内返回，超过这个时间就不值得再等 */
const DEFAULT_TIMEOUT_MS = 8000;

async function openCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

async function remember(url: string, body: string, contentType: string): Promise<void> {
  const cache = await openCache();
  if (!cache) return;
  try {
    await cache.put(url, new Response(body, { headers: { 'Content-Type': contentType } }));
  } catch {
    /* 配额满或隐私模式，忽略 */
  }
}

async function recall(url: string): Promise<Response | null> {
  const cache = await openCache();
  if (!cache) return null;
  try {
    return (await cache.match(url)) ?? null;
  } catch {
    return null;
  }
}

async function requestText(url: string, timeoutMs: number): Promise<{ body: string; contentType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return {
      body: await res.text(),
      contentType: res.headers.get('Content-Type') || 'text/plain; charset=utf-8',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 取文本；网络失败或超时则回退到上次成功的副本，stale 标记是否用了旧数据 */
export async function fetchTextCached(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<{ text: string; stale: boolean }> {
  try {
    const { body, contentType } = await requestText(url, timeoutMs);
    void remember(url, body, contentType);
    return { text: body, stale: false };
  } catch {
    const hit = await recall(url);
    if (!hit) throw new Error('数据源连不上，本地也没有缓存');
    return { text: await hit.text(), stale: true };
  }
}

/** 取 JSON；回退逻辑同 fetchTextCached */
export async function fetchJsonCached<T>(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<{ data: T; stale: boolean }> {
  const { text, stale } = await fetchTextCached(url, timeoutMs);
  return { data: JSON.parse(text) as T, stale };
}