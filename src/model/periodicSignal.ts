/**
 * 1小節で一周する動き（終わりが始めにつながる動き）から、速さや加速度の時系列を作る共通の処理。
 */
import type { Vec3 } from './trajectory';

/** 一周分を細かい刻みで並べた位置 */
export interface PeriodicPath {
  /** 一周の長さ（秒） */
  period: number;
  /** 刻み（秒）。一周をちょうど割り切る */
  dt: number;
  positions: Vec3[];
}

/** 一周分の位置を、一周をちょうど割り切る細かい刻みで求める */
export function samplePath(positionAt: (t: number) => Vec3, period: number, fineDt: number): PeriodicPath {
  const n = Math.max(Math.round(period / fineDt), 3);
  const dt = period / n;
  const positions: Vec3[] = [];
  for (let i = 0; i < n; i++) positions.push(positionAt(i * dt));
  return { period, dt, positions };
}

export interface Series {
  /** サンプリング周波数（Hz） */
  rate: number;
  time: Float64Array;
  value: Float64Array;
}

/** 一周を rate (Hz) で区切った時刻と、それぞれに最も近い細かい刻みの番号 */
function grid(path: PeriodicPath, rate: number) {
  const n = Math.round(path.period * rate);
  const time = new Float64Array(n);
  const index: number[] = [];
  for (let j = 0; j < n; j++) {
    time[j] = j / rate;
    index.push(Math.round(time[j] / path.dt) % path.positions.length);
  }
  return { time, index };
}

const at = (path: PeriodicPath, i: number) => {
  const n = path.positions.length;
  return path.positions[((i % n) + n) % n];
};

/** 速さ（m/s）。前後の位置の差から求める */
export function speedSeries(path: PeriodicPath, rate: number): Series {
  const { time, index } = grid(path, rate);
  const value = new Float64Array(time.length);
  index.forEach((i, j) => {
    const a = at(path, i - 1);
    const b = at(path, i + 1);
    value[j] = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / (2 * path.dt);
  });
  return { rate, time, value };
}

/**
 * 加速度の大きさ（m/s²）。2階差分の加速度ベクトルをガウス関数でならしてから大きさを取る。
 * 鋭い折り返しで加速度が無限大にならないよう、smoothingSec（標準偏差、秒）の幅でならす。
 */
export function accelerationSeries(path: PeriodicPath, rate: number, smoothingSec: number): Series {
  const { dt } = path;
  const n = path.positions.length;
  const acc: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = at(path, i - 1);
    const p1 = at(path, i);
    const p2 = at(path, i + 1);
    acc.push([
      (p2[0] - 2 * p1[0] + p0[0]) / dt ** 2,
      (p2[1] - 2 * p1[1] + p0[1]) / dt ** 2,
      (p2[2] - 2 * p1[2] + p0[2]) / dt ** 2,
    ]);
  }

  const radius = Math.ceil((smoothingSec * 3) / dt);
  const kernel: number[] = [];
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * ((k * dt) / smoothingSec) ** 2);
    kernel.push(w);
    sum += w;
  }

  const { time, index } = grid(path, rate);
  const value = new Float64Array(time.length);
  index.forEach((center, j) => {
    let ax = 0;
    let ay = 0;
    let az = 0;
    for (let k = -radius; k <= radius; k++) {
      const w = kernel[k + radius] / sum;
      const v = acc[(((center + k) % n) + n) % n];
      ax += v[0] * w;
      ay += v[1] * w;
      az += v[2] * w;
    }
    value[j] = Math.hypot(ax, ay, az);
  });
  return { rate, time, value };
}
