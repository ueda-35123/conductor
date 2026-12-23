/**
 * 記録から、1拍の長さ（テンポ）と打点の時刻を求める。
 *
 * - 1拍の長さ：こぶしの加速度・角速度・指揮棒の上下の速さの、それぞれの自己相関を足し合わせ、
 *   最も強く繰り返す間隔を選ぶ。加速度だけだと平均運動で半分の長さを選びやすいため、複数の信号を使う
 * - 打点：音楽の拍の検出で使われる動的計画法（Ellis, 2007）。
 *   加速度の大きい所を選びつつ、打点どうしの間隔が1拍の長さから離れるほど減点して、全体で最もよい並びを選ぶ。
 *   山が弱い拍も、前後の拍の間隔から補って取りこぼさない
 * - 振っていない所（始めの構えや終わり）には打点を置かない
 */
import { estimateOrientation, batonDirection } from '../sensor/orientation';
import { magnitude, type Recording } from '../sensor/recording';

/** 解析に使う信号の周波数（Hz） */
export const ANALYSIS_RATE = 100;
/** 記録の始めの、構えて止まっている時間（秒）。sensor/orientation.ts と同じ */
const STILL_SEC = 0.3;

/** 扱うテンポの範囲（1拍の長さ、秒）。♩=208〜40 */
export const MIN_BEAT_SEC = 60 / 208;
export const MAX_BEAT_SEC = 60 / 40;

export interface Series {
  /** サンプリング周波数（Hz） */
  rate: number;
  value: Float64Array;
}

const mean = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : 0;
};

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

/** 自己相関（平均を引いて、ずれ 0 で 1 になるようにしたもの）。lags はずれの数（サンプル） */
function autocorrelation(a: ArrayLike<number>, maxLag: number): Float64Array {
  const m = mean(a);
  const c = Float64Array.from(a as ArrayLike<number>, (v) => v - m);
  let c0 = 0;
  for (const v of c) c0 += v * v;
  const out = new Float64Array(maxLag + 1);
  if (c0 === 0) return out;
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < c.length; i++) s += c[i] * c[i + lag];
    // 重なりが短いずれほど小さくなるのを補う
    out[lag] = s / c0 / Math.max(1 - lag / c.length, 0.1);
  }
  return out;
}

/**
 * 1拍の長さ（秒）を求める。signals は同じ周波数・同じ長さの信号（加速度の大きさなど）。
 * それぞれの自己相関を足し、扱う範囲の中で最も高い山（極大）の間隔を選ぶ。山の位置は放物線で補間する
 */
export function estimateBeatPeriod(signals: Series[], range: [number, number] = [MIN_BEAT_SEC, MAX_BEAT_SEC]): number {
  const rate = signals[0].rate;
  const minLag = Math.max(1, Math.floor(range[0] * rate));
  const maxLag = Math.ceil(range[1] * rate);
  const sum = new Float64Array(maxLag + 2);
  for (const s of signals) {
    const ac = autocorrelation(s.value, maxLag + 1);
    for (let i = 0; i < sum.length; i++) sum[i] += ac[i] / signals.length;
  }
  // 自己相関の山（極大）の候補
  const peaks: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (sum[lag] > 0 && sum[lag] >= sum[lag - 1] && sum[lag] >= sum[lag + 1]) peaks.push(lag);
  }
  let best = -1;
  for (const lag of peaks) if (best < 0 || sum[lag] > sum[best]) best = lag;
  // 拍ごとに形が違う（4拍子の①だけ縦など）と、2拍分や1小節分の間隔の方が強く出ることがある。
  // 最も強い山の整数分の1の所に、ほぼ同じ強さ（7割以上）の山があれば、短い方を1拍とする
  if (best >= 0) {
    for (const lag of peaks) {
      if (lag >= best) break;
      const ratio = best / lag;
      if (sum[lag] >= sum[best] * 0.7 && Math.abs(ratio - Math.round(ratio)) < 0.1) {
        best = lag;
        break;
      }
    }
  }
  if (best < 0) best = minLag;
  // 放物線で山の位置を細かく
  const y0 = sum[best - 1];
  const y1 = sum[best];
  const y2 = sum[best + 1];
  const denom = y0 - 2 * y1 + y2;
  const offset = denom < 0 ? Math.min(Math.max((0.5 * (y0 - y2)) / denom, -0.5), 0.5) : 0;
  return (best + offset) / rate;
}

/**
 * 振っている区間 [始め, 終わり]（サンプルの番号）。
 * 加速度の大きさを1拍の長さでならし、記録の中の大きい方の値の 25% を超える所を「振っている」とする
 */
export function activeRange(accel: Series, period: number): [number, number] {
  const env = smooth(accel.value, (period * accel.rate) / 2);
  const sorted = Array.from(env).sort((a, b) => a - b);
  const high = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const threshold = high * 0.25;
  // 始めの構えている時間は、振っていないものとする
  let start = Math.min(Math.round(STILL_SEC * accel.rate), env.length - 1);
  while (start < env.length && env[start] < threshold) start++;
  let end = env.length - 1;
  while (end > start && env[end] < threshold) end--;
  return [start, end];
}

/** 打点の間隔が1拍の長さからずれることへの減点の強さ（Ellis の tightness） */
const TIGHTNESS = 50;

/**
 * 打点の時刻（秒）を求める。accel はこぶしの加速度の大きさ、period は1拍の長さ（秒）
 */
export function detectIctus(accel: Series, period: number): number[] {
  const { rate } = accel;
  // 細かい揺れでぶれないよう、少しならしてから、平均が 1 になるよう大きさをそろえる
  const env = smooth(accel.value, 0.02 * rate);
  const m = mean(env) || 1;
  const strength = Float64Array.from(env, (v) => v / m);
  const [start, end] = activeRange(accel, period);
  const p = period * rate;
  const minGap = Math.max(1, Math.round(p * 0.6));
  const maxGap = Math.round(p * 1.6);

  // score[i]：i に打点を置いたときの、それまでの最もよい並びの点数。prev[i]：その並びの1つ前の打点
  const n = strength.length;
  const score = new Float64Array(n).fill(-Infinity);
  const prev = new Int32Array(n).fill(-1);
  for (let i = start; i <= end; i++) {
    let bestPrev = -1;
    let bestScore = 0;
    for (let j = i - maxGap; j <= i - minGap; j++) {
      if (j < start || score[j] === -Infinity) continue;
      const penalty = TIGHTNESS * Math.log((i - j) / p) ** 2;
      const s = score[j] - penalty;
      if (bestPrev < 0 || s > bestScore) {
        bestPrev = j;
        bestScore = s;
      }
    }
    // 前の打点がなくてもよい（最初の打点）
    score[i] = strength[i] + (bestPrev >= 0 ? Math.max(bestScore, 0) : 0);
    prev[i] = bestPrev >= 0 && bestScore > 0 ? bestPrev : -1;
  }

  // 終わりの近く（最後の1拍の中）で点数が最も高い所から、さかのぼる
  let last = -1;
  for (let i = Math.max(start, end - Math.round(p)); i <= end; i++) {
    if (last < 0 || score[i] > score[last]) last = i;
  }
  const beats: number[] = [];
  for (let i = last; i >= 0; i = prev[i]) beats.push(i);
  beats.reverse();

  // 各打点を、前後の小さな範囲で加速度が最も大きい所に合わせ直す
  const refine = Math.max(1, Math.round(p * 0.1));
  const refined = beats.map((b) => {
    let best = b;
    for (let k = Math.max(start, b - refine); k <= Math.min(end, b + refine); k++) if (env[k] > env[best]) best = k;
    return best;
  });

  // 始めと終わりの、ほかの拍よりはっきり弱い打点（振り始め・振り終わり）は除く
  const sortedStrength = refined.map((b) => env[b]).sort((a, b) => a - b);
  const typical = sortedStrength[Math.floor(sortedStrength.length / 2)] ?? 0;
  let from = 0;
  let to = refined.length - 1;
  while (from <= to && env[refined[from]] < typical * 0.3) from++;
  while (to >= from && env[refined[to]] < typical * 0.3) to--;
  return refined.slice(from, to + 1).map((b) => b / rate);
}

/** 打点の検出に使う、記録の信号（ANALYSIS_RATE Hz に並べ直したもの） */
export interface MotionSignals {
  rate: number;
  /** こぶし（スマホ）の加速度の大きさ（m/s²） */
  accel: Float64Array;
  /** スマホの回る速さ（度/秒） */
  angularSpeed: Float64Array;
  /** 指揮棒の先の向きの上下の速さ（ラジアン/秒、上が正） */
  pitchVelocity: Float64Array;
}

/** 時刻の並びが不規則な値を、等間隔の時刻に並べ直す（間は線形に補間する） */
function resample(time: ArrayLike<number>, value: ArrayLike<number>, rate: number): Float64Array {
  const t0 = time[0];
  const n = Math.max(Math.floor((time[time.length - 1] - t0) * rate) + 1, 0);
  const out = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / rate;
    while (j < time.length - 2 && time[j + 1] < t) j++;
    const span = time[j + 1] - time[j];
    const u = span > 0 ? Math.min(Math.max((t - time[j]) / span, 0), 1) : 0;
    out[i] = value[j] + (value[Math.min(j + 1, value.length - 1)] - value[j]) * u;
  }
  return out;
}

export function recordingSignals(rec: Recording, rate = ANALYSIS_RATE): MotionSignals {
  const s = rec.samples;
  const time = s.map((x) => x.t);
  const track = estimateOrientation(s);
  const pitch = resample(
    time,
    s.map((_, i) => {
      const d = batonDirection(track, i);
      return Math.asin(Math.min(Math.max(d[1], -1), 1));
    }),
    rate,
  );
  const pitchVelocity = Float64Array.from(pitch, (v, i) => (i > 0 ? (v - pitch[i - 1]) * rate : 0));
  return {
    rate,
    accel: resample(time, s.map((x) => magnitude(x.acc)), rate),
    angularSpeed: resample(time, s.map((x) => magnitude(x.rot)), rate),
    pitchVelocity,
  };
}

export interface BeatAnalysis {
  /** 1拍の長さ（秒） */
  period: number;
  /** 打点の時刻（秒、記録の始めから） */
  ictusTimes: number[];
}

/** 1拍の長さと打点を求める */
export function analyzeBeats(signals: MotionSignals): BeatAnalysis {
  const { rate } = signals;
  const period = estimateBeatPeriod([
    { rate, value: signals.accel },
    { rate, value: signals.angularSpeed },
    { rate, value: signals.pitchVelocity },
  ]);
  return { period, ictusTimes: detectIctus({ rate, value: signals.accel }, period) };
}
