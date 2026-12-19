/**
 * 拍子・硬さ・テンポから、指揮棒の先の軌跡（時刻 → 位置）を作る。
 * 3D の座標系: Y が上、指揮者は -Z 方向（奏者側）を向き、+X が指揮者の右。単位はメートル。
 *
 * 1拍は「点 P → 折り返し点 T（頂点）→ 次の点」の2つの区間からなる。
 * 速さは折り返し点からの距離 d で決まり、v = c·√(d / (d + D)) とする。点に近づくほど速い。
 *   D が十分大きい → v ≈ c·√(d/D)：重力で落ちるように一様に加速し続ける（叩き）
 *   D が小さい     → 折り返しの直前直後以外はほぼ一定の速さ（平均運動）
 * 速さの尺度 c は拍ごとに決める。
 * 点前の距離が拍ごとに違っても、各拍にかかる時間は同じ（原典 p.21）。
 */
import { isAlwaysSharp, skeletonAt, type TimeSignature, type Vec2 } from './beatPatterns';
import { accelerationZone, cornerSharpness, sharpPointEasing } from './hardness';

export type Vec3 = [number, number, number];

export interface MotionSettings {
  beats: TimeSignature;
  /** 0 = 平均運動 … 1 = 叩き */
  hardness: number;
  /** 1分あたりの拍数 */
  tempo: number;
  /** 2拍子を上下の運動にする（叩きのときだけ） */
  vertical2?: boolean;
}

/** 図形の平面を置く位置（基本位置＝中央腹部の前）。身体との距離は一定（原典 p.22） */
export const PLANE_ORIGIN: Vec3 = [0.1, 1.02, -0.58];
/** 図形の骨格（おおよそメートル）を身体の大きさに合わせる倍率 */
const SCALE_X = 1.2;
const SCALE_Y = 1.35;

export function planeTo3D([x, y]: Vec2): Vec3 {
  return [PLANE_ORIGIN[0] + x * SCALE_X, PLANE_ORIGIN[1] + y * SCALE_Y, PLANE_ORIGIN[2]];
}

// ---- 2D ベクトルの小道具 ----
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Vec2, s: number): Vec2 => [a[0] * s, a[1] * s];
const len = (a: Vec2) => Math.hypot(a[0], a[1]);
const norm = (a: Vec2): Vec2 => {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l] : [0, 0];
};
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** 2つの向きを混ぜる。打ち消し合う場合は b を使う */
function blendDir(a: Vec2, b: Vec2, t: number): Vec2 {
  const m = norm(lerp(a, b, t));
  return len(m) > 0 ? m : b;
}

/** 弧長で位置を引ける折れ線 */
interface Polyline {
  points: Vec3[];
  cumulative: number[];
  length: number;
}

function makePolyline(points: Vec3[]): Polyline {
  const cumulative = [0];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    cumulative.push(cumulative[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  return { points, cumulative, length: cumulative[cumulative.length - 1] };
}

function pointAtArc(line: Polyline, s: number): Vec3 {
  const target = Math.min(Math.max(s, 0), line.length);
  const { cumulative, points } = line;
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

const SEGMENT_SAMPLES = 96;

/** 3次ベジェ曲線（始点の向き・終点の向き付き）を 3D の折れ線にする */
function bezierPolyline(a: Vec2, dirA: Vec2, b: Vec2, dirB: Vec2): Polyline {
  const l = len(sub(b, a)) / 3;
  const c1 = add(a, scale(dirA, l));
  const c2 = sub(b, scale(dirB, l));
  const pts: Vec3[] = [];
  for (let k = 0; k <= SEGMENT_SAMPLES; k++) {
    const t = k / SEGMENT_SAMPLES;
    const u = 1 - t;
    const p: Vec2 = [
      u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0],
      u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1],
    ];
    pts.push(planeTo3D(p));
  }
  return makePolyline(pts);
}

/**
 * 1つの区間（折り返し点 T ↔ 点 P）の「T からの距離 → T からの時間」の表（速さの尺度 1 のとき）。
 * 速さ g = √(dT / (dT + D)) · √(dP / (dP + E))。dT は T からの距離、dP は P からの距離。
 * E > 0 は、必ず垂直に折り返す点の手前で減速させるためのもの（E = 0 なら点で最速）。
 */
interface TimeTable {
  dist: Float64Array;
  time: Float64Array;
  total: number;
}

const TABLE_NODES = 256;

function buildTimeTable(L: number, D: number, E: number): TimeTable {
  const dist = new Float64Array(TABLE_NODES + 1);
  const time = new Float64Array(TABLE_NODES + 1);
  const speed = (dT: number) => {
    const dP = L - dT;
    const g = Math.sqrt(dT / (dT + D));
    return E > 0 ? g * Math.sqrt(dP / (dP + E)) : g;
  };
  for (let k = 1; k <= TABLE_NODES; k++) {
    // 両端（速さが 0 に近づく所）に節点を集める
    dist[k] = (L * (1 - Math.cos((Math.PI * k) / TABLE_NODES))) / 2;
    const mid = (dist[k] + dist[k - 1]) / 2;
    time[k] = time[k - 1] + (dist[k] - dist[k - 1]) / Math.max(speed(mid), 1e-9);
  }
  return { dist, time, total: time[TABLE_NODES] };
}

/** 表を逆に引いて、T からの時間 t における T からの距離を返す */
function distanceAt(table: TimeTable, t: number): number {
  const { dist, time } = table;
  if (t <= 0) return 0;
  if (t >= table.total) return dist[TABLE_NODES];
  let lo = 0;
  let hi = TABLE_NODES;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (time[mid] <= t) lo = mid;
    else hi = mid;
  }
  const w = (t - time[lo]) / (time[hi] - time[lo] || 1);
  return dist[lo] + (dist[hi] - dist[lo]) * w;
}

interface Beat {
  /** 点 → 折り返し点 */
  out: Polyline;
  /** 折り返し点 → 次の点 */
  in: Polyline;
  outTable: TimeTable;
  inTable: TimeTable;
  /** 各区間の時間（秒） */
  tOut: number;
  tIn: number;
  /** 表の時間を実時間に直す係数。拍ごとに1つ（各拍の時間をそろえるため） */
  pace: number;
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
  private readonly beats: Beat[];

  constructor(settings: MotionSettings) {
    this.settings = settings;
    this.beatDuration = 60 / settings.tempo;
    this.measureDuration = this.beatDuration * settings.beats;

    const n = settings.beats;
    const vertical2 = settings.beats === 2 && !!settings.vertical2;
    const { P, T } = skeletonAt(settings.beats, settings.hardness, vertical2);
    const k = cornerSharpness(settings.hardness);

    // 各点での入る向き・出る向き
    const inDir: Vec2[] = [];
    const outDir: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const prevT = T[(i - 1 + n) % n];
      const smooth = norm(sub(T[i], prevT));
      const sharpIn = norm(sub(P[i], prevT));
      const sharpOut = norm(sub(T[i], P[i]));
      const kk = isAlwaysSharp(settings.beats, i, vertical2) ? 1 : k;
      inDir.push(blendDir(smooth, sharpIn, kk));
      outDir.push(blendDir(smooth, sharpOut, kk));
    }

    const halves = P.map((p, i) => {
      const next = P[(i + 1) % n];
      const toT = norm(sub(T[i], p));
      const fromT = norm(sub(next, T[i]));
      return {
        out: bezierPolyline(p, outDir[i], T[i], toT),
        in: bezierPolyline(T[i], fromT, next, inDir[(i + 1) % n]),
      };
    });

    const D = accelerationZone(settings.hardness);
    const E = sharpPointEasing(settings.hardness);
    const easeAt = (i: number) => (isAlwaysSharp(settings.beats, i % n, vertical2) ? E : 0);

    this.beats = halves.map((h, i) => {
      const outTable = buildTimeTable(h.out.length, D, easeAt(i));
      const inTable = buildTimeTable(h.in.length, D, easeAt(i + 1));
      // 点前の距離が違っても、拍の時間は同じにする
      const pace = this.beatDuration / (outTable.total + inTable.total);
      return { ...h, outTable, inTable, pace, tOut: outTable.total * pace, tIn: inTable.total * pace };
    });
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
    const b = this.beats[beat];
    const local = phase * this.beatDuration;
    if (local < b.tOut) {
      // 点から折り返し点へ：折り返し点までの残り時間で、折り返し点からの距離が決まる
      const d = distanceAt(b.outTable, (b.tOut - local) / b.pace);
      return pointAtArc(b.out, b.out.length - d);
    }
    const d = distanceAt(b.inTable, (local - b.tOut) / b.pace);
    return pointAtArc(b.in, d);
  }

  /** 各拍の折り返し点（頂点）に着く時刻（秒） */
  turnTimes(): number[] {
    return this.beats.map((b, i) => i * this.beatDuration + b.tOut);
  }

  /** 1小節分の図形（表示用の折れ線） */
  outline(): Vec3[] {
    return this.beats.flatMap((b) => [...b.out.points, ...b.in.points]);
  }

  /** 打点の位置 */
  ictusPositions(): Vec3[] {
    return this.beats.map((b) => b.out.points[0]);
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
      const p0 = wrap(i - 1);
      const p1 = wrap(i);
      const p2 = wrap(i + 1);
      speedFine[i] = Math.hypot(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]) / (2 * fineDt);
      accFine.push([
        (p2[0] - 2 * p1[0] + p0[0]) / fineDt ** 2,
        (p2[1] - 2 * p1[1] + p0[1]) / fineDt ** 2,
        (p2[2] - 2 * p1[2] + p0[2]) / fineDt ** 2,
      ]);
    }

    // ガウス平滑化（ベクトルのまま平滑化してから大きさを取る）
    const radius = Math.ceil((smoothingSec * 3) / fineDt);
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
