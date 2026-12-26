import { siteConfig } from '@/lib/config/site';

/**
 * 浏览量改从 u.520（Cloudflare 边缘缓存 1 秒）读：
 * 本站总量是 /data.json，单篇是 /pv/<slug>.json，都是固定 URL、固定跨域头。
 * u.520 自己每秒从 umami 库里取一次数，访客只碰边缘，umami 不会随访客数受压。
 *
 * 弱网策略：先拿 localStorage 里的上次数值立刻渲染，请求超时就放弃并等下一轮；
 * 链路卡住时页面不会停在「—」上等满浏览器默认的 30 秒。
 */
const PV_BASE = siteConfig.analytics.pageviews.api;

/** 单次请求硬上限——服务端实测 0.6 秒；浏览器默认要挂到 30 秒，这里 8 秒就换下一轮 */
const REQUEST_TIMEOUT_MS = 8000;

/** 首屏没拿到最近一次停留数值时，先快补两轮，避免刚好赶上边缘刷新的瞬间空窗 */
const FAST_RETRY_MS = [1200, 2800];

/** umami 写入本站访问通常在一秒内完成，留这个间隔补读一次，把自己的这次访问也算进去 */
const PAGEVIEW_COMMIT_REREAD_MS = 3000;

/** 常规轮询间隔。边缘缓存本身只有 1 秒粒度，2 秒一轮兼顾及时性和请求量 */
const PAGEVIEW_POLL_MS = 2000;

const CACHE_PREFIX = 'blog:pv:';

/** 同一 URL 的并发请求合并成一个，多组件同时挂载时不重复发 */
const inflight = new Map<string, Promise<unknown>>();

function cacheKey(key: string): string {
  return CACHE_PREFIX + key;
}

/** 上次数值：够快，够用——浏览量差一两次对读者没意义 */
export function readCachedPageviews(key: string): number | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(cacheKey(key));
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function writeCachedPageviews(key: string, n: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(cacheKey(key), String(n));
  } catch {
    /* 隐私模式或配额满，忽略 */
  }
}

async function requestJson<T>(url: string, missing: T | null = null): Promise<T | null> {
  const hit = inflight.get(url);
  if (hit) return hit as Promise<T | null>;
  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (res.status === 404) return missing;
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  inflight.set(url, task);
  task.finally(() => {
    inflight.delete(url);
  });
  return task;
}

export function loadPageviews(
  read: () => Promise<number | null>,
  apply: (n: number) => void,
  key: string,
): () => void {
  let cancelled = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let gotFresh = false;
  const timers: ReturnType<typeof setTimeout>[] = [];

  const run = () => {
    if (cancelled) return;
    read()
      .then((n) => {
        if (cancelled || typeof n !== 'number') return;
        gotFresh = true;
        apply(n);
        writeCachedPageviews(key, n);
      })
      .catch(() => {});
  };

  const stop = () => {
    if (poll) clearInterval(poll);
    poll = null;
  };

  const start = () => {
    stop();
    if (cancelled || typeof document === 'undefined' || document.visibilityState === 'hidden') return;
    poll = setInterval(run, PAGEVIEW_POLL_MS);
  };

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      stop();
    } else {
      run();
      start();
    }
  };

  const cached = readCachedPageviews(key);
  if (cached !== null) apply(cached);

  run();
  FAST_RETRY_MS.forEach((ms) => {
    timers.push(
      setTimeout(() => {
        if (!gotFresh) run();
      }, ms),
    );
  });
  timers.push(setTimeout(run, PAGEVIEW_COMMIT_REREAD_MS));
  start();
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    cancelled = true;
    timers.forEach(clearTimeout);
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** 全站总浏览量；读不到返回 null，调用方保留上一次的值，不清零 */
export async function getSitePageviews(): Promise<number | null> {
  const data = await requestJson<{ total?: number }>(`${PV_BASE}/data.json`);
  if (typeof data?.total !== 'number') return null;
  writeCachedPageviews(SITE_PAGEVIEWS_KEY, data.total);
  return data.total;
}

/** 单篇文章浏览量；没被访问过的路径在 umami 里没有记录，按 0 算 */
export async function getPostPageviews(slug: string): Promise<number | null> {
  const data = await requestJson<{ n?: number }>(
    `${PV_BASE}/pv/${encodeURIComponent(slug)}.json`,
    { n: 0 },
  );
  if (typeof data?.n !== 'number') return null;
  writeCachedPageviews(slug, data.n);
  return data.n;
}

/** 站点总量固定用这个 key 存缓存 */
export const SITE_PAGEVIEWS_KEY = 'site';