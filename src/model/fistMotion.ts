/**
 * お手本の運動での「こぶしの加速度」。スマホを握って計測した加速度と同じ量にして比べるためのもの。
 * こぶしの位置は腕のモデル（model/arm.ts）で求める。重力は含まない（スマホの「重力を除いた加速度」と同じ）。
 */
import { solveArm } from './arm';
import { accelerationSeries, samplePath, type Series } from './periodicSignal';
import type { ConductingMotion, Vec3 } from './trajectory';

/** こぶしの位置を求める刻み（秒） */
const FINE_DT = 0.002;
/**
 * なめらかにする幅（ガウス関数の標準偏差、秒）。
 * モデルの打点は理想的な鋭い角なので、スマホのセンサーで測れる程度にならす。
 * iPhone で叩きを振った記録と、打点の山の鋭さ（山 ÷ 拍の平均）と大きさがそろう値（2026-12-23 確認）。
 */
export const FIST_SMOOTHING_SEC = 0.03;

/** 1小節分のこぶしの加速度の大きさ（m/s²）。小節の終わりは始めにつながる */
export function sampleFistAcceleration(
  motion: ConductingMotion,
  rate = 200,
  smoothingSec = FIST_SMOOTHING_SEC,
): Series {
  const grip = (t: number) => solveArm(motion.positionAt(t)).grip.toArray() as Vec3;
  return accelerationSeries(samplePath(grip, motion.measureDuration, FINE_DT), rate, smoothingSec);
}
