import { useState } from 'react';
import { searchOpen, searchSourcesSave, searchSourceUrl, searchTemplateError, useSearchSources } from '../lib/search-sources';
import { ISearchSource, SearchSourceKind } from '../types';

/** What the examples under each site search for. */
const SAMPLE = { title: 'Apartment 7A', year: 2024 };

const KINDS: Array<{ id: SearchSourceKind; label: string }> = [
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV' },
];

const INPUT = 'h-10 min-w-0 rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-[#4A4943]';

const rowError = (row: Pick<ISearchSource, 'name' | 'url'>) => (!row.name.trim() ? 'Add a name.' : searchTemplateError(row.url));

const KindToggles = ({ kinds, onChange }: { kinds: SearchSourceKind[]; onChange: (kinds: SearchSourceKind[]) => void }) => (
  <div className="flex shrink-0 gap-1.5">
    {KINDS.map((kind) => {
      const on = kinds.includes(kind.id);
      return (
        <button
          key={kind.id}
          type="button"
          title={on && kinds.length === 1 ? 'A site is offered for movies, TV or both' : undefined}
          className="flex h-10 items-center rounded-lg border px-3 text-[13px]"
          style={{
            borderColor: on ? '#E8BC5A66' : '#2E2E36',
            background: on ? '#E8BC5A1f' : 'transparent',
            color: on ? '#E8BC5A' : '#85837D',
          }}
          onClick={() => {
            const next = on ? kinds.filter((id) => id !== kind.id) : [...kinds, kind.id];
            if (next.length) onChange(next);
          }}
        >
          {kind.label}
        </button>
      );
    })}
  </div>
);

/**
 * Settings > Search sites: the sites a detail page's "Find download" opens in the browser,
 * searched for the title. Saved on the server, so every computer and browser gets the same list.
 */
export const SearchSourcesSettings = () => {
  const saved = useSearchSources();
  /** Unsaved edits; null follows the saved list. */
  const [edited, setRows] = useState<ISearchSource[] | null>(null);
  const rows = edited ?? saved;
  const [draft, setDraft] = useState({ name: '', url: '' });
  const [draftKinds, setDraftKinds] = useState<SearchSourceKind[]>(['movie', 'tv']);
  const [draftError, setDraftError] = useState('');
  const [message, setMessage] = useState('');

  if (!rows) return <p className="text-sm text-text-3">Loading…</p>;

  /** Saves the list when every site is valid; an invalid one shows its error and waits. */
  const commit = async (next: ISearchSource[]) => {
    setRows(next);
    if (next.some((row) => rowError(row))) return;
    setMessage('');
    try {
      await searchSourcesSave(next);
      setRows(null);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save');
    }
  };

  const patch = (id: string, changes: Partial<ISearchSource>) => rows.map((row) => (row.id === id ? { ...row, ...changes } : row));

  const add = async () => {
    const error = rowError(draft);
    if (error) {
      setDraftError(error);
      return;
    }
    setDraftError('');
    // The server gives it an id.
    await commit([...rows, { id: '', name: draft.name.trim(), url: draft.url.trim(), kinds: draftKinds }]);
    setDraft({ name: '', url: '' });
    setDraftKinds(['movie', 'tv']);
  };

  const draftPreview = !searchTemplateError(draft.url) ? searchSourceUrl(draft.url.trim(), SAMPLE.title, SAMPLE.year) : '';

  return (
    <section>
      <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Search sites</h2>
      <p className="m-0 max-w-[680px] text-sm text-text-2">
        Sites the <span className="text-text-1">Find download</span> button on a movie or show opens in your browser, already searched for the title. Admin only.
      </p>

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Sites</div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
        {rows.length === 0 ? <p className="m-0 px-5 py-4 text-sm text-text-3">None yet. Add one below.</p> : null}
        {rows.map((row, index) => {
          const error = rowError(row);
          return (
            <div key={row.id || index} className="flex flex-col gap-2 px-5 py-4" style={{ borderTop: index === 0 ? 0 : '1px solid #2E2E36' }}>
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  className={`${INPUT} w-[170px] font-medium`}
                  aria-label="Name"
                  placeholder="Name"
                  value={row.name}
                  onChange={(event) => setRows(patch(row.id, { name: event.target.value }))}
                  onBlur={() => { void commit(rows); }}
                />
                <input
                  className={`${INPUT} flex-1 basis-[300px] font-mono text-[13px]`}
                  aria-label="Search URL"
                  placeholder="Search URL"
                  value={row.url}
                  spellCheck={false}
                  onChange={(event) => setRows(patch(row.id, { url: event.target.value }))}
                  onBlur={() => { void commit(rows); }}
                />
                <KindToggles kinds={row.kinds} onChange={(kinds) => { void commit(patch(row.id, { kinds })); }} />
                <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    title="Move up"
                    className="flex h-8 w-8 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-text-1 disabled:opacity-30 disabled:hover:bg-transparent"
                    disabled={index === 0}
                    onClick={() => {
                      const next = rows.slice();
                      [next[index - 1], next[index]] = [next[index], next[index - 1]];
                      void commit(next);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    title={`Delete ${row.name || 'site'}`}
                    className="flex h-8 w-8 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-danger"
                    onClick={() => { void commit(rows.filter((item) => item.id !== row.id)); }}
                  >
                    ✕
                  </button>
                </div>
              </div>
              {error ? (
                <div className="text-[13px] text-danger">{error} Not saved yet.</div>
              ) : (
                <div className="flex min-w-0 items-center gap-2 text-xs text-text-3">
                  <span className="shrink-0">{SAMPLE.title} opens</span>
                  <button
                    type="button"
                    className="min-w-0 truncate font-mono text-text-2 hover:text-accent"
                    title="Try it"
                    onClick={() => searchOpen(searchSourceUrl(row.url, SAMPLE.title, SAMPLE.year))}
                  >
                    {searchSourceUrl(row.url, SAMPLE.title, SAMPLE.year)}
                  </button>
                </div>
              )}
            </div>
          );
        })}
        <form
          className="flex flex-col gap-2.5 rounded-b-xl border-t border-line bg-[#111114] px-5 py-4"
          onSubmit={(event) => { event.preventDefault(); void add(); }}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              className={`${INPUT} w-[170px]`}
              aria-label="Name"
              placeholder="Name"
              value={draft.name}
              onChange={(event) => { setDraft({ ...draft, name: event.target.value }); setDraftError(''); }}
            />
            <input
              className={`${INPUT} flex-1 basis-[300px] font-mono text-[13px]`}
              aria-label="Search URL"
              placeholder="Search URL"
              value={draft.url}
              spellCheck={false}
              onChange={(event) => { setDraft({ ...draft, url: event.target.value }); setDraftError(''); }}
            />
            <KindToggles kinds={draftKinds} onChange={setDraftKinds} />
            <button type="submit" className="flex h-10 items-center whitespace-nowrap rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-line">
              Add site
            </button>
          </div>
          {draftError ? <div className="text-[13px] text-danger">{draftError}</div> : null}
          {!draftError && draftPreview ? (
            <div className="truncate text-xs text-text-3">
              {SAMPLE.title} opens <span className="font-mono text-text-2">{draftPreview}</span>
            </div>
          ) : null}
        </form>
      </div>
      {message ? <p className="mt-3 text-sm text-danger">{message}</p> : null}

      <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Search URL</div>
      <div className="rounded-xl border border-line bg-surface-1 px-5 py-4 text-[13px] leading-relaxed text-text-2">
        <p className="m-0">
          Search the site for <span className="font-mono text-text-1">test</span>, copy the address from the browser, and replace{' '}
          <span className="font-mono text-text-1">test</span> with <span className="font-mono text-accent">{'{title}'}</span>.
          Add <span className="font-mono text-accent">{'{year}'}</span> for the movie’s year; shows leave it out, since their release names don’t carry one.
        </p>
        <p className="m-0 mt-2 text-text-3">
          Titles are searched the way release names spell them: lower case, no accents, apostrophes or punctuation, spaces as +.
          HDEncode’s is <span className="font-mono text-text-2">https://hdencode.org/?s={'{title}'}+{'{year}'}</span>.
        </p>
      </div>
    </section>
  );
};
