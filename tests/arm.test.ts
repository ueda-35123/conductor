import { describe, expect, it } from 'vitest';
import type { TimeSignature } from '../src/model/beatPatterns';
import { ConductingMotion } from '../src/model/trajectory';
import { BODY, solveArm, type ArmPose } from '../src/model/arm';

const CASES: { beats: TimeSignature; hardness: number; vertical2?: boolean }[] = [];
for (const beats of [2, 3, 4] as TimeSignature[]) {
  for (const hardness of [0, 1 / 3, 2 / 3, 1]) CASES.push({ beats, hardness });
}
CASES.push({ beats: 2, hardness: 1, vertical2: true });

/** 1小節を細かく区切った時刻ごとの、図形上の目標と腕の姿勢 */
function poses(c: (typeof CASES)[number]) {
  const m = new ConductingMotion({ ...c, tempo: 72 });
  const out: { target: [number, number, number]; pose: ArmPose }[] = [];
  for (let t = 0; t < m.measureDuration; t += 0.005) {
    const target = m.positionAt(t);
    out.push({ target, pose: solveArm(target) });
  }
  return { m, out };
}

const deg = (rad: number) => (rad * 180) / Math.PI;

describe.each(CASES)('$beats拍子・硬さ $hardness・上下 $vertical2', (c) => {
  const { out } = poses(c);

  it('正面から見た棒の先は、図形と一致する', () => {
    for (const { target, pose } of out) {
      expect(Math.hypot(pose.tip.x - target[0], pose.tip.y - target[1])).toBeLessThan(1e-3);
    }
  });

  it('こぶしと身体の距離（奥行き）は一定', () => {
    for (const { pose } of out) expect(pose.grip.z).toBeCloseTo(BODY.fistDepth, 6);
  });

  it('腕の長さは保たれる', () => {
    for (const { pose } of out) {
      expect(pose.elbow.distanceTo(pose.shoulder)).toBeCloseTo(BODY.upperArm, 6);
      expect(pose.grip.distanceTo(pose.elbow)).toBeCloseTo(BODY.forearm + BODY.hand, 6);
      expect(pose.tip.distanceTo(pose.grip)).toBeCloseTo(BODY.batonFromGrip, 6);
    }
  });

  it('指揮棒は前腕の延長（手首の曲がりは20°以内）で、先は前を向く', () => {
    for (const { pose } of out) {
      const forearm = pose.grip.clone().sub(pose.elbow).normalize();
      const baton = pose.tip.clone().sub(pose.grip).normalize();
      expect(deg(forearm.angleTo(baton))).toBeLessThan(20);
      expect(baton.z).toBeLessThan(0);
    }
  });

  it('肘は手首より（ほぼ）高くならず、肩より低い', () => {
    for (const { pose } of out) {
      expect(pose.elbow.y - pose.wrist.y).toBeLessThan(0.04);
      expect(pose.elbow.y).toBeLessThan(pose.shoulder.y);
    }
  });

  it('肘は横に張り出しすぎず、身体の後ろにも回らない', () => {
    for (const { pose } of out) {
      // 肩から外へ 20cm 以内
      expect(pose.elbow.x - pose.shoulder.x).toBeLessThan(0.2);
      // 肩の前後の位置より後ろに行かない
      expect(pose.elbow.z).toBeLessThan(pose.shoulder.z + 0.01);
    }
  });

  it('姿勢は途切れずに変わる', () => {
    for (let i = 1; i < out.length; i++) {
      // 5ms で 5cm を超えて肘やこぶしが跳ばない
      expect(out[i].pose.elbow.distanceTo(out[i - 1].pose.elbow)).toBeLessThan(0.05);
      expect(out[i].pose.grip.distanceTo(out[i - 1].pose.grip)).toBeLessThan(0.05);
    }
  });
});

describe('基本位置', () => {
  it('打点では前腕がほぼ水平で、肘は体側から少し離れる', () => {
    const m = new ConductingMotion({ beats: 4, hardness: 1, tempo: 72 });
    const pose = solveArm(m.positionAt(0));
    const forearm = pose.grip.clone().sub(pose.elbow).normalize();
    // 水平から ±15° 以内
    expect(Math.abs(deg(Math.asin(forearm.y)))).toBeLessThan(15);
    // 肘は肩から外へ 3〜15cm（体側から握りこぶし1つ分ほど）
    expect(pose.elbow.x - pose.shoulder.x).toBeGreaterThan(0.03);
    expect(pose.elbow.x - pose.shoulder.x).toBeLessThan(0.15);
  });
});
