import { describe, expect, it } from 'vitest';
import {
  GravityFilter,
  magnitude,
  parseRecording,
  recordingFileName,
  summarize,
  summarizeRecording,
  type SensorSample,
} from '../src/sensor/recording';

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

describe('記録の読み込み・要約', () => {
  const rec = {
    version: 1 as const,
    createdAt: '2026-12-22T01:23:45.678Z',
    userAgent: 'test',
    intervalMs: 16,
    samples: [sample(0, [0, 0, 0]), sample(0.5, [3, 4, 0]), sample(1, [0, 1, 0])],
  };

  it('書き出した JSON をそのまま読み込める', () => {
    expect(parseRecording(JSON.stringify(rec))).toEqual(rec);
  });

  it('形が違う JSON は理由つきで断る', () => {
    expect(() => parseRecording('{')).toThrow('JSON');
    expect(() => parseRecording(JSON.stringify({ ...rec, version: 2 }))).toThrow('版');
    expect(() => parseRecording(JSON.stringify({ ...rec, samples: [] }))).toThrow('センサー');
    const broken = { ...rec, samples: [rec.samples[0], { ...rec.samples[1], acc: [1, 2] }] };
    expect(() => parseRecording(JSON.stringify(broken))).toThrow('2 番目');
    const unordered = { ...rec, samples: [rec.samples[1], rec.samples[0]] };
    expect(() => parseRecording(JSON.stringify(unordered))).toThrow('順');
  });

  it('要約には長さ・点数・最大加速度が入る', () => {
    const s = summarizeRecording(rec);
    expect(s).toMatchObject({ createdAt: rec.createdAt, duration: 1, sampleCount: 3, maxAccel: 5 });
    expect(s.rateHz).toBeCloseTo(2);
  });

  it('ファイル名に「:」「.」を含めない', () => {
    expect(recordingFileName(rec)).toBe('conductor-2026-12-22T01-23-45-678Z.json');
  });
});
