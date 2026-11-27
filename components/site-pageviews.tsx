'use client';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { getSitePageviews, loadPageviews, SITE_PAGEVIEWS_KEY } from '@/lib/pageviews';

export function SitePageviews({ className }: { className?: string }) {
  const [views, setViews] = useState<number | null>(null);
  useEffect(() => loadPageviews(getSitePageviews, setViews, SITE_PAGEVIEWS_KEY), []);
  return (
    <span className={className || 'inline-flex items-center gap-1 text-sm text-muted-foreground'}>
      <Icon icon="lucide:eye" className="size-3.5" />
      <span className="tabular-nums">
        {views === null ? '—' : views.toLocaleString()}
      </span>
      次浏览
    </span>
  );
}
