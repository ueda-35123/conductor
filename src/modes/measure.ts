/**
 * 計測モード: スマホのセンサーで加速度を記録し、波形を表示する。記録は端末内に保存し、一覧から選んで見直す。
 */
import {
  DeviceSensors,
  needsPermission,
  requestPermission,
  sensorAvailability,
} from '../sensor/deviceSensors';
import { keepScreenOn, startCue, stopCue, tickCue, unlockAudio } from '../sensor/cues';
import {
  magnitude,
  parseRecording,
  recordingFileName,
  summarize,
  type Recording,
  type SensorSample,
} from '../sensor/recording';
import {
  deleteRecording,
  listRecordings,
  loadRecording,
  saveRecording,
  type StoredSummary,
} from '../storage/recordingStore';
import { TimeSeriesGraph } from '../ui/timeSeriesGraph';
import { initPlayback } from './playback';
import { createSegmented } from '../ui/controls';

type Phase = 'unavailable' | 'permission' | 'ready' | 'countdown' | 'recording' | 'done';

/** 計測中の波形で表示する長さ（秒） */
const LIVE_WINDOW = 5;
const COUNTDOWN = 3;
/** 記録の上限（秒）。メモリを使いすぎないため */
const MAX_DURATION = 120;

/** 持ち方と始め方の案内（向きの推定は、画面が上・上端が前の持ち方と、始めに止まっていることが前提） */
const READY_MESSAGE =
  'スマホの画面を上に、上端を指揮棒の先の向きにして下半分を握ります。「開始」を押すと3秒後に高い音が鳴り、記録が始まります。音のあと一瞬止めてから振り始めてください。';
const countdownMessage = (remaining: number) =>
  `${remaining} 秒後に記録を始めます。基本の位置で構えてください。音のあと一瞬止めてから振り始めます。`;

export function initMeasureMode(root: HTMLElement) {
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const status = $('.measure-status');
  const mainButton = $<HTMLButtonElement>('.measure-main-button');
  const stats = $('.measure-stats');
  const graph = new TimeSeriesGraph($('.measure-graph'));
  const color = getComputedStyle(document.documentElement).getPropertyValue('--measure-color').trim();

  const sensors = new DeviceSensors();
  let phase: Phase = 'ready';
  let samples: SensorSample[] = [];
  let autoStopSec: number | null = 15;
  let countdownTimer: number | undefined;
  /** グラフに表示している保存済みの記録 */
  let shownId: number | null = null;
  /** グラフに表示している記録（3D で見直すため） */
  let shownRecording: Recording | null = null;
  const viewButton = $<HTMLButtonElement>('.measure-view');

  // 記録の再生画面。開いている間は計測の画面を隠す
  let tabActive = false;
  let playbackOpen = false;
  const playback = initPlayback(() => {
    playbackOpen = false;
    applyVisibility();
  });
  function applyVisibility() {
    root.hidden = !tabActive || playbackOpen;
    playback.setActive(tabActive && playbackOpen);
    if (tabActive && !playbackOpen) graph.draw();
  }
  function openPlayback(rec: Recording, title: string) {
    playback.open(rec, title);
    playbackOpen = true;
    applyVisibility();
  }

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
    // 始めは構えた向きを測るので、止まっていてもらう
    status.textContent =
      elapsed < 0.5 ? '記録中…（一瞬止めてから振り始めてください）' : `記録中… ${elapsed.toFixed(1)} 秒`;
    rafId = requestAnimationFrame(liveLoop);
  }

  let recordingStartedAt = 0;
  function startRecording() {
    samples = [];
    shownId = null;
    shownRecording = null;
    viewButton.hidden = true;
    recordingStartedAt = performance.now();
    sensors.start((s) => samples.push(s));
    startCue();
    setPhase('recording', '記録中…（一瞬止めてから振り始めてください）');
    rafId = requestAnimationFrame(liveLoop);
  }

  function stopRecording(finished: boolean) {
    cancelAnimationFrame(rafId);
    sensors.stop();
    void keepScreenOn(false);
    if (!finished) return;
    stopCue();
    const recording: Recording = {
      version: 1,
      createdAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      intervalMs: sensors.intervalMs,
      samples,
    };
    showRecording(recording);
    setPhase('done', '記録が終わりました。波形を指でなぞると値を確認できます。');
    void store(recording, '記録が終わり、端末に保存しました。波形を指でなぞると値を確認できます。');
  }

  /** 記録の波形と統計をグラフに出す */
  function showRecording(rec: Recording) {
    shownRecording = rec;
    viewButton.hidden = false;
    samples = rec.samples;
    const start = samples.length ? samples[0].t : 0;
    const duration = samples.length ? samples[samples.length - 1].t - start : 0;
    showSamples(samples, start, Math.max(duration, 1));
    updateStats();
  }

  /** 記録を保存して一覧に加え、表示中にする */
  async function store(rec: Recording, message: string) {
    try {
      const saved = await saveRecording(rec);
      shownId = saved.id;
      status.textContent = message;
    } catch {
      status.textContent = '記録を端末に保存できませんでした（空き容量やブラウザの設定を確かめてください）。';
    }
    await refreshList();
  }

  // ---- 保存した記録の一覧 ----
  const list = $('.recordings-list');
  const empty = $('.recordings-empty');
  const fileInput = $<HTMLInputElement>('.recordings-file');

  const formatDate = (iso: string) => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  async function refreshList() {
    let items: StoredSummary[];
    try {
      items = await listRecordings();
    } catch {
      empty.hidden = false;
      empty.textContent = 'このブラウザでは記録を保存できません。';
      list.replaceChildren();
      return;
    }
    empty.hidden = items.length > 0;
    list.replaceChildren(...items.map(renderItem));
  }

  function renderItem(item: StoredSummary): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'recording-item';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'recording-open';
    open.setAttribute('aria-current', String(item.id === shownId));
    const date = document.createElement('span');
    date.className = 'recording-date';
    date.textContent = formatDate(item.createdAt);
    const meta = document.createElement('span');
    meta.className = 'recording-meta';
    meta.textContent = `${item.duration.toFixed(1)} 秒 ・ 最大 ${item.maxAccel.toFixed(1)} m/s²`;
    open.append(date, meta);
    open.setAttribute('aria-label', `${date.textContent} の記録を 3D で再生`);
    open.addEventListener('click', () => void show(item));

    const exportButton = document.createElement('button');
    exportButton.type = 'button';
    exportButton.textContent = '書き出す';
    exportButton.setAttribute('aria-label', `${date.textContent} の記録を JSON で書き出す`);
    exportButton.addEventListener('click', () => void exportItem(item));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '削除';
    remove.setAttribute('aria-label', `${date.textContent} の記録を削除`);
    remove.addEventListener('click', () => void removeItem(item, date.textContent!));

    li.append(open, exportButton, remove);
    return li;
  }

  async function show(item: StoredSummary) {
    const rec = await loadRecording(item.id);
    if (!rec) return;
    shownId = item.id;
    showRecording(rec);
    if (phase === 'done') setPhase('ready');
    status.textContent = `${formatDate(item.createdAt)} の記録を表示しています。`;
    await refreshList();
    openPlayback(rec, formatDate(item.createdAt));
  }

  viewButton.addEventListener('click', () => {
    if (shownRecording) openPlayback(shownRecording, formatDate(shownRecording.createdAt));
  });

  async function exportItem(item: StoredSummary) {
    const rec = await loadRecording(item.id);
    if (!rec) return;
    const blob = new Blob([JSON.stringify(rec)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = recordingFileName(rec);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function removeItem(item: StoredSummary, label: string) {
    if (!window.confirm(`${label} の記録を削除しますか？元に戻せません。`)) return;
    await deleteRecording(item.id);
    if (shownId === item.id) {
      shownId = null;
      shownRecording = null;
      viewButton.hidden = true;
      samples = [];
      showSamples([], 0, LIVE_WINDOW);
  void refreshList();
      updateStats();
    }
    await refreshList();
  }

  // 書き出した記録を読み込む（PC で実機の記録を確かめるため）
  $('.recordings-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    let rec: Recording;
    try {
      rec = parseRecording(await file.text());
    } catch (e) {
      status.textContent = `読み込めませんでした：${(e as Error).message}`;
      return;
    }
    showRecording(rec);
    if (phase === 'done') setPhase('ready');
    await store(rec, `${formatDate(rec.createdAt)} の記録を読み込み、端末に保存しました。`);
  });

  function startCountdown() {
    unlockAudio();
    void keepScreenOn(true);
    let remaining = COUNTDOWN;
    setPhase('countdown', countdownMessage(remaining));
    tickCue();
    countdownTimer = window.setInterval(() => {
      remaining--;
      if (remaining > 0) {
        status.textContent = countdownMessage(remaining);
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
        if (ok) setPhase('ready', `準備ができました。${READY_MESSAGE}`);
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

  // 初期状態
  const availability = sensorAvailability();
  if (availability === 'insecure') {
    setPhase('unavailable', 'センサーは HTTPS で開いたページでしか使えません。公開版の URL から開いてください。');
  } else if (availability === 'unsupported') {
    setPhase('unavailable', 'このブラウザはモーションセンサーに対応していません。');
  } else if (needsPermission()) {
    setPhase('permission', 'まず「センサーを有効にする」を押して、動きと方向へのアクセスを許可してください。');
  } else {
    setPhase('ready', READY_MESSAGE);
  }
  showSamples([], 0, LIVE_WINDOW);
  void refreshList();

  return {
    setActive(on: boolean) {
      tabActive = on;
      applyVisibility();
      if (on) return;
      if (phase === 'recording') stopRecording(true);
      else if (phase === 'countdown') {
        window.clearInterval(countdownTimer);
        void keepScreenOn(false);
        setPhase('ready', '取りやめました。');
      }
    },
  };
}
