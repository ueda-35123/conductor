/**
 * 拍ごとの運動の硬さ（0 = 平均運動 … 1 = 叩き）を、こぶしの加速度の波形から推定する。
 *
 * 手がかりは「打点の山の鋭さ」＝ 打点の前後の加速度の山 ÷ その拍の加速度の平均。
 * 振り幅の大きさによらず、硬い運動ほど打点で急に加速度が大きくなるので値が大きい。
 *
 * 硬さとの対応は、お手本のモデルで硬さを変えて同じ値を計算した曲線を、推定したテンポで作って使う
 * （加速度をならす幅は一定なので、テンポが速いほど山は鈍る）。
 * モデルの値を実機の値に直す一次式（a × モデル + b）を、実機の記録（平均運動と叩き）と、
 * 同じテンポのモデルの値から決める。
 * モデルの平均運動は速さがほぼ一定だが、実際の平均運動は折り返しで少し速さが変わるため、柔らかい側の値が大きく出る。
 * モデルでは平均運動と柔らかいしゃくいの値がほとんど同じなので、この2つの見分けは弱い。
 */
import { nearestMotion, type MotionName } from '../model/hardness';
import { sampleFistAcceleration } from '../model/fistMotion';
import { ConductingMotion } from '../model/trajectory';
import { smooth } from './beats';

/**
 * 実機の記録（iPhone、4拍子、2026-12-23）での打点の山の鋭さ（拍の中央値）と、そのときのテンポ。
 * モデルの値を実機の値に直す一次式を決めるのに使う
 */
export const DEVICE_ANCHORS = {
  heikin: { sharpness: 2.2, tempo: 48 },
  tataki: { sharpness: 4.86, tempo: 67 },
} as const;

const CURVE_STEPS = 12;
/** 対応の曲線は、テンポをこの幅で丸めて作り置きする */
const CURVE_TEMPO_STEP = 4;

/** 打点の前後のこの割合（1拍に対する）の中で、加速度の山を探す */
const PEAK_WINDOW = 0.15;

/**
 * 拍ごとの打点の山の鋭さ。accel は加速度の大きさ（rate Hz）、ictusTimes は打点の時刻、period は1拍の長さ（秒）
 */
export function beatSharpness(accel: ArrayLike<number>, rate: number, ictusTimes: number[], period: number): number[] {
  const env = smooth(accel, 0.02 * rate);
  const w = Math.max(1, Math.round(PEAK_WINDOW * period * rate));
  const half = Math.max(1, Math.round(0.5 * period * rate));
  return ictusTimes.map((t) => {
    const c = Math.round(t * rate);
    let peak = 0;
    for (let k = Math.max(0, c - w); k <= Math.min(env.length - 1, c + w); k++) peak = Math.max(peak, env[k]);
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, c - half); k < Math.min(accel.length, c + half); k++) {
      sum += accel[k];
      n++;
    }
    return n > 0 && sum > 0 ? peak / (sum / n) : 0;
  });
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

const curveCache = new Map<number, { hardness: number[]; sharpness: number[] }>();

/**
 * お手本のモデルでの、硬さと打点の山の鋭さ（4拍子の拍の中央値）の対応。tempo は ♩ の数。
 * 柔らかい側でわずかに値が前後するので、硬さとともに減らないようにならす
 */
export function modelSharpnessCurve(tempo = 67) {
  const key = Math.min(Math.max(Math.round(tempo / CURVE_TEMPO_STEP) * CURVE_TEMPO_STEP, 40), 208);
  let curve = curveCache.get(key);
  if (!curve) {
    const rate = 100;
    const hardness: number[] = [];
    const sharpness: number[] = [];
    for (let i = 0; i <= CURVE_STEPS; i++) {
      const h = i / CURVE_STEPS;
      const m = new ConductingMotion({ beats: 4, hardness: h, tempo: key });
      const a = sampleFistAcceleration(m, rate).value;
      // 1小節を3回つなげ、真ん中の小節の打点で測る（端の影響をなくす）
      const tiled = Float64Array.from({ length: a.length * 3 }, (_, k) => a[k % a.length]);
      const ictus = [0, 1, 2, 3].map((k) => a.length / rate + k * m.beatDuration);
      const value = median(beatSharpness(tiled, rate, ictus, m.beatDuration));
      hardness.push(h);
      sharpness.push(Math.max(value, sharpness[sharpness.length - 1] ?? 0));
    }
    curve = { hardness, sharpness };
    curveCache.set(key, curve);
  }
  return curve;
}

/**
 * 打点の山の鋭さから硬さ（0〜1）を求める。tempo は ♩ の数。
 * calibration が 'device' なら曲線の両端を実機の値に合わせ、'model' ならモデルの値のまま使う
 */
export function hardnessFromSharpness(value: number, tempo = 67, calibration: 'device' | 'model' = 'device'): number {
  const curve = modelSharpnessCurve(tempo);
  const { a, b } = calibration === 'device' ? deviceCalibration() : { a: 1, b: 0 };
  const xs = curve.sharpness.map((v) => a * v + b);
  if (value <= xs[0]) return 0;
  if (value >= xs[xs.length - 1]) return 1;
  // 値が同じ所（曲線が平らな所）は、その範囲の中ほどの硬さにする
  for (let i = 1; i < xs.length; i++) {
    if (value <= xs[i]) {
      let j = i - 1;
      while (j > 0 && xs[j - 1] === xs[i - 1]) j--;
      const h0 = (curve.hardness[j] + curve.hardness[i - 1]) / 2;
      const span = xs[i] - xs[i - 1];
      return span > 0 ? h0 + ((value - xs[i - 1]) / span) * (curve.hardness[i] - h0) : curve.hardness[i];
    }
  }
  return 1;
}

let deviceCalibrationCache: { a: number; b: number } | null = null;

/** モデルの値を実機の値に直す一次式の係数 */
export function deviceCalibration() {
  if (!deviceCalibrationCache) {
    const { heikin, tataki } = DEVICE_ANCHORS;
    const m0 = modelSharpnessCurve(heikin.tempo).sharpness[0];
    const s1 = modelSharpnessCurve(tataki.tempo).sharpness;
    const m1 = s1[s1.length - 1];
    const a = (tataki.sharpness - heikin.sharpness) / (m1 - m0);
    deviceCalibrationCache = { a, b: heikin.sharpness - a * m0 };
  }
  return deviceCalibrationCache;
}

export interface BeatJudgement {
  /** 打点の時刻（秒） */
  time: number;
  /** 打点の山の鋭さ */
  sharpness: number;
  /** 硬さ（0 = 平均運動 … 1 = 叩き） */
  hardness: number;
  /** 最も近い運動 */
  motion: MotionName;
}

/** 拍ごとに硬さを推定する */
export function judgeBeats(accel: ArrayLike<number>, rate: number, ictusTimes: number[], period: number): BeatJudgement[] {
  const tempo = 60 / period;
  return beatSharpness(accel, rate, ictusTimes, period).map((sharpness, i) => {
    const hardness = hardnessFromSharpness(sharpness, tempo);
    return { time: ictusTimes[i], sharpness, hardness, motion: nearestMotion(hardness) };
  });
}

/**
 * お手本の運動の「平均的な1拍」のこぶしの加速度（打点から次の打点まで、points 個に等分した値）。
 * 拍子は分からないので、4拍子の4つの拍を平均する
 */
export function demoBeatTemplate(hardness: number, tempo: number, points = 100): Float64Array {
  const rate = 200;
  const m = new ConductingMotion({ beats: 4, hardness, tempo });
  const a = sampleFistAcceleration(m, rate).value;
  const perBeat = a.length / 4;
  const out = new Float64Array(points);
  for (let p = 0; p < points; p++) {
    let sum = 0;
    for (let b = 0; b < 4; b++) {
      const f = b * perBeat + (p / points) * perBeat;
      const i = Math.floor(f);
      const u = f - i;
      sum += a[i % a.length] * (1 - u) + a[(i + 1) % a.length] * u;
    }
    out[p] = sum / 4;
  }
  return out;
}

/**
 * お手本の1拍の波形を、見つけた打点に合わせて並べる（打点から次の打点までに1拍分を伸び縮みさせる）。
 * 最初の打点の前と最後の打点の後ろは、1拍の長さで半拍分だけ伸ばす
 */
export function overlayOnBeats(
  template: Float64Array,
  ictusTimes: number[],
  period: number,
  rate: number,
): { time: Float64Array; value: Float64Array } {
  if (ictusTimes.length === 0) return { time: new Float64Array(0), value: new Float64Array(0) };
  const bounds = [ictusTimes[0] - period, ...ictusTimes, ictusTimes[ictusTimes.length - 1] + period];
  const from = ictusTimes[0] - period / 2;
  const to = ictusTimes[ictusTimes.length - 1] + period / 2;
  const n = Math.max(Math.floor((to - from) * rate) + 1, 0);
  const time = new Float64Array(n);
  const value = new Float64Array(n);
  const points = template.length;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = from + i / rate;
    while (k < bounds.length - 2 && bounds[k + 1] <= t) k++;
    const phase = (t - bounds[k]) / (bounds[k + 1] - bounds[k]);
    const f = Math.min(Math.max(phase, 0), 1) * points;
    const j = Math.floor(f) % points;
    const u = f - Math.floor(f);
    time[i] = t;
    value[i] = template[j] * (1 - u) + template[(j + 1) % points] * u;
  }
  return { time, value };
}
