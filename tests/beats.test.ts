import { describe, expect, it } from 'vitest';
import { analyzeBeats, type MotionSignals } from '../src/analysis/beats';
import { solveArm } from '../src/model/arm';
import type { TimeSignature } from '../src/model/beatPatterns';
import { sampleFistAcceleration } from '../src/model/fistMotion';
import { ConductingMotion } from '../src/model/trajectory';

const RATE = 100;
/** 記録の始めの、構えて止まっている時間（秒） */
const STILL = 1;

/** 決まった並びの疑似乱数（-1〜1） */
function noise(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return (x / 2147483648) * 2 - 1;
  };
}

/**
 * お手本の運動を measures 小節振ったときの、センサーに似た信号を作る。
 * 始めの STILL 秒は構えて止まっている。打点の正解の時刻も返す
 */
function simulate(beats: TimeSignature, hardness: number, tempo: number, measures: number): { signals: MotionSignals; ictus: number[] } {
  const m = new ConductingMotion({ beats, hardness, tempo });
  const fist = sampleFistAcceleration(m, RATE).value;
  const perMeasure = fist.length;
  const n = Math.round(STILL * RATE) + perMeasure * measures;
  const rnd = noise(beats * 1000 + Math.round(hardness * 100) + tempo);
  const accel = new Float64Array(n);
  const angularSpeed = new Float64Array(n);
  const pitchVelocity = new Float64Array(n);
  let prevDir: [number, number, number] | null = null;
  let prevPitch = 0;
  for (let i = 0; i < n; i++) {
    const moving = i >= STILL * RATE;
    const t = moving ? (i - STILL * RATE) / RATE : 0;
    const pose = solveArm(m.positionAt(t));
    const d = pose.tip.clone().sub(pose.grip).normalize();
    const dir: [number, number, number] = [d.x, d.y, d.z];
    const pitch = Math.asin(d.y);
    if (prevDir) {
      const dot = Math.min(1, dir[0] * prevDir[0] + dir[1] * prevDir[1] + dir[2] * prevDir[2]);
      angularSpeed[i] = (Math.acos(dot) * 180) / Math.PI * RATE + 3 * rnd();
      pitchVelocity[i] = (pitch - prevPitch) * RATE + 0.05 * rnd();
    }
    prevDir = dir;
    prevPitch = pitch;
    accel[i] = Math.abs((moving ? fist[(i - STILL * RATE) % perMeasure] : 0) + 0.3 * rnd());
  }
  // 最後の時刻は、次の小節の①の打点にあたる
  const ictus: number[] = [];
  for (let k = 0; k <= beats * measures; k++) ictus.push(STILL + k * m.beatDuration);
  return { signals: { rate: RATE, accel, angularSpeed, pitchVelocity }, ictus };
}

const CASES: { beats: TimeSignature; tempo: number }[] = [
  { beats: 4, tempo: 60 },
  { beats: 3, tempo: 90 },
  { beats: 2, tempo: 132 },
];

describe.each(CASES)('$beats拍子・♩=$tempo', ({ beats, tempo }) => {
  const measures = Math.ceil((12 * tempo) / 60 / beats);

  // 平均運動は速さがほぼ一定で、拍ごとの繰り返しが信号に表れない（図形の形は1小節ごとにしか繰り返さない）ので除く
  it.each([1 / 3, 2 / 3, 1])('硬さ %f：1拍の長さを 3% 以内で求める', (hardness) => {
    const { signals } = simulate(beats, hardness, tempo, measures);
    const { period } = analyzeBeats(signals);
    expect(Math.abs(period / (60 / tempo) - 1)).toBeLessThan(0.03);
  });

  it.each([2 / 3, 1])('硬さ %f：打点を 30 ミリ秒以内で、過不足なく見つける', (hardness) => {
    const { signals, ictus } = simulate(beats, hardness, tempo, measures);
    const found = analyzeBeats(signals).ictusTimes;
    const near = (t: number, list: number[]) => Math.min(...list.map((f) => Math.abs(f - t)));
    // 振り始めと振り終わりの打点は、取りこぼしてもよい
    for (const t of ictus.slice(1, -1)) expect(near(t, found)).toBeLessThan(0.03);
    // 見つけた打点は、どれも本当の打点の近く
    for (const f of found) expect(near(f, ictus)).toBeLessThan(0.03);
  });

  it('構えて止まっている間には打点を置かない', () => {
    const { signals } = simulate(beats, 1, tempo, measures);
    const found = analyzeBeats(signals).ictusTimes;
    expect(Math.min(...found)).toBeGreaterThan(STILL - 0.03);
  });
});
