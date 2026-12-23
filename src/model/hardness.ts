/**
 * 運動の「硬さ」（0 = 平均運動 … 1 = 叩き）と、それに応じた運動のパラメータ。
 * docs/conducting-method.md の「3つの運動の関係」を参照。
 */
import { HARDNESS_HARD_SHAKUI, HARDNESS_SOFT_SHAKUI } from './beatPatterns';

export type MotionName = 'heikin' | 'softShakui' | 'hardShakui' | 'tataki';

export const MOTION_LABELS: Record<MotionName, string> = {
  heikin: '平均運動',
  softShakui: '柔らかいしゃくい',
  hardShakui: '硬いしゃくい',
  tataki: '叩き',
};

export const MOTION_DESCRIPTIONS: Record<MotionName, string> = {
  heikin: 'ほぼ一定の速さで曲線を描く。点は動いている途中で通過し、端で折り返す。',
  softShakui: '平均運動と同じ図形で、点前で加速し点後で減速する。点で最も速い。',
  hardShakui: '打法と同じ図形で、点の角度が鈍角。加速と減速は打法と同じ。',
  tataki: '直線と鋭い角で動く。点に向かって加速し、点で折り返して頂点まで減速する。',
};

/** 目盛りの位置 */
export const MOTION_POSITIONS: Record<MotionName, number> = {
  heikin: 0,
  softShakui: HARDNESS_SOFT_SHAKUI,
  hardShakui: HARDNESS_HARD_SHAKUI,
  tataki: 1,
};

/** 運動の名前（柔らかい順） */
export const MOTION_ORDER: readonly MotionName[] = ['heikin', 'softShakui', 'hardShakui', 'tataki'];

/** 硬さに最も近い運動の名前 */
export function nearestMotion(hardness: number): MotionName {
  let best: MotionName = 'heikin';
  for (const name of MOTION_ORDER) {
    if (Math.abs(MOTION_POSITIONS[name] - hardness) < Math.abs(MOTION_POSITIONS[best] - hardness)) best = name;
  }
  return best;
}

/** 硬さの呼び名。目盛りちょうどなら運動の名前、間なら「〜に近い運動」 */
export function hardnessLabel(hardness: number): string {
  const name = nearestMotion(hardness);
  return Math.abs(MOTION_POSITIONS[name] - hardness) < 1e-6 ? MOTION_LABELS[name] : `${MOTION_LABELS[name]}に近い運動`;
}

const smoothstep = (x: number) => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * 点での曲がり方（0 = 曲線のまま通過、1 = 角で折り返す）。
 * 柔らかいしゃくいまでは曲線のまま、硬いしゃくいで角になる。角の鋭さは図形の骨格で決まる。
 */
export function cornerSharpness(hardness: number): number {
  return smoothstep((hardness - HARDNESS_SOFT_SHAKUI) / (HARDNESS_HARD_SHAKUI - HARDNESS_SOFT_SHAKUI));
}

/**
 * 速さの式 v = c·√(d / (d + D)) の D（メートル）。d は折り返し点からの距離。
 * 小さいほど平均運動（折り返しの直前直後だけ速さが落ちる）、大きいほど叩き（重力で落ちるように加速し続ける）。
 * 硬いしゃくいの時点で打法とほぼ同じ加速になる（原典：加速減速の方法は打法と全く同じ）。
 */
export function accelerationZone(hardness: number): number {
  const h = Math.min(Math.max(hardness, 0), 1);
  return Math.exp(Math.log(0.06) + (Math.log(10) - Math.log(0.06)) * h);
}

/**
 * 必ず垂直に折り返す点（4拍子の①など）の手前で減速する度合い（メートル）。
 * 叩きでは点で最速のまま折り返すので 0。柔らかいほど点の手前で速さを落として、滑らかに折り返す。
 */
export function sharpPointEasing(hardness: number): number {
  const h = Math.min(Math.max(hardness, 0), 1);
  return 0.05 * (1 - h) ** 2;
}
