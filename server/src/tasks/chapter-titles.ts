const normalize = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const INTRO_EXACT = new Set(['opening', 'intro', 'op']);
const CREDIT_EXACT = new Set(['credits', 'credit', 'end credits', 'ending', 'outro']);

export const chapterKindFromTitle = (title: string): 'intro' | 'credits' | null => {
  const n = normalize(title);
  if (!n) return null;
  if (INTRO_EXACT.has(n) || n.startsWith('opening ') || n.startsWith('intro ')) return 'intro';
  if (CREDIT_EXACT.has(n) || n.startsWith('credit') || n.startsWith('ending') || n.startsWith('outro') || n.includes('end credit')) {
    return 'credits';
  }
  return null;
};
