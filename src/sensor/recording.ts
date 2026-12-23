/**
 * センサーの記録データ。ブラウザの API に依存しない部分だけを置く（テストしやすくするため）。
 */

export interface SensorSample {
  /** 記録開始からの時刻（秒） */
  t: number;
  /** 重力を除いた加速度（m/s²）。端末の座標系 */
  acc: [number, number, number];
  /** 重力を含む加速度（m/s²）。端末の座標系 */
  accG: [number, number, number];
  /** 角速度（度/秒）: alpha, beta, gamma */
  rot: [number, number, number];
  /** 端末の向き（度）: alpha, beta, gamma。取れない端末では null */
  ori: [number, number, number] | null;
}

export interface Recording {
  version: 1;
  createdAt: string;
  userAgent: string;
  /** センサーの更新間隔の公称値（ミリ秒） */
  intervalMs: number | null;
  samples: SensorSample[];
}

/**
 * 記録の始めに、構えて止まっている時間（秒）。計測では「一瞬止めてから振り始める」よう案内している。
 * 向きの基準（重力の向きと前の向き）を決めるのに使い、打点の検出ではこの間に打点を置かない
 */
export const STILL_LEAD_SEC = 0.3;

export const magnitude = (v: readonly [number, number, number]) => Math.hypot(v[0], v[1], v[2]);

/**
 * 重力を除いた加速度が取れない端末向けに、重力込みの加速度から重力を取り除く。
 * ゆっくり変わる成分（重力）を指数移動平均で求めて差し引く。
 */
export class GravityFilter {
  private gravity: [number, number, number] | null = null;

  /** @param timeConstant 重力を追いかける時定数（秒） */
  constructor(private readonly timeConstant = 0.4) {}

  apply(accG: readonly [number, number, number], dt: number): [number, number, number] {
    if (!this.gravity) {
      this.gravity = [accG[0], accG[1], accG[2]];
    } else {
      const k = Math.min(dt / (this.timeConstant + dt), 1);
      for (let i = 0; i < 3; i++) this.gravity[i] += (accG[i] - this.gravity[i]) * k;
    }
    return [accG[0] - this.gravity[0], accG[1] - this.gravity[1], accG[2] - this.gravity[2]];
  }
}

/** 記録の統計（実機でのセンサーの様子を確かめるため） */
export function summarize(samples: SensorSample[]) {
  if (samples.length < 2) return { duration: 0, rateHz: 0, maxAccel: 0 };
  const duration = samples[samples.length - 1].t - samples[0].t;
  let maxAccel = 0;
  for (const s of samples) maxAccel = Math.max(maxAccel, magnitude(s.acc));
  return { duration, rateHz: (samples.length - 1) / Math.max(duration, 1e-9), maxAccel };
}

/** 一覧に出す、記録の要約 */
export interface RecordingSummary {
  createdAt: string;
  /** 記録の長さ（秒） */
  duration: number;
  sampleCount: number;
  rateHz: number;
  maxAccel: number;
}

export function summarizeRecording(rec: Recording): RecordingSummary {
  const { duration, rateHz, maxAccel } = summarize(rec.samples);
  return { createdAt: rec.createdAt, duration, sampleCount: rec.samples.length, rateHz, maxAccel };
}

/** 書き出すファイルの名前（日時から作る。ファイル名に使えない記号は置き換える） */
export function recordingFileName(rec: Recording): string {
  return `conductor-${rec.createdAt.replace(/[:.]/g, '-')}.json`;
}

const isVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/**
 * 書き出した JSON から記録を読み込む。形が違えば、理由を書いたエラーを投げる。
 */
export function parseRecording(text: string): Recording {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('JSON として読めません。');
  }
  const r = data as Partial<Recording> | null;
  if (!r || typeof r !== 'object') throw new Error('記録の形式ではありません。');
  if (r.version !== 1) throw new Error('対応していない形式の版です。');
  if (typeof r.createdAt !== 'string' || Number.isNaN(Date.parse(r.createdAt))) {
    throw new Error('記録の日時がありません。');
  }
  if (!Array.isArray(r.samples) || r.samples.length < 2) throw new Error('センサーの値がありません。');
  r.samples.forEach((s, i) => {
    const ok =
      s &&
      typeof s.t === 'number' &&
      Number.isFinite(s.t) &&
      isVec3(s.acc) &&
      isVec3(s.accG) &&
      isVec3(s.rot) &&
      (s.ori === null || isVec3(s.ori));
    if (!ok) throw new Error(`${i + 1} 番目のセンサーの値の形が正しくありません。`);
    if (i > 0 && s.t < r.samples![i - 1].t) throw new Error('時刻が順に並んでいません。');
  });
  return {
    version: 1,
    createdAt: r.createdAt,
    userAgent: typeof r.userAgent === 'string' ? r.userAgent : '',
    intervalMs: typeof r.intervalMs === 'number' ? r.intervalMs : null,
    samples: r.samples,
  };
}
