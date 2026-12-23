/**
 * 記録したセンサーの値から、スマホの向き（姿勢）を推定する。
 *
 * スマホの座標（W3C の仕様）：x は画面の右、y は画面の上（カメラの側）、z は画面から顔に向かう向き。
 * 角速度（度/秒）の alpha・beta・gamma がどの軸まわりかは、ブラウザによって違う。
 * iPhone の Safari では alpha が x、beta が y、gamma が z 軸まわり（実機の記録で確認）。
 * 仕様の説明どおり alpha が z、beta が x、gamma が y 軸まわりのブラウザもありうるので、
 * 記録ごとに重力の向きの変わり方と合う方を選ぶ（detectRotationAxes）。
 * 世界の座標はお手本と同じ：Y が上、指揮者は -Z（前）を向き、X が右。
 *
 * 方法：
 * - 角速度を積分して向きを求め、重力の向きで傾きのずれを少しずつ直す（相補フィルタ）。
 *   重力の向きは「重力込みの加速度 − 重力を除いた加速度」。多くの端末では OS が角速度と組み合わせて
 *   重力を分けているので、振っている間も信頼できる（取れない端末では GravityFilter でなめらかにした重力になる）
 * - 重力では水平方向の回り込み（ヨー）は直せないので、短い記録ならずれが小さいという前提
 * - 記録の始め（構えている間）の重力の向きを「上」、スマホの上端の水平方向を「前」とする
 *
 * 持ち方の前提：画面を上（顔の側）に向け、上端を指揮棒の先の向きにして下半分を握る。
 */
import { STILL_LEAD_SEC, type SensorSample } from './recording';

export type Vec3 = [number, number, number];
/** クォータニオン [w, x, y, z]。スマホの座標から世界の座標への回転 */
export type Quat = [number, number, number, number];

const GRAVITY = 9.81;
const DEG = Math.PI / 180;

/** 角速度の alpha・beta・gamma をどの軸まわりとみなすか */
export type RotationAxes = 'alphaX' | 'alphaZ';

export interface OrientationOptions {
  /** 角速度の軸の割り当て。省略すると記録から選ぶ */
  axes?: RotationAxes;
  /** 構えている時間とみなす、記録の始めの長さ（秒） */
  calibrationSec?: number;
  /** 重力で傾きを直す強さ（1/秒）。大きいほど早く直すが、振りの加速度に引っぱられやすい */
  gravityGain?: number;
}

export interface OrientationTrack {
  time: Float64Array;
  /** 各時刻の向き（4つずつ並べたクォータニオン） */
  quats: Float64Array;
  /** 重力の値の符号が仕様と逆の端末だったか（古い iOS など） */
  gravityFlipped: boolean;
  /** 使った角速度の軸の割り当て */
  axes: RotationAxes;
}

// ---- ベクトルとクォータニオンの小道具 ----
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a: Vec3): Vec3 => {
  const n = norm(a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};

export function quatMultiply(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

const quatNormalize = (q: Quat): Quat => {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
};

/** 回転ベクトル（軸 × 角度、ラジアン）のクォータニオン */
export function quatFromRotationVector(v: Vec3): Quat {
  const angle = norm(v);
  if (angle < 1e-12) return [1, v[0] / 2, v[1] / 2, v[2] / 2];
  const s = Math.sin(angle / 2) / angle;
  return [Math.cos(angle / 2), v[0] * s, v[1] * s, v[2] * s];
}

/** ベクトル v を q で回す */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  const u: Vec3 = [x, y, z];
  const t = cross(u, v).map((c) => 2 * c) as Vec3;
  const ut = cross(u, t);
  return [v[0] + w * t[0] + ut[0], v[1] + w * t[1] + ut[1], v[2] + w * t[2] + ut[2]];
}

const conjugate = (q: Quat): Quat => [q[0], -q[1], -q[2], -q[3]];

/** 直交する3つの軸（行列の行）からクォータニオンを作る */
function quatFromRows(r0: Vec3, r1: Vec3, r2: Vec3): Quat {
  const m = [r0, r1, r2];
  const trace = m[0][0] + m[1][1] + m[2][2];
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [s / 4, (m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s];
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    q = [(m[2][1] - m[1][2]) / s, s / 4, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s];
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    q = [(m[0][2] - m[2][0]) / s, (m[0][1] + m[1][0]) / s, s / 4, (m[1][2] + m[2][1]) / s];
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    q = [(m[1][0] - m[0][1]) / s, (m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, s / 4];
  }
  return quatNormalize(q);
}

/** 角速度（度/秒、alpha・beta・gamma）をスマホの x・y・z 軸まわりの角速度（ラジアン/秒）にする */
const bodyRate = (rot: Vec3, axes: RotationAxes): Vec3 =>
  axes === 'alphaX' ? [rot[0] * DEG, rot[1] * DEG, rot[2] * DEG] : [rot[1] * DEG, rot[2] * DEG, rot[0] * DEG];

/** 重力の向き（重力込みの加速度 − 重力を除いた加速度）を単位ベクトルで。符号は問わない */
const gravityDir = (s: SensorSample): Vec3 =>
  normalize([s.accG[0] - s.acc[0], s.accG[1] - s.acc[1], s.accG[2] - s.acc[2]]);

/**
 * 短い区間ごとに、始めの重力の向きを角速度で回して、区間の終わりに測った重力の向きとのずれ（度）を平均する。
 * 軸の割り当てが正しければ、ずれは小さい
 */
export function rotationConsistency(samples: SensorSample[], axes: RotationAxes, windowSamples = 20): number {
  let sum = 0;
  let count = 0;
  for (let i0 = 0; i0 + windowSamples < samples.length; i0 += Math.max(1, windowSamples >> 1)) {
    let u = gravityDir(samples[i0]);
    for (let i = i0; i < i0 + windowSamples; i++) {
      const dt = Math.min(Math.max(samples[i + 1].t - samples[i].t, 0), 0.1);
      const a = bodyRate(samples[i].rot, axes);
      const b = bodyRate(samples[i + 1].rot, axes);
      const w: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      // 世界に止まっているベクトルは、スマホから見ると du/dt = u × ω で回る
      u = rotate(conjugate(quatFromRotationVector([w[0] * dt, w[1] * dt, w[2] * dt])), u);
    }
    sum += angleBetween(u, gravityDir(samples[i0 + windowSamples]));
    count++;
  }
  return count ? sum / count : 0;
}

/**
 * 角速度の軸の割り当てを、記録から選ぶ。2つの割り当てで重力の向きの変わり方との合い方を比べ、
 * はっきり差があるときだけ合う方を選ぶ。
 * ほとんど回していない記録では、センサーのずれだけで見誤るので、iPhone の割り当てにする
 */
export function detectRotationAxes(samples: SensorSample[]): RotationAxes {
  const meanRate = samples.reduce((sum, s) => sum + norm(s.rot), 0) / Math.max(samples.length, 1);
  if (meanRate < 15) return 'alphaX';
  const x = rotationConsistency(samples, 'alphaX');
  const z = rotationConsistency(samples, 'alphaZ');
  return z < x * 0.7 && x - z > 0.5 ? 'alphaZ' : 'alphaX';
}

/**
 * 記録の始めの姿勢から、スマホの座標を世界の座標に移す向きを決める。
 * 上はその間の重力の向き、前はスマホの上端（y 軸）を水平にした向き。
 */
function initialOrientation(up: Vec3): Quat {
  // スマホの上端（y 軸）から上向きの成分を除いて水平の前を作る。ほぼ真上・真下を向いていたら画面の向き（-z）を使う
  let forward: Vec3 = [-up[1] * up[0], 1 - up[1] * up[1], -up[1] * up[2]];
  if (norm(forward) < 0.1) forward = [up[2] * up[0], up[2] * up[1], -1 + up[2] * up[2]];
  forward = normalize(forward);
  const right = cross(forward, up);
  // 世界の X = 右、Y = 上、Z = 後ろ（前の逆）
  return quatFromRows(right, up, [-forward[0], -forward[1], -forward[2]]);
}

export function estimateOrientation(samples: SensorSample[], opts: OrientationOptions = {}): OrientationTrack {
  const calibrationSec = opts.calibrationSec ?? STILL_LEAD_SEC;
  const gain = opts.gravityGain ?? 1.5;
  const n = samples.length;
  const time = new Float64Array(n);
  const quats = new Float64Array(n * 4);
  const axes = opts.axes ?? detectRotationAxes(samples);
  if (n === 0) return { time, quats, gravityFlipped: false, axes };

  // 構えている間の重力の向き。画面は上向きのはずなので、z が負なら符号が逆の端末とみなす
  const t0 = samples[0].t;
  const sum: Vec3 = [0, 0, 0];
  for (const s of samples) {
    if (s.t - t0 > calibrationSec && s !== samples[0]) break;
    for (let k = 0; k < 3; k++) sum[k] += s.accG[k] - s.acc[k];
  }
  const gravityFlipped = sum[2] < 0;
  const sign = gravityFlipped ? -1 : 1;
  /** スマホの座標での上向き（重力の反対向き、大きさは重力加速度） */
  const upOf = (s: SensorSample): Vec3 => [
    (s.accG[0] - s.acc[0]) * sign,
    (s.accG[1] - s.acc[1]) * sign,
    (s.accG[2] - s.acc[2]) * sign,
  ];

  let q = initialOrientation(normalize([sum[0] * sign, sum[1] * sign, sum[2] * sign]));
  const worldUp: Vec3 = [0, 1, 0];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    if (i > 0) {
      const dt = Math.min(Math.max(s.t - samples[i - 1].t, 0), 0.1);
      // 前の時刻から今の時刻までの回転（2つの角速度の平均を使う）
      const a = bodyRate(samples[i - 1].rot, axes);
      const b = bodyRate(s.rot, axes);
      const omega: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

      // 重力で傾きを直す：測った上向きと、今の向きから予想した上向きのずれの分だけ回す。
      // 重力の大きさがおかしいとき（重力をうまく分けられていないとき）は直さない
      const measured = upOf(s);
      const g = norm(measured);
      const weight = Math.max(0, 1 - Math.abs(g - GRAVITY) / (0.3 * GRAVITY));
      if (weight > 0) {
        const predicted = rotate(conjugate(q), worldUp);
        const e = cross(normalize(measured), predicted);
        for (let k = 0; k < 3; k++) omega[k] += gain * weight * e[k];
      }
      q = quatNormalize(quatMultiply(q, quatFromRotationVector([omega[0] * dt, omega[1] * dt, omega[2] * dt])));
    }
    time[i] = s.t;
    quats.set(q, i * 4);
  }
  return { time, quats, gravityFlipped, axes };
}

/** i 番目の時刻の向き */
export const quatAt = (track: OrientationTrack, i: number): Quat => [
  track.quats[i * 4],
  track.quats[i * 4 + 1],
  track.quats[i * 4 + 2],
  track.quats[i * 4 + 3],
];

/** i 番目の時刻に、スマホの上端（指揮棒の先の向き）が世界のどちらを向いているか（単位ベクトル） */
export const batonDirection = (track: OrientationTrack, i: number): Vec3 => rotate(quatAt(track, i), [0, 1, 0]);

/** 2つの向きのなす角（度） */
export const angleBetween = (a: Vec3, b: Vec3) =>
  Math.acos(Math.min(Math.max(dot(normalize(a), normalize(b)), -1), 1)) / DEG;
