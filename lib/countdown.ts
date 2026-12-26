export type CountdownOptions = {
  durationMs: number;
  intervalMs?: number;
  now?: () => number;
  onTick?: (remainingMs: number) => void;
  onComplete?: () => void;
};

export type Countdown = {
  start: () => void;
  stop: () => void;
  restart: (durationMs?: number) => void;
  remainingMs: () => number;
};

function monotonicNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function createCountdown(options: CountdownOptions): Countdown {
  const intervalMs = options.intervalMs ?? 100;
  const now = options.now ?? monotonicNow;
  let durationMs = Math.max(0, options.durationMs);
  let deadline = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const remainingMs = () => {
    if (timer === null && deadline === 0) return durationMs;
    return Math.max(0, deadline - now());
  };

  const tick = () => {
    const remaining = Math.max(0, deadline - now());
    options.onTick?.(remaining);
    if (remaining > 0) return;
    stop();
    options.onComplete?.();
  };

  const start = () => {
    stop();
    deadline = now() + durationMs;
    if (durationMs > 0) timer = setInterval(tick, intervalMs);
    tick();
  };

  const restart = (nextDurationMs = durationMs) => {
    durationMs = Math.max(0, nextDurationMs);
    start();
  };

  return { start, stop, restart, remainingMs };
}
