import { ReactNode } from 'react';
import { WindowControls } from './WindowControls';

export const AuthScreen = ({ children }: { children: ReactNode }) => (
  <div className="relative flex min-h-screen items-center justify-center bg-bg px-6 py-16">
    {window.mediaNinja ? (
      <>
        <div className="mn-titlebar-space absolute inset-x-0 top-0" />
        <WindowControls floating />
      </>
    ) : null}
    <div className="w-full max-w-md rounded-[10px] border border-line bg-surface-1 p-8">
      {children}
    </div>
  </div>
);
