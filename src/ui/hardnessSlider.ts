/**
 * 運動の硬さのスライダー（平均運動 → 柔らかいしゃくい → 硬いしゃくい → 叩き を無段階に）。
 * 目盛りの運動の名前を押すと、その位置に移る。お手本の画面と再生画面で使う。
 */
import { hardnessLabel, MOTION_LABELS, MOTION_ORDER, MOTION_POSITIONS, nearestMotion } from '../model/hardness';
import { createScaleSlider } from './controls';

/** スライダーの細かさ（目盛りの名前の位置 1/3, 2/3 にぴったり止まるよう 3 の倍数） */
const HARDNESS_STEPS = 60;

export function createHardnessSlider(container: HTMLElement, label: string, onInput: (hardness: number) => void) {
  const slider = createScaleSlider(
    container,
    label,
    HARDNESS_STEPS,
    // 「柔らかいしゃくい」などは2行にして幅を抑える
    MOTION_ORDER.map((m) => ({ position: MOTION_POSITIONS[m], html: MOTION_LABELS[m].replace('しゃくい', '<br>しゃくい') })),
    onInput,
  );
  return {
    /** 硬さを表示に反映する（つまみの位置、読み上げの説明、強調する目盛り） */
    set(hardness: number) {
      slider.set(hardness, hardnessLabel(hardness), MOTION_ORDER.indexOf(nearestMotion(hardness)));
    },
  };
}
