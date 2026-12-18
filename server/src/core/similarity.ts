/**
 * Token-based title similarity used to stop the agent from flooding the
 * backlog with near-duplicate tasks.
 */

const STOP_WORDS = new Set([
  'и',
  'в',
  'во',
  'на',
  'для',
  'с',
  'со',
  'по',
  'к',
  'ко',
  'из',
  'от',
  'до',
  'за',
  'не',
  'а',
  'но',
  'или',
  'the',
  'a',
  'an',
  'to',
  'for',
  'of',
  'in',
  'on',
  'with',
  'and',
  'or',
  'is',
]);

const RU_ENDINGS = [
  'иями',
  'ями',
  'ами',
  'иях',
  'иям',
  'ием',
  'ого',
  'его',
  'ому',
  'ему',
  'ыми',
  'ими',
  'ешь',
  'ишь',
  'ете',
  'ите',
  'ила',
  'ило',
  'или',
  'ать',
  'ять',
  'ить',
  'еть',
  'уть',
  'оть',
  'ыть',
  'ией',
  'ию',
  'ия',
  'ие',
  'ии',
  'ов',
  'ев',
  'ей',
  'ой',
  'ий',
  'ый',
  'ая',
  'яя',
  'ое',
  'ее',
  'ые',
  'ие',
  'ам',
  'ям',
  'ах',
  'ях',
  'ом',
  'ем',
  'ую',
  'юю',
  'у',
  'ю',
  'а',
  'я',
  'о',
  'е',
  'ы',
  'и',
  'ь',
  'й',
];

const EN_ENDINGS = ['ing', 'ed', 'es', 's', 'ly', 'ment', 'tion', 'ness'];

function stem(token: string): string {
  let t = token;
  if (/^[а-яё]+$/u.test(t)) {
    for (const ending of RU_ENDINGS) {
      if (t.length - ending.length >= 3 && t.endsWith(ending)) {
        t = t.slice(0, -ending.length);
        break;
      }
    }
    return t;
  }
  if (/^[a-z]+$/.test(t)) {
    for (const ending of EN_ENDINGS) {
      if (t.length - ending.length >= 3 && t.endsWith(ending)) {
        t = t.slice(0, -ending.length);
        break;
      }
    }
    return t;
  }
  return t;
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function titleTokens(title: string): string[] {
  const normalized = normalizeTitle(title);
  if (!normalized) return [];
  const tokens = normalized
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
    .map(stem)
    .filter(Boolean);
  return [...new Set(tokens)];
}

/** Sørensen–Dice coefficient over token sets, 0..1. */
export function titleSimilarity(a: string, b: string): number {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (ta.length === 0 || tb.length === 0) {
    return normalizeTitle(a) === normalizeTitle(b) ? 1 : 0;
  }
  const setB = new Set(tb);
  let intersection = 0;
  for (const token of new Set(ta)) {
    if (setB.has(token)) intersection += 1;
  }
  return (2 * intersection) / (ta.length + tb.length);
}

export interface SimilarCandidate {
  id: number;
  title: string;
}

export interface SimilarMatch {
  id: number;
  title: string;
  score: number;
}

export function findSimilarTitles(
  title: string,
  candidates: SimilarCandidate[],
  threshold: number,
): SimilarMatch[] {
  const matches: SimilarMatch[] = [];
  for (const candidate of candidates) {
    const score = titleSimilarity(title, candidate.title);
    if (score >= threshold) {
      matches.push({ id: candidate.id, title: candidate.title, score });
    }
  }
  matches.sort((a, b) => b.score - a.score || a.id - b.id);
  return matches;
}
