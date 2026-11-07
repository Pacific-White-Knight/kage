import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { postJson } from '../api';
import { useAuth } from '../store/auth';

export const ClipboardGrabber = () => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  const desktop = Boolean(window.mediaNinja);
  const [toast, setToast] = useState<{ text: string; href?: string; kind: 'ok' | 'warn' | 'err' } | null>(null);

  useEffect(() => {
    if (!desktop || !admin || !window.mediaNinja?.onClipboardUrls) return;
    return window.mediaNinja.onClipboardUrls((urls) => {
      void postJson<{ created: boolean; partCount: number }>('/api/downloads', { urls, source: 'clipboard' })
        .then((result) => {
          const text = result.created
            ? `Added ${result.partCount} link${result.partCount === 1 ? '' : 's'} from the clipboard`
            : 'Those links are already in the queue';
          setToast({ text, href: '/downloads', kind: result.created ? 'ok' : 'warn' });
        })
        .catch((err) => {
          const unauthorized = err instanceof Error && /unauthorized/i.test(err.message);
          setToast({
            text: unauthorized ? 'Sign in as admin to add downloads' : (err instanceof Error ? err.message : 'Could not add clipboard links'),
            kind: 'err',
          });
        });
    });
  }, [admin, desktop]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  if (!toast) return null;
  const mark = toast.kind === 'warn' ? '!' : toast.kind === 'err' ? '✕' : '✓';
  const color = toast.kind === 'warn' ? '#E8BC5A' : toast.kind === 'err' ? '#FF6369' : '#3DD68C';
  return (
    <div className="fixed bottom-6 left-6 z-40 flex items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
      <span style={{ color }}>{mark}</span>
      <span>{toast.text}</span>
      {toast.href ? (
        <Link to={toast.href} className="ml-1 text-[13px] text-accent hover:text-accent-hover" onClick={() => setToast(null)}>
          Open Downloads
        </Link>
      ) : null}
    </div>
  );
};
