'use client';

import { useEffect, useRef, useState } from 'react';
import { createCountdown } from '@/lib/countdown';

export function useCountdown(durationMs: number, onComplete: () => void): number {
  const initialSeconds = Math.ceil(Math.max(0, durationMs) / 1000);
  const [remainingSeconds, setRemainingSeconds] = useState(initialSeconds);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    setRemainingSeconds(Math.ceil(Math.max(0, durationMs) / 1000));
    const countdown = createCountdown({
      durationMs,
      onTick: (remainingMs) => setRemainingSeconds(Math.ceil(remainingMs / 1000)),
      onComplete: () => onCompleteRef.current(),
    });
    countdown.start();
    return () => countdown.stop();
  }, [durationMs]);

  return remainingSeconds;
}
