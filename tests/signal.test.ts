import { describe, expect, it } from 'vitest';
import { mean, median, resample, smooth } from '../src/math/signal';

describe('信号の計算', () => {
  it('平均と中央値', () => {
    expect(mean([1, 2, 6])).toBe(3);
    expect(mean([])).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(3);
    expect(median([])).toBe(0);
  });

  it('ならしても一定の値は変わらず、端でも平均がずれない', () => {
    const out = smooth(new Float64Array(50).fill(2), 4);
    out.forEach((v) => expect(v).toBeCloseTo(2, 12));
  });

  it('ならすと山は低く広がり、合計はほぼ保たれる', () => {
    const a = new Float64Array(101);
    a[50] = 1;
    const out = smooth(a, 3);
    expect(out[50]).toBeLessThan(0.2);
    expect(out[47]).toBeGreaterThan(0);
    expect(out.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 3);
    expect(smooth(a, 0)).toEqual(a);
  });

  it('不規則な時刻の値を、等間隔に線形補間で並べ直す（複数の値をまとめて）', () => {
    const time = [1, 1.3, 2];
    const [x, y] = resample(time, [[0, 3, 10], [1, 1, 1]], 10);
    expect(x).toHaveLength(11);
    expect(x[0]).toBe(0);
    expect(x[2]).toBeCloseTo(2, 12);
    expect(x[3]).toBeCloseTo(3, 12);
    expect(x[10]).toBeCloseTo(10, 12);
    y.forEach((v) => expect(v).toBe(1));
  });
});
