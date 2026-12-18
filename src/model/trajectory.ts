/**
 * 拍子・運動・テンポから、指揮棒の先の軌跡（時刻 → 位置・速さ・加速度）を作る。
 * 3D の座標系: Y が上、指揮者は -Z 方向（奏者側）を向き、+X が指揮者の右。単位はメートル。
 */
import { getBeatPattern, type TimeSignature, type Vec2 } from './beatPatterns';
import { PROFILES, progress, type MotionType } from './motionProfiles';

export type Vec3 = [number, number, number];

export interface MotionSettings {
  beats: TimeSignature;
  motion: MotionType;
  /** 1分あたりの拍数 */
  tempo: number;
}

/** 図形の平面を置く位置（打点の中心） */
export const PLANE_ORIGIN: Vec3 = [0.1, 1.08, -0.5];

export function planeTo3D([x, y]: Vec2): Vec3 {
  // 高い位置ほど体に近く、打点は少し前に出る
  return [PLANE_ORIGIN[0] + x, PLANE_ORIGIN[1] + y, PLANE_ORIGIN[2] + 0.18 * y - 0.03];
}

/** 中心化 Catmull-Rom（p1→p2 の区間）を n 分割した点を返す（p1 を含み p2 を含まない） */
function catmullRomSegment(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, n: number): Vec2[] {
  const dist = (a: Vec2, b: Vec2) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5, 1e-6);
  const t0 = 0;
  const t1 = t0 + dist(p0, p1);
  const t2 = t1 + dist(p1, p2);
  const t3 = t2 + dist(p2, p3);
  const lerp = (a: Vec2, b: Vec2, ta: number, tb: number, t: number): Vec2 => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  };
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const t = t1 + ((t2 - t1) * i) / n;
    const a1 = lerp(p0, p1, t0, t1, t);
    const a2 = lerp(p1, p2, t1, t2, t);
    const a3 = lerp(p2, p3, t2, t3, t);
    const b1 = lerp(a1, a2, t0, t2, t);
    const b2 = lerp(a2, a3, t1, t3, t);
    out.push(lerp(b1, b2, t1, t2, t));
  }
  return out;
}

const reflect = (p: Vec2, q: Vec2): Vec2 => [2 * p[0] - q[0], 2 * p[1] - q[1]];

/** 1拍分の軌跡（等間隔ではない折れ線）と累積の弧長 */
interface BeatPath {
  points: Vec3[];
  cumulative: number[];
  length: number;
}

const SEGMENT_DIVISIONS = 64;

function buildBeatPaths(beats: TimeSignature, motion: MotionType): BeatPath[] {
  const pattern = getBeatPattern(beats);
  const profile = PROFILES[motion];
  const n = pattern.beats;

  // 跳ね返りの高さを運動に合わせて調整
  const via = pattern.via.map((list, i) => {
    const baseY = Math.min(pattern.ictus[i][1], pattern.ictus[(i + 1) % n][1]);
    return list.map(([x, y]): Vec2 => [x, baseY + (y - baseY) * profile.reboundScale]);
  });

  // 1小節分の通過点の並び（打点 → 経由点 → 次の打点 …）と、各打点の位置
  const sequence: Vec2[] = [];
  const ictusIndex: number[] = [];
  for (let i = 0; i < n; i++) {
    ictusIndex.push(sequence.length);
    sequence.push(pattern.ictus[i]);
    sequence.push(...via[i]);
  }
  const m = sequence.length;
  const at = (k: number) => sequence[((k % m) + m) % m];

  const paths: BeatPath[] = [];
  for (let i = 0; i < n; i++) {
    const start = ictusIndex[i];
    const end = i + 1 < n ? ictusIndex[i + 1] : m;
    const pts2: Vec2[] = [];
    for (let k = start; k < end; k++) {
      let p0 = at(k - 1);
      let p3 = at(k + 2);
      if (profile.bounceAtIctus) {
        // 打点で折れ返るように、拍の両端では隣の拍の点を使わない
        if (k === start) p0 = reflect(at(k), at(k + 1));
        if (k + 1 === end) p3 = reflect(at(k + 1), at(k));
      }
      pts2.push(...catmullRomSegment(p0, at(k), at(k + 1), p3, SEGMENT_DIVISIONS));
    }
    pts2.push(at(end));

    const points = pts2.map(planeTo3D);
    const cumulative = [0];
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const b = points[k];
      cumulative.push(cumulative[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    paths.push({ points, cumulative, length: cumulative[cumulative.length - 1] });
  }
  return paths;
}

function pointAtArc(path: BeatPath, s: number): Vec3 {
  const target = Math.min(Math.max(s, 0), 1) * path.length;
  const { cumulative, points } = path;
  let lo = 0;
  let hi = cumulative.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] <= target) lo = mid;
    else hi = mid;
  }
  const span = cumulative[hi] - cumulative[lo] || 1;
  const w = (target - cumulative[lo]) / span;
  const a = points[lo];
  const b = points[hi];
  return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
}

export interface MotionSamples {
  /** サンプリング周波数（Hz） */
  rate: number;
  time: Float64Array;
  speed: Float64Array;
  /** 加速度の大きさ（m/s²） */
  accel: Float64Array;
  /** 各拍の打点の時刻（秒） */
  ictusTimes: number[];
}

export class ConductingMotion {
  readonly settings: MotionSettings;
  readonly beatDuration: number;
  readonly measureDuration: number;
  private readonly paths: BeatPath[];

  constructor(settings: MotionSettings) {
    this.settings = settings;
    this.beatDuration = 60 / settings.tempo;
    this.measureDuration = this.beatDuration * settings.beats;
    this.paths = buildBeatPaths(settings.beats, settings.motion);
  }

  /** 時刻 t（秒）が何拍目のどの位置か。beat は 0 始まり */
  beatAt(t: number): { beat: number; phase: number } {
    const local = ((t % this.measureDuration) + this.measureDuration) % this.measureDuration;
    const beat = Math.min(Math.floor(local / this.beatDuration), this.settings.beats - 1);
    return { beat, phase: (local - beat * this.beatDuration) / this.beatDuration };
  }

  /** 時刻 t（秒）の指揮棒の先の位置 */
  positionAt(t: number): Vec3 {
    const { beat, phase } = this.beatAt(t);
    return pointAtArc(this.paths[beat], progress(this.settings.motion, phase));
  }

  /** 1小節分の図形（表示用の折れ線） */
  outline(): Vec3[] {
    return this.paths.flatMap((p) => p.points);
  }

  /** 打点の位置 */
  ictusPositions(): Vec3[] {
    return this.paths.map((p) => p.points[0]);
  }

  /**
   * 1小節分の速さと加速度を計算する。
   * 打点の折れ返りで加速度が無限大にならないよう、スマホのセンサーに近い程度に平滑化する。
   */
  sample(rate = 200, smoothingSec = 0.012): MotionSamples {
    const fineDt = 0.001;
    const nFine = Math.round(this.measureDuration / fineDt);
    const pos: Vec3[] = [];
    for (let i = 0; i < nFine; i++) pos.push(this.positionAt(i * fineDt));
    const wrap = (i: number) => pos[((i % nFine) + nFine) % nFine];

    const speedFine = new Float64Array(nFine);
    const accFine: Vec3[] = [];
    for (let i = 0; i < nFine; i++) {
      const a = wrap(i - 1);
      const b = wrap(i);
      const c = wrap(i + 1);
      speedFine[i] = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]) / (2 * fineDt);
      accFine.push([
        (c[0] - 2 * b[0] + a[0]) / fineDt ** 2,
        (c[1] - 2 * b[1] + a[1]) / fineDt ** 2,
        (c[2] - 2 * b[2] + a[2]) / fineDt ** 2,
      ]);
    }

    // ガウス平滑化（ベクトルのまま平滑化してから大きさを取る）
    const radius = Math.ceil(smoothingSec * 3 / fineDt);
    const kernel: number[] = [];
    let ksum = 0;
    for (let k = -radius; k <= radius; k++) {
      const w = Math.exp(-0.5 * ((k * fineDt) / smoothingSec) ** 2);
      kernel.push(w);
      ksum += w;
    }

    const n = Math.round(this.measureDuration * rate);
    const time = new Float64Array(n);
    const speed = new Float64Array(n);
    const accel = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const t = j / rate;
      const center = Math.round(t / fineDt);
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let k = -radius; k <= radius; k++) {
        const w = kernel[k + radius] / ksum;
        const v = accFine[(((center + k) % nFine) + nFine) % nFine];
        ax += v[0] * w;
        ay += v[1] * w;
        az += v[2] * w;
      }
      time[j] = t;
      speed[j] = speedFine[center % nFine];
      accel[j] = Math.hypot(ax, ay, az);
    }

    const ictusTimes = Array.from({ length: this.settings.beats }, (_, i) => i * this.beatDuration);
    return { rate, time, speed, accel, ictusTimes };
  }
}
