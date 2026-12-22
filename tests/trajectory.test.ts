import { describe, expect, it } from 'vitest';
import type { TimeSignature } from '../src/model/beatPatterns';
import { ConductingMotion, PLANE_ORIGIN, type Vec3 } from '../src/model/trajectory';

const ALL_BEATS: TimeSignature[] = [2, 3, 4];
const HARDNESS = [0, 1 / 3, 0.5, 2 / 3, 1];
const TEMPO = 72;

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const velocity = (m: ConductingMotion, t: number, dt = 0.002): Vec3 => {
  const a = m.positionAt(t - dt);
  const b = m.positionAt(t + dt);
  return [(b[0] - a[0]) / (2 * dt), (b[1] - a[1]) / (2 * dt), (b[2] - a[2]) / (2 * dt)];
};
const speedAt = (m: ConductingMotion, t: number) => Math.hypot(...velocity(m, t));
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 1拍の中で速さが最大になる位置（拍の中の割合 0〜1） */
function phaseOfMaxSpeed(m: ConductingMotion, beat: number): number {
  let best = 0;
  let bestV = -1;
  for (let k = 0; k < 400; k++) {
    const phase = k / 400;
    const v = speedAt(m, (beat + phase) * m.beatDuration + 1e-4);
    if (v > bestV) {
      bestV = v;
      best = phase;
    }
  }
  return best;
}
const distanceFromIctus = (phase: number) => Math.min(phase, 1 - phase);

describe.each(ALL_BEATS)('%i拍子', (beats) => {
  describe.each(HARDNESS)('硬さ %f', (hardness) => {
    const m = new ConductingMotion({ beats, hardness, tempo: TEMPO });

    it('拍の時刻は等間隔で、その時刻に点を通る', () => {
      const ictus = m.ictusPositions();
      for (let i = 0; i < beats; i++) {
        expect(dist(m.positionAt(i * m.beatDuration), ictus[i])).toBeLessThan(1e-6);
      }
    });

    it('軌跡は途切れない', () => {
      const dt = 0.0005;
      for (let t = 0; t < m.measureDuration; t += dt) {
        // 最速でも 10 m/s を超える跳びはない
        expect(dist(m.positionAt(t), m.positionAt(t + dt))).toBeLessThan(10 * dt);
      }
    });

    it('折り返し点（頂点）で最も遅くなる', () => {
      const turns = m.turnTimes();
      for (let i = 0; i < beats; i++) {
        const vTurn = speedAt(m, turns[i]);
        const vIctus = Math.max(speedAt(m, i * m.beatDuration - 0.01), speedAt(m, i * m.beatDuration + 0.01));
        expect(vTurn).toBeLessThan(vIctus * 0.5);
      }
    });

    it('身体との距離（奥行き）は一定', () => {
      for (let t = 0; t < m.measureDuration; t += 0.01) expect(m.positionAt(t)[2]).toBeCloseTo(PLANE_ORIGIN[2], 9);
    });
  });

  it('叩き：速さは点で最大', () => {
    const m = new ConductingMotion({ beats, hardness: 1, tempo: TEMPO });
    for (let i = 0; i < beats; i++) expect(distanceFromIctus(phaseOfMaxSpeed(m, i))).toBeLessThan(0.02);
  });

  it('叩き：点は水平線の近くに並ぶ', () => {
    const m = new ConductingMotion({ beats, hardness: 1, tempo: TEMPO });
    for (const p of m.ictusPositions()) expect(Math.abs(p[1] - PLANE_ORIGIN[1])).toBeLessThan(0.04);
  });

  it('叩き：点で鋭く折り返す（点の前後で向きがほぼ逆）', () => {
    const m = new ConductingMotion({ beats, hardness: 1, tempo: TEMPO });
    for (let i = 0; i < beats; i++) {
      const t = i * m.beatDuration;
      expect(dot(unit(velocity(m, t - 0.01)), unit(velocity(m, t + 0.01)))).toBeLessThan(0);
    }
  });

  it('しゃくい：速さは点で最大', () => {
    for (const hardness of [1 / 3, 0.5, 2 / 3]) {
      const m = new ConductingMotion({ beats, hardness, tempo: TEMPO });
      for (let i = 0; i < beats; i++) expect(distanceFromIctus(phaseOfMaxSpeed(m, i))).toBeLessThan(0.05);
    }
  });

  it('平均運動：折り返しの前後を除けば、拍の中の速さはほぼ一定', () => {
    const m = new ConductingMotion({ beats, hardness: 0, tempo: TEMPO });
    const turns = m.turnTimes();
    for (let beat = 0; beat < beats; beat++) {
      const speeds: number[] = [];
      for (let phase = 0.01; phase < 1; phase += 0.01) {
        const t = (beat + phase) * m.beatDuration;
        const nearTurn = turns.some((tt) => Math.abs(tt - t) < 0.1 * m.beatDuration);
        // 4拍子の①は垂直に折り返すので、その前後も除く
        const nearSharpIctus = beats === 4 && (beat === 0 ? phase < 0.1 : beat === 3 && phase > 0.9);
        if (!nearTurn && !nearSharpIctus) speeds.push(speedAt(m, t));
      }
      const mean = speeds.reduce((s, v) => s + v, 0) / speeds.length;
      const sd = Math.sqrt(speeds.reduce((s, v) => s + (v - mean) ** 2, 0) / speeds.length);
      expect(sd / mean).toBeLessThan(0.15);
    }
  });

  it('硬いほど、点の前後の加速度の山が大きい', () => {
    const peakNearIctus = (hardness: number) => {
      const m = new ConductingMotion({ beats, hardness, tempo: TEMPO });
      const s = m.sampleAcceleration();
      let peak = 0;
      s.time.forEach((t, i) => {
        const { beat, phase } = m.beatAt(t);
        if (Math.min(phase, 1 - phase) >= 0.15) return;
        // 4拍子の①は、どの硬さでも垂直に折り返すので比べない
        if (beats === 4 && ((beat === 0 && phase < 0.5) || (beat === 3 && phase > 0.5))) return;
        peak = Math.max(peak, s.value[i]);
      });
      return peak;
    };
    const peaks = HARDNESS.map(peakNearIctus);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeGreaterThan(peaks[i - 1]);
  });
});

describe('原典の個別の指定', () => {
  it('平均運動・柔らかいしゃくいでは、点を曲線のまま通過する（3拍子の②）', () => {
    for (const hardness of [0, 1 / 3]) {
      const m = new ConductingMotion({ beats: 3, hardness, tempo: TEMPO });
      const t = m.beatDuration;
      expect(dot(unit(velocity(m, t - 0.01)), unit(velocity(m, t + 0.01)))).toBeGreaterThan(0.9);
    }
  });

  it('4拍子の①は、どの硬さでも垂直に折り返す', () => {
    for (const hardness of HARDNESS) {
      const m = new ConductingMotion({ beats: 4, hardness, tempo: TEMPO });
      const before = unit(velocity(m, -0.01));
      const after = unit(velocity(m, 0.01));
      expect(before[1]).toBeLessThan(-0.9);
      expect(after[1]).toBeGreaterThan(0.9);
    }
  });

  it('叩きの4拍子：④の点前は他の拍より短い', () => {
    const m = new ConductingMotion({ beats: 4, hardness: 1, tempo: TEMPO });
    const turns = m.turnTimes();
    const ictus = m.ictusPositions();
    const approach = (i: number) => dist(m.positionAt(turns[(i - 1 + 4) % 4]), ictus[i]);
    for (const i of [0, 1, 2]) expect(approach(3)).toBeLessThan(approach(i));
  });

  it('叩きの2拍子・上下の運動は左右に動かない', () => {
    const m = new ConductingMotion({ beats: 2, hardness: 1, tempo: TEMPO, vertical2: true });
    for (let t = 0; t < m.measureDuration; t += 0.01) expect(m.positionAt(t)[0]).toBeCloseTo(PLANE_ORIGIN[0], 6);
  });

  it('点前の距離が長い拍ほど、点での速さが大きい（叩き・上下の2拍子）', () => {
    const m = new ConductingMotion({ beats: 2, hardness: 1, tempo: TEMPO, vertical2: true });
    // ①は頭上から、②は胸から叩く
    const v1 = speedAt(m, m.measureDuration - 0.005);
    const v2 = speedAt(m, m.beatDuration - 0.005);
    expect(v1).toBeGreaterThan(v2);
  });
});
