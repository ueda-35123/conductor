/**
 * 拍子ごとの図形（指揮者から見た右手の軌跡）。
 * 座標は「打点の高さ」を y=0 とした平面上の位置（メートル）。x は指揮者の右が正。
 */
export type Vec2 = readonly [number, number];

export type TimeSignature = 2 | 3 | 4;

export interface BeatPattern {
  beats: TimeSignature;
  /** 各拍の打点 */
  ictus: Vec2[];
  /** 拍 i の打点から拍 i+1 の打点までに通る点（跳ね返りの頂点など） */
  via: Vec2[][];
}

const PATTERNS: Record<TimeSignature, BeatPattern> = {
  2: {
    beats: 2,
    ictus: [
      [0.0, 0.0],
      [0.1, 0.03],
    ],
    via: [
      [[0.2, 0.17]],
      [[0.03, 0.36]],
    ],
  },
  3: {
    beats: 3,
    ictus: [
      [0.0, 0.0],
      [0.24, 0.02],
      [0.13, 0.07],
    ],
    via: [
      [[-0.05, 0.15]],
      [[0.29, 0.18]],
      [[0.02, 0.38]],
    ],
  },
  4: {
    beats: 4,
    ictus: [
      [0.0, 0.0],
      [-0.2, 0.03],
      [0.26, 0.02],
      [0.13, 0.07],
    ],
    via: [
      [[0.05, 0.15]],
      [[-0.25, 0.16]],
      [[0.31, 0.17]],
      [[0.02, 0.38]],
    ],
  },
};

export function getBeatPattern(beats: TimeSignature): BeatPattern {
  return PATTERNS[beats];
}
