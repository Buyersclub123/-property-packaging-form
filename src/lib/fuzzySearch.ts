// Fuzzy search for every search box (JT 15/12: "why would we not have a fuzzy search for everything?").
// Ignores case, punctuation and commas; words can be typed in any order and part-typed; small typos still match;
// street types match their short forms (Street/St, Avenue/Av/Ave...). Client-safe: no server imports.
import { MULTI_WORD_STREET_TYPES, STREET_TYPE_FULL_NAME } from '@/lib/streetTypes';

export function searchWords(value: string): string[] {
  let text = value.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ');
  for (const [phrase, joined] of MULTI_WORD_STREET_TYPES) text = text.replace(phrase, joined);
  return text.trim().split(' ').filter(Boolean);
}

/** The word as typed, plus its full street-type name when it is a short form (st -> street). */
function forms(word: string): string[] {
  const full = STREET_TYPE_FULL_NAME[word];
  return full ? [word, full] : [word];
}

function distance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

const allowedTypos = (word: string) => (word.length <= 3 ? 0 : word.length <= 6 ? 1 : 2);

function wordMatches(query: string, words: string[], joined: string): boolean {
  // Short words and numbers must start a word, so "3" doesn't match 5113.
  if (words.some((w) => w.startsWith(query)) || (query.length >= 3 && joined.includes(query))) return true;
  const typos = allowedTypos(query);
  if (!typos) return false;
  // Compare with the whole word, and with its start for a part-typed word.
  return words.some((w) => distance(query, w) <= typos || (w.length > query.length && distance(query, w.slice(0, query.length)) <= typos));
}

/** True when every word of the search appears in the text, in any order, allowing small typos. An empty search matches. */
export function fuzzyMatch(text: string, search: string | undefined): boolean {
  const queryWords = searchWords(search || '');
  if (!queryWords.length) return true;
  const typed = searchWords(text || '');
  const words = typed.flatMap(forms);
  const joined = words.join(' ');
  const queryCompact = queryWords.join('');
  if (queryCompact.length >= 4 && typed.join('').includes(queryCompact)) return true;
  return queryWords.every((q) => forms(q).some((f) => wordMatches(f, words, joined)));
}
