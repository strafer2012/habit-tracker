import { describe, expect, it } from 'vitest';
import { ringShares } from '../../src/lib/Ring';

describe('дуги групп в кольце дня', () => {
  it('пропорциональны числу привычек и в сумме дают круг', () => {
    const s = ringShares([14, 3, 7]);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(s[0]).toBeCloseTo(14 / 24);
  });
  it('маленькая группа остаётся заметной', () => {
    expect(ringShares([23, 1])[1]).toBeGreaterThan(0.08);
    expect(ringShares([5])).toEqual([1]);
    expect(ringShares([])).toEqual([]);
    expect(Math.min(...ringShares([20, 1, 1, 1, 1, 1, 1, 1, 1]))).toBeGreaterThan(0.05);
  });
});
