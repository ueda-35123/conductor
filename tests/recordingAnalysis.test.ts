import { describe, expect, it } from 'vitest';
import type { BeatJudgement } from '../src/analysis/classify';
import { analyzeRecording, judgementAt, judgementSummary } from '../src/analysis/recordingAnalysis';
import type { Recording } from '../src/sensor/recording';

const beat = (time: number, motion: BeatJudgement['motion'], hardness = 0.5): BeatJudgement => ({
  time,
  sharpness: 3,
  hardness,
  motion,
});

describe('記録の解析', () => {
  it('止まったままの記録では打点がなく、そう伝える', () => {
    const samples = Array.from({ length: 300 }, (_, i) => ({
      t: i / 60,
      acc: [0, 0, 0] as [number, number, number],
      accG: [0, 0, 9.81] as [number, number, number],
      rot: [0, 0, 0] as [number, number, number],
      ori: null,
    }));
    const rec: Recording = { version: 1, createdAt: '2026-12-23T00:00:00Z', userAgent: 'test', intervalMs: 16, samples };
    const a = analyzeRecording(rec);
    expect(a.track.time.length).toBe(samples.length);
    expect(a.beats.length).toBeLessThan(2);
    expect(judgementSummary(a)).toContain('打点を見つけられませんでした');
  });

  it('まとめには、推定テンポと、運動ごとの拍数を硬さの順に書く', () => {
    const beats = [beat(1, 'tataki'), beat(2, 'hardShakui'), beat(3, 'tataki')];
    expect(judgementSummary({ period: 0.9, beats })).toBe('推定テンポ ♩=67、3拍。判定：硬いしゃくい 1拍、叩き 2拍。');
  });

  it('時刻を含む拍（打点の前後半拍ずつ）の判定を返す', () => {
    const beats = [beat(1, 'heikin'), beat(2, 'tataki')];
    expect(judgementAt(beats, 1, 0.4)).toBeNull();
    expect(judgementAt(beats, 1, 0.5)?.time).toBe(1);
    expect(judgementAt(beats, 1, 1.49)?.time).toBe(1);
    expect(judgementAt(beats, 1, 1.5)?.time).toBe(2);
    expect(judgementAt(beats, 1, 2.5)?.time).toBe(2);
    expect(judgementAt(beats, 1, 2.51)).toBeNull();
    expect(judgementAt([], 1, 1)).toBeNull();
  });
});
