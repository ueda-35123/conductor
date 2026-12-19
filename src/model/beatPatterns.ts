/**
 * 拍子ごとの図形の骨格（『指揮法教程』の図解から読み取ったもの）。
 * docs/conducting-method.md を参照。
 *
 * 座標は指揮者から見た平面（原典の図解は鏡像なので左右はそのまま）。
 * 原点は基本位置（中央腹部）、x は指揮者の右が正、y は上が正。単位はおおよそメートル。
 *
 * どの運動も「拍 i の点 P[i] → 折り返し点 T[i] → 次の拍の点 P[i+1]」という同じ並びで、
 * 点と折り返し点の位置だけが運動によって変わる。
 */
export type Vec2 = readonly [number, number];

export type TimeSignature = 2 | 3 | 4;

export interface Skeleton {
  /** 各拍の点 */
  P: Vec2[];
  /** 拍 i の点のあとの折り返し点（頂点・第二の点） */
  T: Vec2[];
}

/**
 * 平均運動・柔らかいしゃくい（図解20〜22, 24〜26）。
 * 速さがほぼ一定でも各拍の時間がそろうよう、拍ごとの軌跡の長さが近くなるように点を置く。
 */
const HEIKIN: Record<TimeSignature, Skeleton> = {
  // 横の運動。浅い弧を左右に往復し、点は弧の真ん中を通過する
  2: {
    P: [[0, 0], [0, 0]],
    T: [[0.28, 0.07], [-0.28, 0.07]],
  },
  // 頂点 → 左の曲線を下りながら① → 左端 → 下の弧を右へ② → 右端 → 上りながら③ → 頂点
  3: {
    P: [[-0.14, 0.14], [0, 0], [0.14, 0.14]],
    T: [[-0.3, 0.08], [0.3, 0.08], [0, 0.32]],
  },
  // ①は真下へ下りて同じ経路を戻る。②左 → 下の弧を右へ③ → ④右 → 頂点
  4: {
    P: [[0, 0.02], [-0.15, 0.14], [0, 0], [0.15, 0.14]],
    T: [[0, 0.26], [-0.3, 0.08], [0.3, 0.08], [0, 0.32]],
  },
};

/** 硬いしゃくい（図解27〜29）：打法の図形を平たくし、点の角度を鈍角にしたもの */
const HARD_SHAKUI: Record<TimeSignature, Skeleton> = {
  2: {
    P: [[0, 0], [0, 0]],
    T: [[0.22, 0.12], [-0.22, 0.13]],
  },
  3: {
    P: [[-0.1, 0], [0, 0], [0.1, 0]],
    T: [[-0.3, 0.08], [0.3, 0.08], [0, 0.3]],
  },
  4: {
    P: [[0, 0], [-0.12, 0.01], [0, -0.01], [0.12, 0.01]],
    T: [[0, 0.2], [-0.32, 0.07], [0.32, 0.07], [0, 0.38]],
  },
};

/** 叩き（打法）（図解7・11・17） */
const TATAKI: Record<TimeSignature, Skeleton> = {
  // 横の運動：①左頭上から下りて叩き、右肩まで約半分上がる。②右肩から下りて叩き、左頭上へ
  2: {
    P: [[0, 0], [0, 0]],
    T: [[0.18, 0.22], [-0.2, 0.42]],
  },
  // ①左寄り・②中央・③右が水平に並ぶ。③の点後は中央頭上へ。①の点後は胸の高さまで
  // 点の角度は鋭角か直角（p.22）になるよう、左右の頂点は高く狭く取る
  3: {
    P: [[-0.14, 0], [0, 0], [0.14, 0]],
    T: [[-0.22, 0.26], [0.24, 0.26], [0, 0.42]],
  },
  // 三拍子に垂直な一拍を加えたもの。①は垂直に往復し胸の高さまで。④の点前は短い
  4: {
    P: [[0, 0], [-0.22, 0.02], [0, -0.02], [0.2, 0.02]],
    T: [[0, 0.2], [-0.24, 0.3], [0.25, 0.26], [0, 0.42]],
  },
};

/** 叩きの2拍子・上下の運動（図解7のA）：①頭上から叩いて胸まで、②胸から叩いて頭上まで */
const TATAKI_VERTICAL_2: Skeleton = {
  P: [[0, 0], [0, 0]],
  T: [[0, 0.2], [0, 0.42]],
};

/** 硬さの目盛り（0 = 平均運動、1 = 叩き） */
export const HARDNESS_SOFT_SHAKUI = 1 / 3;
export const HARDNESS_HARD_SHAKUI = 2 / 3;

const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const lerpSkeleton = (a: Skeleton, b: Skeleton, t: number): Skeleton => ({
  P: a.P.map((p, i) => lerp2(p, b.P[i], t)),
  T: a.T.map((p, i) => lerp2(p, b.T[i], t)),
});

/**
 * 硬さ h（0〜1）の図形の骨格。
 * 0〜1/3 は平均運動の図形のまま（柔らかいしゃくいは平均運動と同じ図形）。
 * 1/3〜2/3 で硬いしゃくいの図形へ、2/3〜1 で打法の図形へ移っていく。
 */
export function skeletonAt(beats: TimeSignature, hardness: number, vertical2 = false): Skeleton {
  if (beats === 2 && vertical2) return TATAKI_VERTICAL_2;
  const h = Math.min(Math.max(hardness, 0), 1);
  if (h <= HARDNESS_SOFT_SHAKUI) return HEIKIN[beats];
  if (h <= HARDNESS_HARD_SHAKUI) {
    const t = (h - HARDNESS_SOFT_SHAKUI) / (HARDNESS_HARD_SHAKUI - HARDNESS_SOFT_SHAKUI);
    return lerpSkeleton(HEIKIN[beats], HARD_SHAKUI[beats], t);
  }
  const t = (h - HARDNESS_HARD_SHAKUI) / (1 - HARDNESS_HARD_SHAKUI);
  return lerpSkeleton(HARD_SHAKUI[beats], TATAKI[beats], t);
}

/** 点で必ず鋭く折り返す拍か（4拍子の①と、上下の2拍子は常に鋭角） */
export function isAlwaysSharp(beats: TimeSignature, beatIndex: number, vertical2 = false): boolean {
  return (beats === 4 && beatIndex === 0) || (beats === 2 && vertical2);
}
