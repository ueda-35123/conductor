/**
 * 記録の再生画面：記録から作った腕の動きを、お手本と同じ2視点の 3D で再生する。
 * 計測タブの中の画面で、一覧から開き、「一覧へ」で戻る。
 */
import { analyzeBeats, recordingSignals } from '../analysis/beats';
import { demoBeatTemplate, judgeBeats, overlayOnBeats, type BeatJudgement } from '../analysis/classify';
import { MOTION_LABELS, nearestMotion, type MotionName } from '../model/hardness';
import { RecordedMotion } from '../model/recordedMotion';
import { ConductingMotion } from '../model/trajectory';
import { magnitude, type Recording } from '../sensor/recording';
import { recordedSource, StageView } from '../scene/views';
import { createSegmented, createToggles } from '../ui/controls';
import { BottomSheet } from '../ui/sheet';
import { TimeSeriesGraph } from '../ui/timeSeriesGraph';

const SPEEDS = [0.25, 0.5, 1];
/**
 * 軌跡が最も太くなる速さの基準。記録のテンポは分からないので、
 * お手本の叩き（4拍子・♩=72）の最高速度に固定して、記録どうしを同じ目盛りで比べられるようにする
 */
const REFERENCE = { beats: 4, hardness: 1, tempo: 72 } as const;
/** 「拍の近く」でグラフに映す拍の数 */
const NEAR_BEATS = 4;
const MOTION_ORDER: MotionName[] = ['heikin', 'softShakui', 'hardShakui', 'tataki'];

/** '#rrggbb' に不透明度を付ける */
function withAlpha(hex: string, alpha: number): string {
  const v = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha.toFixed(3)})`;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export function initPlayback(onBack: () => void) {
  const $ = (id: string) => document.getElementById(id)!;
  const root = $('playback-mode');
  // 記録は軌跡も波形も計測の色にして、お手本（運動の色）と見分けられるようにする
  const color = getComputedStyle(document.documentElement).getPropertyValue('--measure-color').trim();
  // 判定とお手本は運動の色
  const motionColor = getComputedStyle(document.documentElement).getPropertyValue('--motion-color').trim();
  const stage = new StageView($('pb-stage'), $('pb-view-conductor'), $('pb-view-front'));
  const graph = new TimeSeriesGraph($('pb-graph'));
  const timeLabel = $('pb-time');
  const judgeLabel = $('pb-judge');
  const legend = $('pb-legend');
  const referenceSpeed = Math.max(...new ConductingMotion(REFERENCE).sampleSpeed().value);

  const state = { time: 0, playing: false, speed: 1, duration: 0, graphRange: 'near' as 'near' | 'all', overlay: true };
  let motion: RecordedMotion | null = null;
  /** 打点と拍ごとの判定 */
  let period = 1;
  let judged: BeatJudgement[] = [];
  /** 重ねるお手本の運動（判定の中央値に最も近いもの） */
  let compareMotion: MotionName = 'heikin';
  let overlay: { time: Float64Array; value: Float64Array } | null = null;
  let active = false;

  // ---- 操作 ----
  const controls = $('pb-controls');
  const row = () => {
    const r = document.createElement('div');
    r.className = 'row';
    controls.append(r);
    return r;
  };

  // 再生位置
  const seekWrap = document.createElement('label');
  seekWrap.className = 'slider';
  const seekHead = document.createElement('span');
  seekHead.className = 'slider-head';
  seekHead.textContent = '再生位置';
  const seek = document.createElement('input');
  seek.type = 'range';
  seek.min = '0';
  seek.step = '0.01';
  seek.addEventListener('input', () => {
    state.time = Number(seek.value);
    state.playing = false;
    updatePlayLabel();
  });
  seekWrap.append(seekHead, seek);
  row().append(seekWrap);

  createSegmented(
    row(),
    '再生速度',
    SPEEDS.map((v) => ({ value: v, label: v === 1 ? '等速' : `${v}倍` })),
    state.speed,
    (v) => {
      state.speed = v;
    },
  );

  createSegmented(
    row(),
    'グラフの範囲',
    [
      { value: 'near' as const, label: `再生位置の近く（${NEAR_BEATS}拍）` },
      { value: 'all' as const, label: '全体' },
    ],
    state.graphRange,
    (v) => {
      state.graphRange = v;
      if (v === 'all') graph.setView(null);
    },
  );

  createToggles(row(), 'グラフの表示', [{ key: 'overlay', label: 'お手本を重ねる' }], { overlay: state.overlay }, (_, on) => {
    state.overlay = on;
    applyOverlay();
  });

  /** 重ねるお手本と凡例を表示に反映する */
  function applyOverlay() {
    const show = state.overlay && overlay !== null && overlay.time.length > 0;
    graph.setOverlay(show ? { ...overlay!, color: motionColor } : null);
    const item = (c: string, text: string) => {
      const span = document.createElement('span');
      const swatch = document.createElement('i');
      swatch.style.background = c;
      span.append(swatch, text);
      return span;
    };
    legend.replaceChildren(
      ...(show ? [item(color, '記録'), item(motionColor, `お手本：${MOTION_LABELS[compareMotion]}（♩=${Math.round(60 / period)}）`)] : []),
    );
  }

  /** 時刻 t を含む拍の判定（打点を中心とした1拍の範囲） */
  function judgementAt(t: number): BeatJudgement | null {
    let found: BeatJudgement | null = null;
    for (const j of judged) {
      if (j.time - period / 2 <= t) found = j;
      else break;
    }
    return found && t <= found.time + period / 2 ? found : null;
  }

  const playButton = document.createElement('button');
  playButton.type = 'button';
  playButton.className = 'play-button';
  const sidePlay = $('pb-side-play');
  const updatePlayLabel = () => {
    playButton.textContent = state.playing ? '❚❚ 一時停止' : '▶ 再生';
    sidePlay.textContent = playButton.textContent;
  };
  const togglePlay = () => {
    // 終わりまで再生したあとは、始めから
    if (!state.playing && state.time >= state.duration) state.time = 0;
    state.playing = !state.playing;
    updatePlayLabel();
  };
  playButton.addEventListener('click', togglePlay);
  sidePlay.addEventListener('click', togglePlay);
  $('pb-bar-actions').append(playButton);
  updatePlayLabel();

  $('pb-back').addEventListener('click', () => {
    state.playing = false;
    onBack();
  });

  const sheet = new BottomSheet(
    $('pb-sheet'),
    $('pb-sheet-handle') as HTMLButtonElement,
    $('pb-sheet-peek'),
    $('pb-sheet-body'),
    root,
    (open) => {
      if (open) graph.draw();
    },
    'conductor.playbackSheetOpen',
  );
  sheet.bindToggle($('pb-side-toggle'));

  // ---- 描画ループ（この画面を表示している間だけ） ----
  let last = performance.now();
  function frame(now: number) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!active || !motion) return;
    if (state.playing) {
      state.time += dt * state.speed;
      if (state.time >= state.duration) {
        state.time = state.duration;
        state.playing = false;
        updatePlayLabel();
      }
    }
    seek.value = String(state.time);
    stage.update(state.time);
    stage.render();
    if (state.graphRange === 'near') {
      const span = Math.max(NEAR_BEATS * period, 2);
      graph.setView({ start: state.time - span / 2, duration: span });
    }
    graph.setCursor(state.time);
    timeLabel.textContent = `${state.time.toFixed(1)} / ${state.duration.toFixed(1)} 秒`;
    const j = judgementAt(state.time);
    judgeLabel.textContent = j ? MOTION_LABELS[j.motion] : '';
    judgeLabel.hidden = !j;
    requestAnimationFrame(frame);
  }

  return {
    /** 記録を開く。title は一覧に出している日時 */
    open(rec: Recording, title: string) {
      motion = RecordedMotion.fromRecording(rec);
      state.duration = motion.duration;
      state.time = 0;
      state.playing = false;
      updatePlayLabel();
      seek.max = String(state.duration);
      stage.setSource(recordedSource(motion), color, referenceSpeed);

      // 打点を見つけ、拍ごとに硬さを推定する
      const signals = recordingSignals(rec);
      const beats = analyzeBeats(signals);
      period = beats.period;
      judged = judgeBeats(signals.accel, signals.rate, beats.ictusTimes, period);
      const typical = median(judged.map((j) => j.hardness));
      compareMotion = nearestMotion(typical);
      overlay = judged.length
        ? overlayOnBeats(demoBeatTemplate(typical, 60 / period), beats.ictusTimes, period, signals.rate)
        : null;

      $('pb-title').textContent = title;
      const notes: string[] = [];
      if (judged.length >= 2) {
        const counts = MOTION_ORDER.map((m) => [m, judged.filter((j) => j.motion === m).length] as const).filter(([, n]) => n > 0);
        notes.push(
          `推定テンポ ♩=${Math.round(60 / period)}、${judged.length}拍。判定：${counts.map(([m, n]) => `${MOTION_LABELS[m]} ${n}拍`).join('、')}。`,
        );
      } else {
        notes.push('打点を見つけられませんでした（振っている時間が短いか、動きが小さい可能性があります）。');
      }
      notes.push(
        'スマホの向きから、お手本と同じ腕のモデルで動きを近似しています。動きの中心は、前後数秒の平均をお手本の図形の中心に合わせています（振り幅は向きから決まる分だけ）。',
      );
      if (motion.unreachableRatio > 0.05) {
        notes.push(`記録の ${Math.round(motion.unreachableRatio * 100)}% は腕のモデルで届かない向きだったため、近い姿勢で表示しています。`);
      }
      $('pb-desc').textContent = notes.join('');

      const t0 = rec.samples[0]?.t ?? 0;
      graph.setData(
        {
          time: rec.samples.map((s) => s.t - t0),
          value: rec.samples.map((s) => magnitude(s.acc)),
          duration: Math.max(state.duration, 1),
          marks: beats.ictusTimes,
        },
        color,
        `${title} の記録のこぶし（スマホ）の加速度の大きさ`,
      );
      graph.setYMax(Math.max(20, ...rec.samples.map((s) => magnitude(s.acc))));
      graph.setBands(
        judged.map((j) => ({
          start: j.time - period / 2,
          end: j.time + period / 2,
          color: withAlpha(motionColor, 0.2 + 0.8 * j.hardness),
        })),
      );
      graph.setView(null);
      applyOverlay();
    },

    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      root.hidden = !on;
      if (on) {
        graph.draw();
        last = performance.now();
        requestAnimationFrame(frame);
      } else {
        state.playing = false;
        updatePlayLabel();
      }
    },
  };
}
