declare const __BUILD_ID__: string;

const DISMISS_KEY = 'shell:update-dismissed';
const UPDATE_PARAM = '__v';

export const UPDATE_CHECK_INTERVAL_MS = 30_000;
export const UPDATE_CONFIRM_SECONDS = 3;

export function getCurrentBuildId(): string {
  return __BUILD_ID__;
}

export async function fetchLatestBuildId(): Promise<string | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { buildId?: unknown };
    return typeof data.buildId === 'string' && data.buildId ? data.buildId : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isUpdateDismissed(buildId: string): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === buildId;
  } catch {
    return false;
  }
}

export function dismissUpdate(buildId: string): void {
  try {
    sessionStorage.setItem(DISMISS_KEY, buildId);
  } catch {
    /* 存储不可用时只在当前弹窗生命周期内生效 */
  }
}

export function hasNewVersion(latestBuildId: string): boolean {
  return latestBuildId !== __BUILD_ID__ && !isUpdateDismissed(latestBuildId);
}

export function reloadToLatest(targetBuildId: string): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set(UPDATE_PARAM, targetBuildId);
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

export function clearUpdateParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(UPDATE_PARAM)) return;
    url.searchParams.delete(UPDATE_PARAM);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    /* URL 异常时保持原地址 */
  }
}
