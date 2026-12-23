/**
 * 等間隔に並んだ値（信号）の、よく使う計算。
 */

/** 等間隔に並んだ値。rate はサンプリング周波数（Hz） */
export interface SampledSignal {
  rate: number;
  value: Float64Array;
}

export function mean(a: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : 0;
}

/** 中央値（数が偶数のときは、真ん中の2つのうち大きい方）。空なら 0 */
export function median(a: ArrayLike<number>): number {
  const s = Array.from(a).sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

/** ガウス関数でならす（標準偏差 sigma 個。端では取れる範囲だけで平均する） */
export function smooth(a: ArrayLike<number>, sigma: number): Float64Array {
  const out = new Float64Array(a.length);
  if (sigma <= 0) {
    out.set(Array.from(a));
    return out;
  }
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, k) => Math.exp(-0.5 * ((k - radius) / sigma) ** 2));
  for (let i = 0; i < a.length; i++) {
    let s = 0;
    let w = 0;
    for (let k = Math.max(-radius, -i); k <= Math.min(radius, a.length - 1 - i); k++) {
      s += a[i + k] * kernel[k + radius];
      w += kernel[k + radius];
    }
    out[i] = s / w;
  }
  return out;
}

/**
 * 時刻の並びが不規則な値を、等間隔の時刻（最初の時刻から 1/rate 秒ごと）に並べ直す（間は線形に補間する）。
 * values は同じ時刻に並んだ複数の値（ベクトルの成分など）で、まとめて並べ直す
 */
export function resample(time: ArrayLike<number>, values: ArrayLike<number>[], rate: number): Float64Array[] {
  const t0 = time[0];
  const n = time.length ? Math.max(Math.floor((time[time.length - 1] - t0) * rate) + 1, 0) : 0;
  const out = values.map(() => new Float64Array(n));
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / rate;
    while (j < time.length - 2 && time[j + 1] < t) j++;
    const span = time[j + 1] - time[j];
    const u = span > 0 ? Math.min(Math.max((t - time[j]) / span, 0), 1) : 0;
    values.forEach((v, c) => {
      out[c][i] = v[j] + (v[Math.min(j + 1, v.length - 1)] - v[j]) * u;
    });
  }
  return out;
}
