/**
 * 計測の開始・終了を知らせる合図（音と振動）と、計測中に画面を消さないための処理。
 */
let audio: AudioContext | null = null;

/** ボタンを押した時点で呼んで音を鳴らせる状態にする（iPhone の制約） */
export function unlockAudio() {
  audio ??= new AudioContext();
  if (audio.state === 'suspended') void audio.resume();
}

export function beep(frequency: number, durationSec = 0.12, when = 0) {
  if (!audio) return;
  const start = audio.currentTime + when;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.4, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
  osc.connect(gain).connect(audio.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

export const vibrate = (pattern: number | number[]) => navigator.vibrate?.(pattern);

/** 開始の合図: 高い音 */
export function startCue() {
  beep(1320, 0.25);
  vibrate(200);
}

/** 終了の合図: 低い音を2回 */
export function stopCue() {
  beep(660, 0.15);
  beep(660, 0.15, 0.22);
  vibrate([100, 80, 100]);
}

/** カウントダウンの音 */
export function tickCue() {
  beep(880, 0.08);
  vibrate(40);
}

let wakeLock: WakeLockSentinel | null = null;

export async function keepScreenOn(on: boolean) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    // 画面を点けたままにできなくても計測は続ける
  }
}
