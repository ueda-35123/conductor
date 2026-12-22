/**
 * 計測モード: スマホのセンサーで加速度を記録し、波形を表示する。
 */
import {
  DeviceSensors,
  needsPermission,
  requestPermission,
  sensorAvailability,
} from '../sensor/deviceSensors';
import { keepScreenOn, startCue, stopCue, tickCue, unlockAudio } from '../sensor/cues';
import { magnitude, summarize, type Recording, type SensorSample } from '../sensor/recording';
import { TimeSeriesGraph } from '../ui/timeSeriesGraph';
import { createSegmented } from '../ui/controls';

type Phase = 'unavailable' | 'permission' | 'ready' | 'countdown' | 'recording' | 'done';

/** 計測中の波形で表示する長さ（秒） */
const LIVE_WINDOW = 5;
const COUNTDOWN = 3;
/** 記録の上限（秒）。メモリを使いすぎないため */
const MAX_DURATION = 120;

export function initMeasureMode(root: HTMLElement) {
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const status = $('.measure-status');
  const mainButton = $<HTMLButtonElement>('.measure-main-button');
  const stats = $('.measure-stats');
  const exportButton = $<HTMLButtonElement>('.measure-export');
  const graph = new TimeSeriesGraph($('.measure-graph'));
  const color = getComputedStyle(document.documentElement).getPropertyValue('--measure-color').trim();

  const sensors = new DeviceSensors();
  let phase: Phase = 'ready';
  let samples: SensorSample[] = [];
  let autoStopSec: number | null = 15;
  let countdownTimer: number | undefined;
  let lastRecording: Recording | null = null;

  createSegmented(
    $('.measure-duration'),
    '記録時間',
    [
      { value: 15 as number | null, label: '15秒' },
      { value: 30, label: '30秒' },
      { value: null, label: '手動で停止' },
    ],
    autoStopSec,
    (v) => {
      autoStopSec = v;
    },
  );

  function setPhase(next: Phase, message?: string) {
    phase = next;
    root.dataset.phase = next;
    const labels: Record<Phase, string> = {
      unavailable: 'センサーを使えません',
      permission: 'センサーを有効にする',
      ready: '開始',
      countdown: 'やめる',
      recording: '停止',
      done: 'もう一度計測する',
    };
    mainButton.textContent = labels[next];
    mainButton.disabled = next === 'unavailable';
    exportButton.hidden = next !== 'done';
    if (message !== undefined) status.textContent = message;
  }

  function drawLive() {
    const end = samples.length ? samples[samples.length - 1].t : 0;
    const start = Math.max(0, end - LIVE_WINDOW);
    let i = samples.length;
    while (i > 0 && samples[i - 1].t >= start) i--;
    const recent = samples.slice(i);
    showSamples(recent, start, LIVE_WINDOW);
  }

  function showSamples(list: SensorSample[], start: number, duration: number) {
    const value = list.map((s) => magnitude(s.acc));
    graph.setData({ time: list.map((s) => s.t), value, duration, start, marks: [] }, color, '計測したこぶし（スマホ）の加速度の大きさ');
    // 小さな揺れで縦軸が大きく変わらないよう、最低でも 20 m/s² まで表示する
    graph.setYMax(Math.max(20, ...value));
    graph.setCursor(null);
  }

  function updateStats() {
    const { duration, rateHz, maxAccel } = summarize(samples);
    stats.textContent = samples.length
      ? `${duration.toFixed(1)} 秒 ・ ${samples.length} 点 ・ 約 ${Math.round(rateHz)} Hz ・ 最大 ${maxAccel.toFixed(1)} m/s²`
      : '';
  }

  let rafId = 0;
  function liveLoop() {
    if (phase !== 'recording') return;
    drawLive();
    updateStats();
    const elapsed = samples.length ? samples[samples.length - 1].t : 0;
    if (!sensors.receivedAny && performance.now() - recordingStartedAt > 1500) {
      stopRecording(false);
      setPhase('ready', 'センサーから値が届きません。この端末やブラウザではセンサーを使えない可能性があります。');
      return;
    }
    if ((autoStopSec !== null && elapsed >= autoStopSec) || elapsed >= MAX_DURATION) {
      stopRecording(true);
      return;
    }
    status.textContent = `記録中… ${elapsed.toFixed(1)} 秒`;
    rafId = requestAnimationFrame(liveLoop);
  }

  let recordingStartedAt = 0;
  function startRecording() {
    samples = [];
    recordingStartedAt = performance.now();
    sensors.start((s) => samples.push(s));
    startCue();
    setPhase('recording', '記録中…');
    rafId = requestAnimationFrame(liveLoop);
  }

  function stopRecording(finished: boolean) {
    cancelAnimationFrame(rafId);
    sensors.stop();
    void keepScreenOn(false);
    if (!finished) return;
    stopCue();
    lastRecording = {
      version: 1,
      createdAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      intervalMs: sensors.intervalMs,
      samples,
    };
    const duration = samples.length ? samples[samples.length - 1].t : 0;
    showSamples(samples, 0, Math.max(duration, 1));
    updateStats();
    setPhase('done', '記録が終わりました。波形を指でなぞると値を確認できます。');
  }

  function startCountdown() {
    unlockAudio();
    void keepScreenOn(true);
    let remaining = COUNTDOWN;
    setPhase('countdown', `${remaining} 秒後に記録を始めます。スマホを握って構えてください。`);
    tickCue();
    countdownTimer = window.setInterval(() => {
      remaining--;
      if (remaining > 0) {
        status.textContent = `${remaining} 秒後に記録を始めます。スマホを握って構えてください。`;
        tickCue();
      } else {
        window.clearInterval(countdownTimer);
        startRecording();
      }
    }, 1000);
  }

  mainButton.addEventListener('click', async () => {
    switch (phase) {
      case 'permission': {
        const ok = await requestPermission().catch(() => false);
        if (ok) setPhase('ready', '準備ができました。「開始」を押してください。');
        else setPhase('permission', 'センサーの利用が許可されませんでした。もう一度押して「許可」を選んでください。');
        break;
      }
      case 'ready':
      case 'done':
        startCountdown();
        break;
      case 'countdown':
        window.clearInterval(countdownTimer);
        void keepScreenOn(false);
        setPhase('ready', '取りやめました。');
        break;
      case 'recording':
        stopRecording(true);
        break;
    }
  });

  exportButton.addEventListener('click', () => {
    if (!lastRecording) return;
    const blob = new Blob([JSON.stringify(lastRecording)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `conductor-${lastRecording.createdAt.replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // 初期状態
  const availability = sensorAvailability();
  if (availability === 'insecure') {
    setPhase('unavailable', 'センサーは HTTPS で開いたページでしか使えません。公開版の URL から開いてください。');
  } else if (availability === 'unsupported') {
    setPhase('unavailable', 'このブラウザはモーションセンサーに対応していません。');
  } else if (needsPermission()) {
    setPhase('permission', 'まず「センサーを有効にする」を押して、動きと方向へのアクセスを許可してください。');
  } else {
    setPhase('ready', 'スマホを指揮棒のように握って振ります。「開始」を押すと3秒後に高い音が鳴り、記録が始まります。');
  }
  showSamples([], 0, LIVE_WINDOW);

  return {
    setActive(on: boolean) {
      if (on) graph.draw();
      else if (phase === 'recording') stopRecording(true);
      else if (phase === 'countdown') {
        window.clearInterval(countdownTimer);
        void keepScreenOn(false);
        setPhase('ready', '取りやめました。');
      }
    },
  };
}
