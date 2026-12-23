import { describe, expect, it } from 'vitest';
import { demoBeatTemplate, overlayOnBeats } from '../src/analysis/demoOverlay';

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
