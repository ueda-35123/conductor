/**
 * 簡易的な指揮者モデル（胴体・頭・両腕・指揮棒）と、右腕の IK。
 * 座標系は model/trajectory.ts と同じ（Y が上、指揮者は -Z 方向を向く）。
 */
import * as THREE from 'three';
import type { Vec3 } from '../model/trajectory';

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

/** 頭は「指揮者目線」カメラでは隠すため別レイヤーに置く */
export const HEAD_LAYER = 1;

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

const UP = new THREE.Vector3(0, 1, 0);

/** 2点を結ぶ円柱（長さ1・Y軸向き）を配置する */
function placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  const dir = to.clone().sub(from);
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.scale.set(1, dir.length(), 1);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
}

export class ConductorFigure {
  readonly group = new THREE.Group();
  private readonly upperArm: THREE.Mesh;
  private readonly forearm: THREE.Mesh;
  private readonly baton: THREE.Mesh;
  private readonly elbowJoint: THREE.Mesh;
  private readonly wristJoint: THREE.Mesh;
  private readonly fist: THREE.Mesh;
  private readonly hand: THREE.Mesh;

  constructor() {
    const skin = new THREE.MeshStandardMaterial({ color: 0xd9b99b, roughness: 0.8 });
    const suit = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.9 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x3a4152, roughness: 0.85 });
    const batonMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.4 });

    // 胴体：肩（1.36m）から腰（約0.85m）まで
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.5, 24), suit);
    torso.scale.set(1.1, 1, 0.65);
    torso.position.set(0, 1.1, 0);
    this.group.add(torso);

    const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.32, 8, 16), suit);
    shoulders.rotation.z = Math.PI / 2;
    shoulders.position.set(0, 1.33, 0);
    this.group.add(shoulders);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16), skin);
    head.scale.set(0.9, 1.1, 1);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 16), skin);
    neck.position.set(0, 1.42, 0);
    this.group.add(neck);

    // 頭：目の高さが約1.58m、頭頂が約1.69m
    head.position.set(0, 1.58, 0);
    head.layers.set(HEAD_LAYER);
    this.group.add(head);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.04, 12), skin);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 1.57, -0.105);
    nose.layers.set(HEAD_LAYER);
    this.group.add(nose);

    // 左腕は下ろしたまま
    const leftElbow = BODY.leftShoulder.clone().add(new THREE.Vector3(-0.04, -0.28, 0.02));
    const leftHand = leftElbow.clone().add(new THREE.Vector3(0.02, -0.25, -0.04));
    const limbGeo = (r: number) => new THREE.CylinderGeometry(r, r * 0.9, 1, 16);
    const leftUpper = new THREE.Mesh(limbGeo(0.045), sleeve);
    placeLimb(leftUpper, BODY.leftShoulder, leftElbow);
    const leftFore = new THREE.Mesh(limbGeo(0.038), sleeve);
    placeLimb(leftFore, leftElbow, leftHand);
    this.group.add(leftUpper, leftFore);

    this.upperArm = new THREE.Mesh(limbGeo(0.045), sleeve);
    this.forearm = new THREE.Mesh(limbGeo(0.038), sleeve);
    this.baton = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.007, 1, 8), batonMat);
    this.elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.043, 16, 12), sleeve);
    this.wristJoint = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), skin);
    // こぶし（握り）
    this.fist = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), skin);
    this.hand = new THREE.Mesh(limbGeo(0.032), skin);
    this.group.add(this.upperArm, this.forearm, this.baton, this.elbowJoint, this.wristJoint, this.fist, this.hand);

    // 頭以外は全カメラに映す
    this.group.traverse((o) => {
      if (o !== head && o !== nose) o.layers.enable(HEAD_LAYER);
    });
  }

  setPose(pose: ArmPose) {
    placeLimb(this.upperArm, pose.shoulder, pose.elbow);
    placeLimb(this.forearm, pose.elbow, pose.wrist);
    // 指揮棒は根元（握りの少し後ろ）から先まで
    const butt = pose.grip.clone().addScaledVector(
      pose.tip.clone().sub(pose.grip).normalize(),
      BODY.batonFromGrip - BODY.baton,
    );
    placeLimb(this.baton, butt, pose.tip);
    this.elbowJoint.position.copy(pose.elbow);
    this.wristJoint.position.copy(pose.wrist);
    this.fist.position.copy(pose.grip);
    placeLimb(this.hand, pose.wrist, pose.grip);
  }
}
