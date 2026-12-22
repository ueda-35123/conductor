/**
 * 右腕の運動学（IK）：身体の寸法と、指揮棒の先の位置から腕の姿勢を求める計算。
 * 描画には依存しない（描画は scene/arm.ts）。
 * 座標系は model/trajectory.ts と同じ（Y が上、指揮者は -Z 方向を向く）。単位はメートル。
 */
import * as THREE from 'three';
import type { Vec3 } from './trajectory';

/**
 * 身体の寸法（メートル）。身長約1.70mの成人を想定（docs/conducting-method.md の8章）。
 * 肩は肩関節の中心で、肩峰（肩先）より少し低い。
 */
export const BODY = {
  rightShoulder: new THREE.Vector3(0.18, 1.32, 0),
  leftShoulder: new THREE.Vector3(-0.18, 1.32, 0),
  upperArm: 0.29,
  forearm: 0.26,
  /** 手首から握り（こぶしの中心）まで */
  hand: 0.08,
  baton: 0.36,
  /** 握りから指揮棒の先まで（握りは棒の根元から約3cm） */
  batonFromGrip: 0.33,
  /**
   * こぶしが動く面の奥行き（z）。原典の「こぶしと身体の前面の距離は常に一定」に従う。
   * 上腕を少し前に出して前腕を水平にした基本位置で、こぶしが来る位置。
   */
  fistDepth: -0.42,
  /**
   * 前腕の向きに対する指揮棒の向きの補正（手首の角度）。小さく一定にする。
   * やや内側（左）・やや上に向け、前腕との角度は約10°。
   */
  wristSet: new THREE.Vector3(-0.15, 0.08, 0),
};


export interface ArmPose {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  /** こぶし（握り）の中心 */
  grip: THREE.Vector3;
  tip: THREE.Vector3;
}

const DOWN = new THREE.Vector3(0, -1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const BACK = new THREE.Vector3(0, 0, 1);

/**
 * 肘が張り出す向き。基本は「下・やや外・やや後ろ」で、こぶしが高く右へ行くほど外へ開く。
 * 人が手を動かすときの肘の傾向（docs/conducting-method.md の8章）に合わせた近似。
 */
function elbowPole(grip: THREE.Vector3): THREE.Vector3 {
  const s = BODY.rightShoulder;
  // 基本位置（前腕が水平）のこぶしの高さからの上がり具合と、肩からの右への出具合
  const rise = grip.y - (s.y - BODY.upperArm);
  const right = grip.x - s.x;
  const out = THREE.MathUtils.clamp(0.3 + 0.5 * Math.max(rise, 0) + 0.4 * right, 0.15, 0.6);
  return DOWN.clone().addScaledVector(RIGHT, out).addScaledVector(BACK, 0.25).normalize();
}

/** こぶしの位置から、肘・手首・指揮棒の先を求める（肩〜肘〜こぶしの2関節 IK） */
export function poseFromGrip(gripPos: THREE.Vector3): ArmPose {
  const shoulder = BODY.rightShoulder.clone();
  const l1 = BODY.upperArm;
  const l2 = BODY.forearm + BODY.hand; // 手首は曲げず、前腕と手を一直線とみなす
  const toGrip = gripPos.clone().sub(shoulder);
  const d = THREE.MathUtils.clamp(toGrip.length(), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const u = toGrip.normalize();
  // 届かない場合は腕を伸ばしきった位置にこぶしを置く
  const grip = shoulder.clone().addScaledVector(u, d);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  const pole = elbowPole(grip);
  pole.addScaledVector(u, -pole.dot(u)).normalize();
  const elbow = shoulder.clone().addScaledVector(u, a).addScaledVector(pole, h);

  const forearmDir = grip.clone().sub(elbow).normalize();
  const wrist = elbow.clone().addScaledVector(forearmDir, BODY.forearm);
  // 指揮棒は前腕の延長に、小さく一定の手首の角度を加えた向き
  const batonDir = forearmDir.clone().add(BODY.wristSet).normalize();
  const tip = grip.clone().addScaledVector(batonDir, BODY.batonFromGrip);
  return { shoulder, elbow, wrist, grip, tip };
}

/**
 * 正面から見た指揮棒の先の位置（x, y）から、腕の姿勢を求める。
 * こぶしは奥行き一定の面（BODY.fistDepth）の上を動き、棒の先の奥行きは腕の姿勢で決まる。
 * こぶしの位置はニュートン法で逆算する（棒の先の x, y が目標と一致するまで）。
 */
export function solveArm(tipPos: Vec3): ArmPose {
  const [tx, ty] = tipPos;
  const z = BODY.fistDepth;
  // 初めの見当：基本位置では棒の先はこぶしの少し左・少し上
  let gx = tx + 0.08;
  let gy = ty - 0.05;
  const eps = 1e-4;
  let pose = poseFromGrip(new THREE.Vector3(gx, gy, z));
  for (let k = 0; k < 12; k++) {
    const fx = pose.tip.x - tx;
    const fy = pose.tip.y - ty;
    if (Math.abs(fx) < 1e-6 && Math.abs(fy) < 1e-6) break;
    const px = poseFromGrip(new THREE.Vector3(gx + eps, gy, z)).tip;
    const py = poseFromGrip(new THREE.Vector3(gx, gy + eps, z)).tip;
    const j11 = (px.x - pose.tip.x) / eps;
    const j21 = (px.y - pose.tip.y) / eps;
    const j12 = (py.x - pose.tip.x) / eps;
    const j22 = (py.y - pose.tip.y) / eps;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-9) break;
    gx -= (j22 * fx - j12 * fy) / det;
    gy -= (-j21 * fx + j11 * fy) / det;
    pose = poseFromGrip(new THREE.Vector3(gx, gy, z));
  }
  return pose;
}
