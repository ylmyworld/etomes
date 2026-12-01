import { useCallback, useEffect, useState, type UIEvent } from 'react';

/** Fixed-height list virtualization: only rows inside the viewport (plus overscan) are rendered. */
export function useVirtualRows(count: number, rowHeight: number, overscan = 6) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(0);

  useEffect(() => {
    if (!el) return;
    setScrollTop(el.scrollTop);
    setViewport(el.clientHeight);
    const observer = new ResizeObserver(() => setViewport(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);

  const onScroll = useCallback((e: UIEvent<HTMLDivElement>) => setScrollTop(e.currentTarget.scrollTop), []);

  const visible = Math.ceil((viewport || 600) / rowHeight);
  const maxStart = Math.max(0, count - visible);
  const start = Math.min(maxStart, Math.max(0, Math.floor(scrollTop / rowHeight) - overscan));
  const end = Math.min(count, start + visible + overscan * 2);

  return { ref: setEl, onScroll, start, end, offset: start * rowHeight, total: count * rowHeight };
}
