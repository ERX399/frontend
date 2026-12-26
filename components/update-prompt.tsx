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
import { useCountdown } from '@/lib/use-countdown';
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

  if (!targetBuild) return null;

  return (
    <UpdatePromptDialog
      targetBuild={targetBuild}
      onCancel={() => {
        dismissUpdate(targetBuild);
        setTargetBuild(null);
      }}
    />
  );
}

function UpdatePromptDialog({
  targetBuild,
  onCancel,
}: {
  targetBuild: string;
  onCancel: () => void;
}) {
  const confirmUpdate = useCallback(() => {
    reloadToLatest(targetBuild);
  }, [targetBuild]);
  const secondsLeft = useCountdown(UPDATE_CONFIRM_SECONDS * 1000, confirmUpdate);

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        aria-labelledby="update-prompt-title"
        aria-describedby="update-prompt-description"
      >
        <DialogHeader>
          <DialogTitle id="update-prompt-title">发现新版本</DialogTitle>
        </DialogHeader>
        <DialogDescription id="update-prompt-description">
          站点已发布新版本，页面将自动刷新，并保留当前浏览页。
        </DialogDescription>
        <DialogFooter className="mt-2">
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={confirmUpdate} aria-label="确定并立即刷新" className="tabular-nums">
            {`确定 (${secondsLeft}s)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}