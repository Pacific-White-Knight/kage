import { useEffect, useState } from 'react';

/**
 * Settings > Server in the desktop app: which server this app shows, and a way to pick another
 * (the desktop app's connect page, desktop-electron/src/connect). Hidden in the browser.
 */
export const DesktopServerCard = () => {
  const api = window.mediaNinja?.server;
  const [current, setCurrent] = useState<{ url: string | null; fixed: boolean } | null>(null);

  useEffect(() => {
    if (!api) return;
    void api.current().then(setCurrent);
  }, [api]);

  if (!api) return null;
  return (
    <div className="mb-5 flex items-center gap-6 rounded-xl border border-line bg-surface-1 p-5">
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium">This desktop app is connected to</div>
        <div className="mt-1 truncate font-mono text-[13px] text-text-2">{current?.url || window.location.origin}</div>
        {current?.fixed ? (
          <div className="mt-1 text-[13px] text-text-3">Set by MEDIA_NINJA_URL, which wins over the server picked here.</div>
        ) : null}
      </div>
      <button
        type="button"
        className="flex h-10 items-center whitespace-nowrap rounded-lg bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3"
        onClick={() => { void api.change(); }}
      >
        Change server
      </button>
    </div>
  );
};
