import { useEffect } from 'react';
import { takeSharedText } from '../pwa/shareText';
import { useLatest } from './useLatest';

const SHARE_QUERY_KEYS = ['share', 'text', 'title', 'url'] as const;

/**
 * Consume text stashed by the PWA Web Share Target service worker handler on launch
 * and strip share query parameters from the URL bar.
 */
export function useShareTarget(onSharedText: (text: string) => void): void {
  const onSharedTextRef = useLatest(onSharedText);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stashed = await takeSharedText();
      const params = new URLSearchParams(window.location.search);
      const hasShareQuery = SHARE_QUERY_KEYS.some((key) => params.has(key));
      if (hasShareQuery) {
        const url = new URL(window.location.href);
        SHARE_QUERY_KEYS.forEach((key) => url.searchParams.delete(key));
        window.history.replaceState({}, '', url.pathname + url.search);
      }
      if (cancelled || !stashed) return;
      onSharedTextRef.current(stashed);
    })();
    return () => {
      cancelled = true;
    };
  }, [onSharedTextRef]);
}
