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
