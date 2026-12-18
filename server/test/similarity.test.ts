import { describe, expect, it } from 'vitest';
import {
  findSimilarTitles,
  normalizeTitle,
  titleSimilarity,
  titleTokens,
} from '../src/core/similarity.js';

describe('title similarity', () => {
  it('normalizes punctuation, case and ё', () => {
    expect(normalizeTitle('  Ёжик, Враг!  №1 ')).toBe('ежик враг 1');
  });

  it('stems Russian and English tokens and drops stop words', () => {
    expect(titleTokens('Патрулирование врагов в игре')).toEqual(
      expect.arrayContaining(['патрулирован', 'враг', 'игр']),
    );
    expect(titleTokens('Патрулирование врагов в игре')).not.toContain('в');
    expect(titleTokens('Enemy patrols for the level')).toEqual(['enemy', 'patrol', 'level']);
  });

  it('scores near duplicates highly', () => {
    expect(titleSimilarity('Патрулирование врагов', 'Патрулирование врага')).toBe(1);
    expect(titleSimilarity('Enemy patrol', 'Enemy patrols')).toBe(1);
    expect(titleSimilarity('Патрулирование врагов', 'Настройка звука меню')).toBeLessThan(0.2);
    expect(titleSimilarity('Баг: падение при старте', 'Баг падение при старте')).toBe(1);
  });

  it('finds and sorts matches above threshold', () => {
    const candidates = [
      { id: 1, title: 'Патрулирование врагов' },
      { id: 2, title: 'Меню паузы' },
      { id: 3, title: 'Патрулирование врага' },
    ];
    const matches = findSimilarTitles('Патрулирование врага', candidates, 0.6);
    expect(matches.map((m) => m.id)).toEqual([1, 3]);
    expect(findSimilarTitles('Совершенно другая задача', candidates, 0.6)).toEqual([]);
  });
});
