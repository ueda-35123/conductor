/**
 * お手本の運動での「こぶしの加速度」。スマホを握って計測した加速度と同じ量にして比べるためのもの。
 * こぶしの位置は腕のモデル（scene/arm.ts）で求める。重力は含まない（スマホの「重力を除いた加速度」と同じ）。
 */
import { solveArm } from '../scene/arm';
import type { ConductingMotion } from './trajectory';

export interface FistSamples {
  /** サンプリング周波数（Hz） */
  rate: number;
  time: Float64Array;
  /** こぶしの加速度の大きさ（m/s²） */
  accel: Float64Array;
  /** 各拍の打点の時刻（秒） */
  ictusTimes: number[];
}

/** こぶしの位置を求める刻み（秒） */
const FINE_DT = 0.002;
/**
 * なめらかにする幅（ガウス関数の標準偏差、秒）。
 * モデルの打点は理想的な鋭い角なので、スマホのセンサーで測れる程度にならす。実機の記録と見比べて調整する。
 */
export const FIST_SMOOTHING_SEC = 0.015;

/** 1小節分のこぶしの加速度を求める（小節の終わりは始めにつながる） */
export function sampleFistAcceleration(
  motion: ConductingMotion,
  rate = 200,
  smoothingSec = FIST_SMOOTHING_SEC,
): FistSamples {
  // 小節の長さを刻みでちょうど割り切れるようにして、始めと終わりをつなげる
  const nFine = Math.max(Math.round(motion.measureDuration / FINE_DT), 3);
  const dt = motion.measureDuration / nFine;
  const pos: [number, number, number][] = [];
  for (let i = 0; i < nFine; i++) {
    const g = solveArm(motion.positionAt(i * dt)).grip;
    pos.push([g.x, g.y, g.z]);
  }
  const wrap = (i: number) => ((i % nFine) + nFine) % nFine;

  // 加速度（ベクトル）を2階差分で求める
  const acc: [number, number, number][] = [];
  for (let i = 0; i < nFine; i++) {
    const p0 = pos[wrap(i - 1)];
    const p1 = pos[i];
    const p2 = pos[wrap(i + 1)];
    acc.push([
      (p2[0] - 2 * p1[0] + p0[0]) / dt ** 2,
      (p2[1] - 2 * p1[1] + p0[1]) / dt ** 2,
      (p2[2] - 2 * p1[2] + p0[2]) / dt ** 2,
    ]);
  }

  // ガウス関数でならす（ベクトルのままならしてから大きさを取る）
  const radius = Math.ceil((smoothingSec * 3) / dt);
  const kernel: number[] = [];
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * ((k * dt) / smoothingSec) ** 2);
    kernel.push(w);
    sum += w;
  }

  const n = Math.round(motion.measureDuration * rate);
  const time = new Float64Array(n);
  const accel = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const t = j / rate;
    const center = Math.round(t / dt);
    let ax = 0;
    let ay = 0;
    let az = 0;
    for (let k = -radius; k <= radius; k++) {
      const w = kernel[k + radius] / sum;
      const v = acc[wrap(center + k)];
      ax += v[0] * w;
      ay += v[1] * w;
      az += v[2] * w;
    }
    time[j] = t;
    accel[j] = Math.hypot(ax, ay, az);
  }

  const ictusTimes = Array.from({ length: motion.settings.beats }, (_, i) => i * motion.beatDuration);
  return { rate, time, accel, ictusTimes };
}
