import { describe, expect, it } from 'vitest';
import { solveArm } from '../src/model/arm';
import { basicPose, directionAngles, gripForBatonAngles, RecordedMotion } from '../src/model/recordedMotion';
import { ConductingMotion, type Vec3 } from '../src/model/trajectory';
import type { SensorSample } from '../src/sensor/recording';

const batonDir = (p: { tip: { x: number; y: number; z: number }; grip: { x: number; y: number; z: number } }): Vec3 => {
  const d: Vec3 = [p.tip.x - p.grip.x, p.tip.y - p.grip.y, p.tip.z - p.grip.z];
  const n = Math.hypot(...d);
  return [d[0] / n, d[1] / n, d[2] / n];
};

/** 向きを、上下に angle（ラジアン）だけ傾ける */
const tiltUp = (d: Vec3, angle: number): Vec3 => {
  const { yaw, pitch } = directionAngles(d);
  const p = pitch + angle;
  return [Math.sin(yaw) * Math.cos(p), Math.sin(p), -Math.cos(yaw) * Math.cos(p)];
};

describe('指揮棒の向きからこぶしの位置を逆算する', () => {
  it('お手本の姿勢の指揮棒の向きから、同じこぶしの位置に戻る', () => {
    const m = new ConductingMotion({ beats: 4, hardness: 1, tempo: 60 });
    for (let t = 0; t < m.measureDuration; t += 0.1) {
      const pose = solveArm(m.positionAt(t));
      const { grip, errorDeg } = gripForBatonAngles(directionAngles(batonDir(pose)));
      expect(errorDeg).toBeLessThan(0.01);
      expect(Math.hypot(grip[0] - pose.grip.x, grip[1] - pose.grip.y)).toBeLessThan(0.001);
    }
  });

  it('届かない向き（真上）でも、範囲の中の位置を返す', () => {
    const { grip, errorDeg } = gripForBatonAngles({ yaw: 0, pitch: Math.PI / 2 - 0.01 });
    expect(grip.every(Number.isFinite)).toBe(true);
    expect(grip[1]).toBeLessThanOrEqual(1.75);
    expect(errorDeg).toBeGreaterThan(1);
  });
});

describe('記録の向きから腕の動きを作る', () => {
  // 0.5秒構えてから、お手本の叩き（4拍子）の通りに2小節振った向きを、60Hz で記録したとする。
  // スマホの持ち方の違いとして、すべての向きを 20° 上に傾けておく
  const m = new ConductingMotion({ beats: 4, hardness: 1, tempo: 72 });
  const still = 0.5;
  const time: number[] = [];
  const dirs: Vec3[] = [];
  const truthAt = (t: number) => (t < still ? basicPose() : solveArm(m.positionAt(t - still)));
  for (let i = 0; i <= Math.round((still + 2 * m.measureDuration) * 60); i++) {
    // 記録の間隔は一定でない
    const t = i / 60 + (i % 3 === 1 ? 0.004 : 0);
    time.push(t);
    dirs.push(tiltUp(batonDir(truthAt(t)), (20 * Math.PI) / 180));
  }
  // 構えた向きを基本位置とし、向きの変化をそのまま移す設定で、逆算の正しさを確かめる
  const rec = new RecordedMotion(time, dirs, { gain: 1, centeringSec: 0 });

  it('持ち方の違い（20°）を消して、お手本と同じこぶしの位置になる', () => {
    let worst = 0;
    for (let t = 0; t < rec.duration; t += 0.01) {
      const g = rec.gripAt(t);
      const truth = truthAt(t).grip;
      worst = Math.max(worst, Math.hypot(g.x - truth.x, g.y - truth.y));
    }
    // 記録の間隔（約17ms）の間を線形に補間する分だけずれる。打点の折り返しで最も大きい
    expect(worst).toBeLessThan(0.02);
    expect(rec.unreachableRatio).toBe(0);
  });

  it('始めは基本位置の姿勢', () => {
    const g = rec.gripAt(0);
    expect(g.distanceTo(basicPose().grip)).toBeLessThan(0.001);
  });

  it('棒の先の表は等間隔で、速さは有限', () => {
    const table = rec.tipTable();
    expect(table.step).toBeCloseTo(0.01);
    expect(table.speeds.length).toBe(Math.round(rec.duration * 100) + 1);
    for (const v of table.speeds) expect(Number.isFinite(v)).toBe(true);
    // 叩きを振っているので、構えている間より速い
    expect(Math.max(...table.speeds)).toBeGreaterThan(1);
    expect(table.speeds[10]).toBeLessThan(0.01);
  });
});

it('センサーの値から作れる（止まっていれば基本位置のまま）', () => {
  // 画面を上に向け、先を少し上げて構えたまま 1 秒
  const samples: SensorSample[] = [];
  for (let i = 0; i <= 60; i++) {
    samples.push({ t: i / 60, acc: [0, 0, 0], accG: [0, 2, 9.6], rot: [0, 0, 0], ori: null });
  }
  const rec = RecordedMotion.fromRecording(
    { version: 1, createdAt: '', userAgent: '', intervalMs: 16, samples },
    { gain: 1, centeringSec: 0 },
  );
  expect(rec.duration).toBeCloseTo(1);
  expect(rec.gripAt(0.9).distanceTo(basicPose().grip)).toBeLessThan(0.001);
});

describe('動きの中心を、お手本の図形の中心に合わせる', () => {
  // お手本の叩き（4拍子）を9小節（30秒）振った向き（100Hz）
  const m = new ConductingMotion({ beats: 4, hardness: 1, tempo: 72 });
  const time: number[] = [];
  const base: Vec3[] = [];
  for (let i = 0; i <= Math.round(9 * m.measureDuration * 100); i++) {
    time.push(i / 100);
    base.push(batonDir(solveArm(m.positionAt(i / 100))));
  }
  const yawed = (d: Vec3, angle: number): Vec3 => {
    const { yaw, pitch } = directionAngles(d);
    const y = yaw + angle;
    return [Math.sin(y) * Math.cos(pitch), Math.sin(pitch), -Math.cos(y) * Math.cos(pitch)];
  };
  const reference = new RecordedMotion(time, base);
  const maxDiff = (other: RecordedMotion) => {
    let worst = 0;
    // 平均を取る範囲（前後 7.5 秒）が記録の端にかからない所で比べる
    for (let t = 7.5; t < other.duration - 7.5; t += 0.05) worst = Math.max(worst, other.gripAt(t).distanceTo(reference.gripAt(t)));
    return worst;
  };

  it('スマホを持つ角度の違い（上に 20°）は消える', () => {
    const rec = new RecordedMotion(time, base.map((d) => tiltUp(d, (20 * Math.PI) / 180)));
    expect(maxDiff(rec)).toBeLessThan(0.002);
  });

  it('左右の向きがゆっくりずれても（3°/秒）消える', () => {
    const rec = new RecordedMotion(time, base.map((d, i) => yawed(d, (-3 * Math.PI) / 180 * time[i])));
    expect(maxDiff(rec)).toBeLessThan(0.002);
  });

  it('中心にしたお手本の図形（4拍子・硬さ中ほど）の向きをそのまま入れると、同じ高さを動く（倍率 1 のとき）', () => {
    const mid = new ConductingMotion({ beats: 4, hardness: 0.5, tempo: 60 });
    const t: number[] = [];
    const d: Vec3[] = [];
    for (let i = 0; i <= Math.round(8 * mid.measureDuration * 100); i++) {
      t.push(i / 100);
      d.push(batonDir(solveArm(mid.positionAt(i / 100))));
    }
    const same = new RecordedMotion(t, d, { gain: 1 });
    let worst = 0;
    for (let x = 7.5; x < same.duration - 7.5; x += 0.05) {
      worst = Math.max(worst, same.gripAt(x).distanceTo(solveArm(mid.positionAt(x)).grip));
    }
    // 向きの平均と位置の平均は少し違うので、ぴったりではない
    expect(worst).toBeLessThan(0.02);
  });
});
