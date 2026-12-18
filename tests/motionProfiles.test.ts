import { describe, expect, it } from 'vitest';
import { progress, type MotionType } from '../src/model/motionProfiles';
import { ConductingMotion, type MotionSamples } from '../src/model/trajectory';
import type { TimeSignature } from '../src/model/beatPatterns';

const ALL_BEATS: TimeSignature[] = [2, 3, 4];
const ALL_MOTIONS: MotionType[] = ['tataki', 'heikin', 'shakui'];

/** 加速度が最大になる時刻の、拍の中での位置（0〜1） */
function phaseOfMaxAccel(motion: ConductingMotion, s: MotionSamples): number {
  let best = 0;
  for (let i = 1; i < s.accel.length; i++) if (s.accel[i] > s.accel[best]) best = i;
  return motion.beatAt(s.time[best]).phase;
}

/** 位置 phase が打点（0 または 1）からどれだけ離れているか */
const distanceFromIctus = (phase: number) => Math.min(phase, 1 - phase);

describe('progress（1拍の中の進み方）', () => {
  it.each(ALL_MOTIONS)('%s は 0 から 1 まで単調に増える', (type) => {
    expect(progress(type, 0)).toBeCloseTo(0, 6);
    expect(progress(type, 1)).toBeCloseTo(1, 6);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const s = progress(type, i / 100);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
});

describe.each(ALL_BEATS)('%i拍子', (beats) => {
  const make = (motion: MotionType) => new ConductingMotion({ beats, motion, tempo: 72 });

  it.each(ALL_MOTIONS)('%s の軌跡は拍の境目で途切れない', (type) => {
    const m = make(type);
    for (let b = 1; b <= beats; b++) {
      const t = b * m.beatDuration;
      const before = m.positionAt(t - 1e-6);
      const after = m.positionAt(t + 1e-6);
      expect(Math.hypot(before[0] - after[0], before[1] - after[1], before[2] - after[2])).toBeLessThan(1e-3);
    }
  });

  it('叩き: 加速度は打点の瞬間に最大になる', () => {
    const m = make('tataki');
    expect(distanceFromIctus(phaseOfMaxAccel(m, m.sample()))).toBeLessThan(0.05);
  });

  it('しゃくい: 加速度は打点の直後に最大になる（打点そのものではない）', () => {
    const m = make('shakui');
    const phase = phaseOfMaxAccel(m, m.sample());
    expect(phase).toBeGreaterThan(0.02);
    expect(phase).toBeLessThan(0.3);
  });

  it('平均運動: 拍の中では速さがほぼ一定で、加速度は叩きより十分小さい', () => {
    const m = make('heikin');
    const heikin = m.sample();
    const tataki = make('tataki').sample();
    // 拍ごとに軌跡の長さが違うので、拍の境目（打点の前後 5%）を除いて拍ごとに見る
    for (let b = 0; b < beats; b++) {
      const speeds: number[] = [];
      heikin.time.forEach((t, i) => {
        const { beat, phase } = m.beatAt(t);
        if (beat === b && phase > 0.05 && phase < 0.95) speeds.push(heikin.speed[i]);
      });
      const mean = speeds.reduce((a, v) => a + v, 0) / speeds.length;
      const sd = Math.sqrt(speeds.reduce((a, v) => a + (v - mean) ** 2, 0) / speeds.length);
      expect(sd / mean).toBeLessThan(0.05);
    }
    expect(Math.max(...heikin.accel)).toBeLessThan(Math.max(...tataki.accel) / 2.5);
  });
});
