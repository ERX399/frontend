'use client';

import { useEffect } from 'react';
import { siteConfig } from '@/lib/config/site';

export function Analytics() {
  useEffect(() => {
    loadUmami();
  }, []);

  return null;
}

function loadUmami() {
  const src = siteConfig.analytics.umami.src;
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement('script');
  script.defer = true;
  script.src = src;
  script.setAttribute('data-website-id', siteConfig.analytics.umami.websiteId);
  document.head.appendChild(script);
}
