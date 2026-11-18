import { ReactNode } from 'react';

/**
 * Button content that turns into a spinner while busy without resizing the button:
 * the label stays in place (invisible) to hold the width, and the spinner sits centred on top.
 * `busyLabel` is read out by screen readers in place of the spinner.
 */
export const BusyLabel = ({ busy, label, busyLabel }: { busy: boolean; label: ReactNode; busyLabel: string }) => (
  <span className="relative inline-flex items-center justify-center whitespace-nowrap">
    <span className={busy ? 'invisible' : ''} aria-hidden={busy || undefined}>{label}</span>
    {busy ? (
      <span role="status" className="absolute inset-0 flex items-center justify-center">
        <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
        <span className="sr-only">{busyLabel}</span>
      </span>
    ) : null}
  </span>
);
