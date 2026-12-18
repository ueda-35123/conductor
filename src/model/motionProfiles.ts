/**
 * 3つの運動の「1拍の中での速さの付け方」。
 * 1拍の経過割合 τ (0〜1) に対し、軌跡上の進んだ割合 s (0〜1) を返す。
 */
export type MotionType = 'tataki' | 'heikin' | 'shakui';

export const MOTION_LABELS: Record<MotionType, string> = {
  tataki: '叩き',
  heikin: '平均運動',
  shakui: 'しゃくい',
};

export const MOTION_DESCRIPTIONS: Record<MotionType, string> = {
  tataki: '打点に向かって加速し、打点で瞬間的に跳ね返る。頂点では遅くなる。',
  heikin: '加速も減速もせず、一定の速さで動き続ける。',
  shakui: '打点の付近では遅く、打点の直後に急加速してすくい上げる。',
};

export interface MotionProfile {
  type: MotionType;
  /** 打点で軌跡が折れ返る（跳ね返る）か。false なら打点をなめらかに通過する */
  bounceAtIctus: boolean;
  /** 跳ね返りの頂点の高さの倍率 */
  reboundScale: number;
  /** 相対的な速さ v(τ)。正規化は内部で行う */
  speed: (tau: number) => number;
}

const smoothBump = (x: number) => Math.sin((Math.PI / 2) * Math.min(Math.max(x, 0), 1)) ** 2;

export const PROFILES: Record<MotionType, MotionProfile> = {
  tataki: {
    type: 'tataki',
    bounceAtIctus: true,
    reboundScale: 1.0,
    // 打点で最速、跳ね返りの頂点（τ≈0.45）でほぼ止まる。落下側のほうが鋭い。
    speed: (tau) => {
      const top = 0.45;
      if (tau < top) return 0.04 + 0.75 * ((top - tau) / top) ** 1.6;
      return 0.04 + ((tau - top) / (1 - top)) ** 1.8;
    },
  },
  heikin: {
    type: 'heikin',
    bounceAtIctus: false,
    reboundScale: 0.75,
    speed: () => 1,
  },
  shakui: {
    type: 'shakui',
    bounceAtIctus: false,
    reboundScale: 1.0,
    // 打点付近は遅く、打点直後（τ≈0.15）に速さの山。頂点に向けて早めに減速し、次の打点へは静かに入る。
    speed: (tau) => {
      const peak = 0.15;
      const v = tau < peak ? smoothBump(tau / peak) : (1 - (tau - peak) / (1 - peak)) ** 2.5;
      return 0.03 + v;
    },
  },
};

const TABLE_SIZE = 512;
const tableCache = new Map<MotionType, Float64Array>();

/** s(τ) の累積テーブル（速さを積分して正規化） */
function progressTable(type: MotionType): Float64Array {
  const cached = tableCache.get(type);
  if (cached) return cached;
  const { speed } = PROFILES[type];
  const table = new Float64Array(TABLE_SIZE + 1);
  for (let i = 1; i <= TABLE_SIZE; i++) {
    const a = (i - 1) / TABLE_SIZE;
    const b = i / TABLE_SIZE;
    // シンプソン則で区間積分
    table[i] = table[i - 1] + ((b - a) / 6) * (speed(a) + 4 * speed((a + b) / 2) + speed(b));
  }
  const total = table[TABLE_SIZE];
  for (let i = 0; i <= TABLE_SIZE; i++) table[i] /= total;
  tableCache.set(type, table);
  return table;
}

/** 1拍の経過割合 τ に対する軌跡上の進み s */
export function progress(type: MotionType, tau: number): number {
  const t = Math.min(Math.max(tau, 0), 1) * TABLE_SIZE;
  const i = Math.min(Math.floor(t), TABLE_SIZE - 1);
  const f = t - i;
  const table = progressTable(type);
  return table[i] + (table[i + 1] - table[i]) * f;
}
