import { Link } from 'react-router-dom';
import { IPlayVersion } from '../types';
import { Menu } from './Menu';

export const PlayVersionButton = ({
  label,
  to,
  versions,
  selectedId,
  onSelect,
  open,
  onOpenChange,
}: {
  label: string;
  to: string;
  versions: IPlayVersion[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const hasVersions = versions.length > 1;
  const selected = versions.find((row) => row.id === selectedId) || versions[0];

  return (
    <Menu open={open} onClose={() => onOpenChange(false)} className="relative flex">
      <Link
        to={to}
        className={`inline-flex h-12 items-center gap-2.5 whitespace-nowrap bg-accent px-6 text-[15px] font-semibold text-accent-on hover:bg-accent-hover hover:text-accent-on ${hasVersions ? 'rounded-l-lg rounded-r-none' : 'rounded-lg'}`}
      >
        ▶ {label}
      </Link>
      {hasVersions && selected ? (
        <button
          type="button"
          title="Choose version"
          className={`flex h-12 items-center gap-2 whitespace-nowrap rounded-r-lg border-l border-[#1A120033] pl-3 pr-3.5 font-mono text-xs font-medium text-accent-on ${open ? 'bg-accent-hover' : 'bg-accent hover:bg-accent-hover'}`}
          onClick={() => onOpenChange(!open)}
        >
          {selected.short}
          <span className="text-[10px]">▾</span>
        </button>
      ) : null}
      {open && hasVersions ? (
        <div className="absolute left-0 top-14 z-[9] w-[min(380px,calc(100vw-48px))] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
          <div className="px-2.5 py-2 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Play version</div>
          {versions.map((version) => {
            const on = version.id === selected?.id;
            return (
              <button
                key={version.id}
                type="button"
                className="flex w-full items-start gap-3 rounded-md p-2.5 text-left hover:bg-surface-3"
                style={{ background: on ? '#26262D' : 'transparent' }}
                onClick={() => {
                  onSelect?.(version.id);
                  onOpenChange(false);
                }}
              >
                <span
                  className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                  style={{ border: `1.5px solid ${on ? '#E8BC5A' : '#4A4943'}` }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: on ? '#E8BC5A' : 'transparent' }} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{version.name}</span>
                    {version.edition ? (
                      <span className="shrink-0 whitespace-nowrap rounded border border-[#E8BC5A55] px-1.5 py-px text-[11px] text-accent">
                        {version.edition}
                      </span>
                    ) : null}
                  </div>
                  {version.detail ? (
                    <div className="mt-1 font-mono text-[11px] leading-normal text-text-2">{version.detail}</div>
                  ) : null}
                  <div className="mt-1 whitespace-nowrap text-xs" style={{ color: version.direct ? '#3DD68C' : '#E8BC5A' }}>
                    {version.direct ? 'Direct play' : 'Converts on the fly for this device'}
                  </div>
                </div>
                {version.size ? (
                  <span className="mt-0.5 shrink-0 whitespace-nowrap font-mono text-[11px] text-text-3">{version.size}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </Menu>
  );
};
