import { describe, expect, it } from 'vitest';
import { GravityFilter, magnitude, summarize, type SensorSample } from '../src/sensor/recording';

const sample = (t: number, acc: [number, number, number]): SensorSample => ({
  t,
  acc,
  accG: acc,
  rot: [0, 0, 0],
  ori: null,
});

describe('GravityFilter', () => {
  it('静止していれば重力を取り除いてほぼ 0 になる', () => {
    const f = new GravityFilter();
    let out: [number, number, number] = [1, 1, 1];
    for (let i = 0; i < 200; i++) out = f.apply([0, 9.81, 0], 0.01);
    expect(magnitude(out)).toBeLessThan(1e-6);
  });

  it('急な振りは残り、そのあと重力に追いつく', () => {
    const f = new GravityFilter(0.4);
    for (let i = 0; i < 100; i++) f.apply([0, 9.81, 0], 0.01);
    // 一瞬の強い加速
    const spike = f.apply([15, 9.81, 0], 0.01);
    expect(spike[0]).toBeGreaterThan(14);
    // 振りが終われば小さく戻る
    let out = spike;
    for (let i = 0; i < 300; i++) out = f.apply([0, 9.81, 0], 0.01);
    expect(magnitude(out)).toBeLessThan(0.1);
  });
});

describe('summarize', () => {
  it('長さ・周波数・最大加速度を求める', () => {
    const samples = Array.from({ length: 101 }, (_, i) => sample(i / 100, [0, i === 50 ? 12 : 1, 0]));
    const s = summarize(samples);
    expect(s.duration).toBeCloseTo(1, 6);
    expect(s.rateHz).toBeCloseTo(100, 6);
    expect(s.maxAccel).toBeCloseTo(12, 6);
  });

  it('サンプルが足りなければ 0 を返す', () => {
    expect(summarize([])).toEqual({ duration: 0, rateHz: 0, maxAccel: 0 });
  });
});
