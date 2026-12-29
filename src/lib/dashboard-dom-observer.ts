/** Coalesce legacy visual adapters. A DOM mutation storm must not prevent
 * the browser from painting, input handling, or processing network results. */
export function observeDashboardDom(sync: () => void, options: MutationObserverInit) {
  let frame: number | null = null;
  let disposed = false;
  const schedule = () => {
    if (disposed || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (!disposed) sync();
    });
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, options);
  return {
    schedule,
    disconnect() {
      disposed = true;
      observer.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
    },
  };
}
