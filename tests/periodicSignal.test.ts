import { describe, expect, it } from 'vitest';
import { accelerationSeries, samplePath, speedSeries } from '../src/model/periodicSignal';

describe('等速円運動', () => {
  // 半径 0.3m を 1.5秒で一周する
  const r = 0.3;
  const period = 1.5;
  const w = (2 * Math.PI) / period;
  const path = samplePath((t) => [r * Math.cos(w * t), r * Math.sin(w * t), 0.1], period, 0.001);

  it('刻みは一周をちょうど割り切る', () => {
    expect(path.dt * path.positions.length).toBeCloseTo(period, 12);
  });

  it('速さは rω で一定', () => {
    const s = speedSeries(path, 100);
    expect(s.time.length).toBe(150);
    for (const v of s.value) expect(v).toBeCloseTo(r * w, 4);
  });

  it('加速度の大きさは rω² で一定（ならした分だけ理論どおりに小さくなる）', () => {
    const sigma = 0.015;
    const a = accelerationSeries(path, 100, sigma);
    // 回転するベクトルをガウス関数で平均すると、大きさは exp(-(ωσ)²/2) 倍になる
    const expected = r * w * w * Math.exp(-((w * sigma) ** 2) / 2);
    for (const v of a.value) expect(Math.abs(v - expected) / expected).toBeLessThan(1e-4);
  });
});

it('鋭い折り返しの加速度は、ならす幅が広いほど小さくなる', () => {
  // 0.5秒ごとに向きを変える往復運動（三角波）
  const path = samplePath((t) => {
    const ph = (t % 1) / 1;
    return [ph < 0.5 ? ph : 1 - ph, 0, 0];
  }, 1, 0.001);
  const peak = (sigma: number) => Math.max(...accelerationSeries(path, 200, sigma).value);
  expect(peak(0.02)).toBeLessThan(peak(0.005));
});
