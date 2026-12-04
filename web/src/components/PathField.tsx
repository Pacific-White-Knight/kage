/** A folder path box with Reset and Browse… (Settings: download, library and recording folders). */
export const PathField = ({
  value,
  onChange,
  onBlur,
  onBrowse,
  reset,
  label = 'Folder path',
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  onBrowse: () => void;
  reset?: () => void;
  /** The box's accessible name and placeholder. */
  label?: string;
}) => (
  <div className="flex h-11 items-center gap-2 rounded-lg border border-line bg-bg py-0 pl-3.5 pr-1">
    <input
      className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
      aria-label={label}
      placeholder={label}
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onBlur}
    />
    {reset ? (
      <button type="button" className="flex h-[34px] items-center whitespace-nowrap rounded-md px-2.5 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={reset}>
        Reset
      </button>
    ) : null}
    <button type="button" className="flex h-[34px] items-center whitespace-nowrap rounded-md bg-surface-2 px-3 text-[13px] font-medium hover:bg-surface-3" onClick={onBrowse}>
      Browse…
    </button>
  </div>
);
