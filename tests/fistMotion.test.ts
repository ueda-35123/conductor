import { describe, expect, it } from 'vitest';
import type { TimeSignature } from '../src/model/beatPatterns';
import { sampleFistAcceleration } from '../src/model/fistMotion';
import { ConductingMotion } from '../src/model/trajectory';

const TEMPO = 72;
const HARDNESS = [0, 1 / 3, 2 / 3, 1];

describe.each([2, 3, 4] as TimeSignature[])('%i拍子', (beats) => {
  it('1小節分を指定の周波数で返し、値はすべて有限で0以上', () => {
    const m = new ConductingMotion({ beats, hardness: 0.5, tempo: TEMPO });
    const f = sampleFistAcceleration(m, 100);
    expect(f.time.length).toBe(Math.round(m.measureDuration * 100));
    expect(f.value.every((_, i) => f.time[i] === i / 100)).toBe(true);
    for (const v of f.value) expect(Number.isFinite(v) && v >= 0).toBe(true);
  });

  it('小節の終わりと始めはつながる（値が跳ばない）', () => {
    const m = new ConductingMotion({ beats, hardness: 1 / 3, tempo: TEMPO });
    const a = sampleFistAcceleration(m).value;
    const step = (i: number, j: number) => Math.abs(a[i] - a[j]);
    let maxStep = 0;
    for (let i = 1; i < a.length; i++) maxStep = Math.max(maxStep, step(i, i - 1));
    expect(step(0, a.length - 1)).toBeLessThanOrEqual(maxStep + 1e-9);
  });

  it('叩き：加速度は打点で最大になる', () => {
    const m = new ConductingMotion({ beats, hardness: 1, tempo: TEMPO });
    const f = sampleFistAcceleration(m);
    let mi = 0;
    for (let i = 0; i < f.value.length; i++) if (f.value[i] > f.value[mi]) mi = i;
    const { phase } = m.beatAt(f.time[mi]);
    expect(Math.min(phase, 1 - phase)).toBeLessThan(0.03);
  });

  it('硬いほど、打点の前後の加速度の山が大きい', () => {
    const peakNearIctus = (hardness: number) => {
      const m = new ConductingMotion({ beats, hardness, tempo: TEMPO });
      const f = sampleFistAcceleration(m);
      let peak = 0;
      f.time.forEach((t, i) => {
        const { beat, phase } = m.beatAt(t);
        if (Math.min(phase, 1 - phase) >= 0.15) return;
        // 4拍子の①は、どの硬さでも垂直に折り返すので比べない
        if (beats === 4 && ((beat === 0 && phase < 0.5) || (beat === 3 && phase > 0.5))) return;
        peak = Math.max(peak, f.value[i]);
      });
      return peak;
    };
    const peaks = HARDNESS.map(peakNearIctus);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeGreaterThan(peaks[i - 1]);
  });

  it('こぶしの加速度は、指揮棒の先より小さい', () => {
    for (const hardness of HARDNESS) {
      const m = new ConductingMotion({ beats, hardness, tempo: TEMPO });
      const fist = Math.max(...sampleFistAcceleration(m).value);
      const tip = Math.max(...m.sampleAcceleration().value);
      expect(fist).toBeLessThan(tip);
    }
  });
});

it('テンポが速いほど加速度が大きい', () => {
  const peak = (tempo: number) =>
    Math.max(...sampleFistAcceleration(new ConductingMotion({ beats: 4, hardness: 1, tempo })).value);
  expect(peak(120)).toBeGreaterThan(peak(60));
});
