'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_CONFIRM_SECONDS,
  dismissUpdate,
  fetchLatestBuildId,
  getCurrentBuildId,
  hasNewVersion,
  reloadToLatest,
} from '@/lib/app-update';

export function UpdatePrompt() {
  const [targetBuild, setTargetBuild] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(UPDATE_CONFIRM_SECONDS);

  useEffect(() => {
    if (targetBuild) return;

    let cancelled = false;
    let poll: number | null = null;
    const currentBuild = getCurrentBuildId();

    const check = async () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      const latest = await fetchLatestBuildId();
      if (cancelled || !latest || latest === currentBuild || !hasNewVersion(latest)) return;
      setTargetBuild(latest);
    };

    const stop = () => {
      if (poll !== null) window.clearInterval(poll);
      poll = null;
    };

    const start = () => {
      stop();
      if (cancelled || document.visibilityState === 'hidden') return;
      poll = window.setInterval(check, UPDATE_CHECK_INTERVAL_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stop();
      } else {
        void check();
        start();
      }
    };

    void check();
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('pageshow', check);

    return () => {
      cancelled = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('pageshow', check);
    };
  }, [targetBuild]);

  useEffect(() => {
    if (!targetBuild) return;
    setSecondsLeft(UPDATE_CONFIRM_SECONDS);
    const deadline = Date.now() + UPDATE_CONFIRM_SECONDS * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) {
        window.clearInterval(timer);
        reloadToLatest(targetBuild);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [targetBuild]);

  const confirmUpdate = useCallback(() => {
    if (targetBuild) reloadToLatest(targetBuild);
  }, [targetBuild]);

  const cancelUpdate = useCallback(() => {
    if (targetBuild) dismissUpdate(targetBuild);
    setTargetBuild(null);
  }, [targetBuild]);

  return (
    <Dialog open={targetBuild !== null}>
      <DialogContent
        showCloseButton={false}
        aria-labelledby="update-prompt-title"
        aria-describedby="update-prompt-description"
      >
        <DialogHeader>
          <DialogTitle id="update-prompt-title">发现新版本</DialogTitle>
        </DialogHeader>
        <DialogDescription id="update-prompt-description">
          站点已发布新版本，页面将在 {secondsLeft} 秒后自动刷新，并保留当前浏览页。
        </DialogDescription>
        <DialogFooter className="mt-2">
          <Button variant="outline" onClick={cancelUpdate}>
            取消
          </Button>
          <Button onClick={confirmUpdate}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
