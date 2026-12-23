import { describe, expect, it } from 'vitest';
import {
  beatSharpness,
  DEVICE_ANCHORS,
  deviceCalibration,
  demoBeatTemplate,
  overlayOnBeats,
  hardnessFromSharpness,
  judgeBeats,
  modelSharpnessCurve,
} from '../src/analysis/classify';
import { sampleFistAcceleration } from '../src/model/fistMotion';
import { ConductingMotion } from '../src/model/trajectory';

const RATE = 100;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** お手本の運動の、こぶしの加速度（3小節分）と、真ん中の小節の打点の時刻 */
function modelBeats(hardness: number, tempo: number) {
  const m = new ConductingMotion({ beats: 4, hardness, tempo });
  const a = sampleFistAcceleration(m, RATE).value;
  const accel = Float64Array.from({ length: a.length * 3 }, (_, k) => a[k % a.length]);
  const ictus = [0, 1, 2, 3].map((k) => a.length / RATE + k * m.beatDuration);
  return { accel, ictus, period: m.beatDuration };
}

describe('打点の山の鋭さ', () => {
  it('振り幅（加速度の大きさ）によらない', () => {
    const { accel, ictus, period } = modelBeats(1, 72);
    const big = accel.map((v) => v * 3);
    const a = beatSharpness(accel, RATE, ictus, period);
    const b = beatSharpness(big, RATE, ictus, period);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6));
  });

  it('お手本のモデルでは、硬いほど大きい（硬いしゃくい以上）', () => {
    const c = modelSharpnessCurve();
    const from = c.hardness.findIndex((h) => h >= 1 / 3);
    for (let i = from + 1; i < c.sharpness.length; i++) expect(c.sharpness[i]).toBeGreaterThan(c.sharpness[i - 1]);
  });
});

describe('硬さの推定', () => {
  it('お手本のモデルの硬さが戻る（しゃくい〜叩き）', () => {
    for (const h of [0.5, 2 / 3, 5 / 6, 1]) {
      const { accel, ictus, period } = modelBeats(h, 90);
      const s = median(beatSharpness(accel, RATE, ictus, period));
      expect(Math.abs(hardnessFromSharpness(s, 90, 'model') - h)).toBeLessThan(0.1);
    }
  });

  it('実機の記録の値（とそのテンポ）で、平均運動は 0、叩きは 1 になる', () => {
    const { heikin, tataki } = DEVICE_ANCHORS;
    expect(hardnessFromSharpness(heikin.sharpness, heikin.tempo)).toBe(0);
    expect(hardnessFromSharpness(tataki.sharpness, tataki.tempo)).toBeCloseTo(1, 6);
    expect(hardnessFromSharpness(1)).toBe(0);
    expect(hardnessFromSharpness(10)).toBe(1);
  });

  it('実機の値に直す一次式は、鋭いほど大きい（向きが逆にならない）', () => {
    expect(deviceCalibration().a).toBeGreaterThan(0);
  });

  it('鋭いほど硬い（値が増えると硬さは減らない）', () => {
    let prev = -1;
    for (let v = 1; v <= 6; v += 0.05) {
      const h = hardnessFromSharpness(v);
      expect(h).toBeGreaterThanOrEqual(prev);
      prev = h;
    }
  });

  it('拍ごとに硬さと最も近い運動を返す', () => {
    const { accel, ictus, period } = modelBeats(1, 72);
    const judged = judgeBeats(accel, RATE, ictus, period);
    expect(judged).toHaveLength(4);
    judged.forEach((j, i) => {
      expect(j.time).toBe(ictus[i]);
      expect(j.hardness).toBeGreaterThanOrEqual(0);
      expect(j.hardness).toBeLessThanOrEqual(1);
    });
    // 拍の山の鋭さの中央値は、モデルの対応で叩きの硬さになる。
    // 拍ごとには、②③が少し鈍いので硬さが少し下がる
    expect(hardnessFromSharpness(median(judged.map((j) => j.sharpness)), 72, 'model')).toBeGreaterThan(0.95);
  });
});

describe('お手本の波形を打点に合わせて重ねる', () => {
  it('叩きの平均的な1拍は、打点で最も大きい', () => {
    const t = demoBeatTemplate(1, 72);
    let mi = 0;
    for (let i = 0; i < t.length; i++) if (t[i] > t[mi]) mi = i;
    expect(Math.min(mi, t.length - mi)).toBeLessThanOrEqual(3);
  });

  it('打点の間隔が変わっても、お手本の打点は見つけた打点に重なる', () => {
    const template = demoBeatTemplate(1, 72);
    const ictus = [1, 1.8, 2.7, 3.5, 4.4];
    const { time, value } = overlayOnBeats(template, ictus, 0.85, 100);
    expect(time[0]).toBeCloseTo(1 - 0.425, 6);
    expect(time[time.length - 1]).toBeCloseTo(4.4 + 0.425, 1);
    for (const t of ictus) {
      // 打点の前後 0.1 秒の中で最も大きい所は、打点から 30 ミリ秒以内
      let best = -1;
      for (let i = 0; i < time.length; i++) {
        if (Math.abs(time[i] - t) > 0.1) continue;
        if (best < 0 || value[i] > value[best]) best = i;
      }
      expect(Math.abs(time[best] - t)).toBeLessThan(0.03);
    }
  });

  it('打点がなければ何も重ねない', () => {
    expect(overlayOnBeats(demoBeatTemplate(0.5, 60), [], 1, 100).time.length).toBe(0);
  });
});
