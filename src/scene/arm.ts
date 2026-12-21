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
  /** 指揮棒の向きを決める基準点。ここから指揮棒の先へ向かう向きに棒を構える */
  batonPivot: new THREE.Vector3(0.48, 1.06, 0.1),
  /** 肘が張り出す向き（右・やや下） */
  elbowPole: new THREE.Vector3(1, -0.6, 0.2).normalize(),
};

/** 頭は「指揮者目線」カメラでは隠すため別レイヤーに置く */
export const HEAD_LAYER = 1;

export interface ArmPose {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  tip: THREE.Vector3;
}

/** 指揮棒の先の位置から、手首と肘の位置を求める（2関節 IK） */
export function solveArm(tipPos: Vec3): ArmPose {
  const tip = new THREE.Vector3(...tipPos);
  const shoulder = BODY.rightShoulder.clone();
  const batonDir = tip.clone().sub(BODY.batonPivot).normalize();
  const wrist = tip.clone().addScaledVector(batonDir, -BODY.baton);

  const toWrist = wrist.clone().sub(shoulder);
  const { upperArm: l1, forearm: l2 } = BODY;
  const d = THREE.MathUtils.clamp(toWrist.length(), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const u = toWrist.normalize();
  // 届かない場合は腕を伸ばしきった位置に手首を置く
  const reachedWrist = shoulder.clone().addScaledVector(u, d);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  const pole = BODY.elbowPole.clone().addScaledVector(u, -BODY.elbowPole.dot(u)).normalize();
  const elbow = shoulder.clone().addScaledVector(u, a).addScaledVector(pole, h);

  return { shoulder, elbow, wrist: reachedWrist, tip: reachedWrist.clone().addScaledVector(batonDir, BODY.baton) };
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
    this.wristJoint = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), skin);
    this.group.add(this.upperArm, this.forearm, this.baton, this.elbowJoint, this.wristJoint);

    // 頭以外は全カメラに映す
    this.group.traverse((o) => {
      if (o !== head && o !== nose) o.layers.enable(HEAD_LAYER);
    });
  }

  setPose(pose: ArmPose) {
    placeLimb(this.upperArm, pose.shoulder, pose.elbow);
    placeLimb(this.forearm, pose.elbow, pose.wrist);
    placeLimb(this.baton, pose.wrist, pose.tip);
    this.elbowJoint.position.copy(pose.elbow);
    this.wristJoint.position.copy(pose.wrist);
  }
}
