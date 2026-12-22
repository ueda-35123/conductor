/**
 * 記録したスマホの向きから、お手本と同じ腕のモデルで腕の動きを作る。
 *
 * - スマホの向き（上端の向き）を指揮棒の向きとみなす
 * - 指揮棒の向きは、こぶしの位置（前腕の向き）で決まるので、その向きになるこぶしの位置を逆算する
 * - 前後数秒の向きの平均を、お手本の図形の中心の向きに合わせ、そこからの変化だけを使う
 *   （左右のずれと、スマホの持ち方の個人差を消すため）
 * - 実際には手首も使うので、スマホの向きの変化を縮めて前腕に移す
 * - 振り幅は向きから決まる分だけ（加速度からは補わない）
 */
import * as THREE from 'three';
import { estimateOrientation, batonDirection } from '../sensor/orientation';
import type { Recording } from '../sensor/recording';
import { BODY, poseFromGrip, solveArm, type ArmPose } from './arm';
import { ConductingMotion, PLANE_ORIGIN, type Vec3 } from './trajectory';

/** 腕の動きを求める間隔（Hz） */
export const RECORDED_RATE = 100;
/** 構えている時間とみなす、記録の始めの長さ（秒）。sensor/orientation.ts と同じ */
const CALIBRATION_SEC = 0.3;
/** スマホの向きの変化を前腕に移す倍率の既定値（実機の記録で、お手本と同じくらいの大きさになる値） */
export const DEFAULT_GAIN = 0.65;
/**
 * 動きの中心を合わせるために平均を取る幅の既定値（ガウス関数の標準偏差、秒）。
 * 1小節の動きは平均でほぼ消える（♩=40 の4拍子（6秒）でも約3%しか残らない）
 */
export const DEFAULT_CENTERING_SEC = 2.5;
/** こぶしが動ける範囲（身体の前の面の上、メートル）。届かない向きのときに腕が暴れないようにする */
const GRIP_RANGE = { x: [-0.35, 0.65], y: [0.75, 1.75] } as const;

/** 向きの左右の角度（右が正）と上下の角度（上が正）、ラジアン */
export function directionAngles(d: Vec3): { yaw: number; pitch: number } {
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return { yaw: Math.atan2(d[0], -d[2]), pitch: Math.asin(Math.min(Math.max(d[1] / len, -1), 1)) };
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const batonDirOf = (pose: ArmPose): Vec3 => pose.tip.clone().sub(pose.grip).normalize().toArray() as Vec3;

/** お手本の基本位置（図形の原点）の腕の姿勢 */
export const basicPose = (): ArmPose => solveArm(PLANE_ORIGIN);

/**
 * 指揮棒が target の向き（左右・上下の角度）になる、こぶしの位置（x, y）を求める。
 * こぶしは奥行き一定の面の上。届かない向きのときは、範囲の中で最も近い向きになる位置を返す。
 */
export function gripForBatonAngles(
  target: { yaw: number; pitch: number },
  guess: [number, number] = [BODY.rightShoulder.x, BODY.rightShoulder.y - BODY.upperArm],
): { grip: [number, number]; errorDeg: number } {
  const z = BODY.fistDepth;
  const residual = (x: number, y: number): [number, number] => {
    const a = directionAngles(batonDirOf(poseFromGrip(new THREE.Vector3(x, y, z))));
    return [wrapAngle(a.yaw - target.yaw), a.pitch - target.pitch];
  };
  const clampX = (v: number) => Math.min(Math.max(v, GRIP_RANGE.x[0]), GRIP_RANGE.x[1]);
  const clampY = (v: number) => Math.min(Math.max(v, GRIP_RANGE.y[0]), GRIP_RANGE.y[1]);
  let [x, y] = [clampX(guess[0]), clampY(guess[1])];
  let f = residual(x, y);
  const eps = 1e-4;
  for (let k = 0; k < 15; k++) {
    if (Math.abs(f[0]) < 1e-6 && Math.abs(f[1]) < 1e-6) break;
    const fx = residual(x + eps, y);
    const fy = residual(x, y + eps);
    const j11 = (fx[0] - f[0]) / eps;
    const j21 = (fx[1] - f[1]) / eps;
    const j12 = (fy[0] - f[0]) / eps;
    const j22 = (fy[1] - f[1]) / eps;
    // 減衰つきのガウス・ニュートン法：(JᵀJ + λI) Δ = -Jᵀf
    const lambda = 1e-4;
    const a11 = j11 * j11 + j21 * j21 + lambda;
    const a12 = j11 * j12 + j21 * j22;
    const a22 = j12 * j12 + j22 * j22 + lambda;
    const b1 = -(j11 * f[0] + j21 * f[1]);
    const b2 = -(j12 * f[0] + j22 * f[1]);
    const det = a11 * a22 - a12 * a12;
    let dx = (a22 * b1 - a12 * b2) / det;
    let dy = (a11 * b2 - a12 * b1) / det;
    // 1回に動かすのは 5cm まで
    const step = Math.hypot(dx, dy);
    if (step > 0.05) {
      dx *= 0.05 / step;
      dy *= 0.05 / step;
    }
    const nx = clampX(x + dx);
    const ny = clampY(y + dy);
    const nf = residual(nx, ny);
    // 範囲の端で進めなくなったら終わる
    if (Math.hypot(nf[0], nf[1]) >= Math.hypot(f[0], f[1]) && nx === x && ny === y) break;
    [x, y, f] = [nx, ny, nf];
  }
  return { grip: [x, y], errorDeg: (Math.hypot(f[0], f[1]) * 180) / Math.PI };
}

export interface RecordedMotionOptions {
  /**
   * スマホの向きの変化を、指揮棒の向きの変化に何倍して移すか。
   * 実際には手首も使うので、前腕だけのモデルに移すと動きが大きすぎる。既定は DEFAULT_GAIN
   */
  gain?: number;
  /**
   * 動きの中心を合わせるために平均を取る幅（ガウス関数の標準偏差、秒）。0 なら合わせず、構えた向きを基本位置とする。
   * 既定は DEFAULT_CENTERING_SEC。前後の向き（左右・上下）の重み付き平均を、お手本の図形の中心の向きに合わせる。
   * - 左右：重力では左右（ヨー）のずれを直せないので、数秒の間で見れば指揮は身体の正面が中心とみなす
   * - 上下：スマホの角度と指揮棒の角度の差（持ち方や手首の使い方）は人によって違うので、構えた向きに頼らない
   */
  centeringSec?: number;
}

let figureCenterCache: { yaw: number; pitch: number } | null = null;

/** お手本の図形（4拍子・硬さ中ほど）を振っている間の、指揮棒の向きの平均 */
export function figureCenterAngles(): { yaw: number; pitch: number } {
  if (!figureCenterCache) {
    const m = new ConductingMotion({ beats: 4, hardness: 0.5, tempo: 60 });
    let yaw = 0;
    let pitch = 0;
    const n = 400;
    for (let i = 0; i < n; i++) {
      const a = directionAngles(batonDirOf(solveArm(m.positionAt((i / n) * m.measureDuration))));
      yaw += a.yaw / n;
      pitch += a.pitch / n;
    }
    figureCenterCache = { yaw, pitch };
  }
  return figureCenterCache;
}

/** ガウス関数（標準偏差 sigma 個）で重みを付けた前後の平均（端では取れる範囲だけで平均する） */
function gaussianAverage(values: number[], sigma: number): number[] {
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, k) => Math.exp(-0.5 * ((k - radius) / sigma) ** 2));
  return values.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = Math.max(-radius, -i); k <= Math.min(radius, values.length - 1 - i); k++) {
      sum += values[i + k] * kernel[k + radius];
      weight += kernel[k + radius];
    }
    return sum / weight;
  });
}

/** 時刻順に並んだ向きを、等間隔の時刻に並べ直す（間は線形に補間して単位ベクトルに戻す） */
function resample(time: ArrayLike<number>, dirs: Vec3[], rate: number) {
  const t0 = time[0];
  const duration = time[time.length - 1] - t0;
  const n = Math.max(Math.floor(duration * rate) + 1, 1);
  const out: Vec3[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / rate;
    while (j < time.length - 2 && time[j + 1] < t) j++;
    const span = time[j + 1] - time[j];
    const u = span > 0 ? Math.min(Math.max((t - time[j]) / span, 0), 1) : 0;
    const a = dirs[j];
    const b = dirs[Math.min(j + 1, dirs.length - 1)];
    const v: Vec3 = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    out.push([v[0] / len, v[1] / len, v[2] / len]);
  }
  return { duration: (n - 1) / rate, dirs: out };
}

export class RecordedMotion {
  /** 等間隔の時刻（1 / RECORDED_RATE 秒ごと）の長さ（秒） */
  readonly duration: number;
  readonly rate = RECORDED_RATE;
  /** 各時刻のこぶしの位置（x, y の順。奥行きは一定） */
  private readonly grips: Float64Array;
  /** 逆算できなかった（届かない向きだった）時刻の割合 */
  readonly unreachableRatio: number;

  /** 記録したセンサーの値から作る */
  static fromRecording(rec: Recording, opts: RecordedMotionOptions = {}): RecordedMotion {
    const track = estimateOrientation(rec.samples, { calibrationSec: CALIBRATION_SEC });
    const dirs = rec.samples.map((_, i) => batonDirection(track, i));
    return new RecordedMotion(track.time, dirs, opts);
  }

  /**
   * @param time 時刻（秒、昇順）
   * @param dirs 各時刻の指揮棒の向き（世界の座標の単位ベクトル。前が -Z）
   */
  constructor(time: ArrayLike<number>, dirs: Vec3[], opts: RecordedMotionOptions = {}) {
    const gain = opts.gain ?? DEFAULT_GAIN;
    const centering = opts.centeringSec ?? DEFAULT_CENTERING_SEC;
    const { duration, dirs: uniform } = resample(time, dirs, RECORDED_RATE);
    this.duration = duration;

    // 構えていた向き（始めの平均）を、お手本の基本位置の指揮棒の向きに合わせる
    const nCal = Math.max(1, Math.min(uniform.length, Math.round(CALIBRATION_SEC * RECORDED_RATE)));
    const mean: Vec3 = [0, 0, 0];
    for (let i = 0; i < nCal; i++) for (let k = 0; k < 3; k++) mean[k] += uniform[i][k];
    const start = directionAngles(mean);
    const basic = basicPose();
    const base = centering > 0 ? figureCenterAngles() : directionAngles(batonDirOf(basic));

    // 構えた向きからの変化（左右は角度の飛び（±180°）をつないでおく）
    const yaws: number[] = [];
    const pitches: number[] = [];
    uniform.forEach((d, i) => {
      const a = directionAngles(d);
      const rel = wrapAngle(a.yaw - start.yaw);
      yaws.push(i === 0 ? rel : yaws[i - 1] + wrapAngle(rel - yaws[i - 1]));
      pitches.push(a.pitch - start.pitch);
    });
    if (centering > 0) {
      const sigma = centering * RECORDED_RATE;
      const yawCenter = gaussianAverage(yaws, sigma);
      const pitchCenter = gaussianAverage(pitches, sigma);
      yaws.forEach((_, i) => (yaws[i] -= yawCenter[i]));
      pitches.forEach((_, i) => (pitches[i] -= pitchCenter[i]));
    }

    this.grips = new Float64Array(uniform.length * 2);
    let guess: [number, number] = [basic.grip.x, basic.grip.y];
    let unreachable = 0;
    uniform.forEach((_, i) => {
      const target = {
        yaw: base.yaw + gain * yaws[i],
        pitch: base.pitch + gain * pitches[i],
      };
      const { grip, errorDeg } = gripForBatonAngles(target, guess);
      if (errorDeg > 1) unreachable++;
      this.grips[i * 2] = grip[0];
      this.grips[i * 2 + 1] = grip[1];
      guess = grip;
    });
    this.unreachableRatio = uniform.length ? unreachable / uniform.length : 0;
  }

  /** 時刻 t のこぶしの位置（前後の時刻の間は線形に補間。範囲外は端の位置） */
  gripAt(t: number): THREE.Vector3 {
    const n = this.grips.length / 2;
    const f = Math.min(Math.max(t * this.rate, 0), n - 1);
    const i = Math.min(Math.floor(f), n - 1);
    const j = Math.min(i + 1, n - 1);
    const u = f - i;
    const g = this.grips;
    return new THREE.Vector3(
      g[i * 2] + (g[j * 2] - g[i * 2]) * u,
      g[i * 2 + 1] + (g[j * 2 + 1] - g[i * 2 + 1]) * u,
      BODY.fistDepth,
    );
  }

  poseAt(t: number): ArmPose {
    return poseFromGrip(this.gripAt(t));
  }

  /** 各時刻（1 / rate 秒ごと）の棒の先の位置（x, y, z の順）と速さ（m/s） */
  tipTable(): { step: number; positions: Float64Array; speeds: Float64Array } {
    const n = this.grips.length / 2;
    const positions = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const tip = poseFromGrip(new THREE.Vector3(this.grips[i * 2], this.grips[i * 2 + 1], BODY.fistDepth)).tip;
      positions.set([tip.x, tip.y, tip.z], i * 3);
    }
    const speeds = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(i - 1, 0) * 3;
      const b = Math.min(i + 1, n - 1) * 3;
      const span = (Math.min(i + 1, n - 1) - Math.max(i - 1, 0)) / this.rate;
      speeds[i] = span > 0
        ? Math.hypot(positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]) / span
        : 0;
    }
    return { step: 1 / this.rate, positions, speeds };
  }
}
