/**
 * 記録の加速度のグラフに、お手本の運動の加速度を重ねるための計算。
 * お手本の「平均的な1拍」の波形を、記録で見つけた打点に合わせて伸び縮みさせて並べる。
 */
import { sampleFistAcceleration } from '../model/fistMotion';
import { ConductingMotion } from '../model/trajectory';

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
