/**
 * 記録の再生画面：記録から作った腕の動きを、お手本と同じ2視点の 3D で再生する。
 * 計測タブの中の画面で、一覧から開き、「一覧へ」で戻る。
 */
import { ANALYSIS_RATE } from '../analysis/beats';
import type { BeatJudgement } from '../analysis/classify';
import { demoBeatTemplate, overlayOnBeats } from '../analysis/demoOverlay';
import { analyzeRecording, judgementAt, judgementSummary } from '../analysis/recordingAnalysis';
import { MOTION_LABELS, nearestMotion } from '../model/hardness';
import { RecordedMotion } from '../model/recordedMotion';
import { ConductingMotion } from '../model/trajectory';
import { magnitude, type Recording } from '../sensor/recording';
import type { TimeSignature } from '../model/beatPatterns';
import { figureOutline, recordedSource, StageView, type StageSource } from '../scene/views';
import { createSegmented, createToggles, rowMaker } from '../ui/controls';
import { createFrameLoop } from '../ui/frameLoop';
import { createHardnessSlider } from '../ui/hardnessSlider';
import { ControlPanel } from '../ui/panel';
import { createPlayButtons } from '../ui/playButtons';
import { readChoice, readFlag, writeChoice, writeFlag } from '../ui/prefs';
import { cssColor, withAlpha } from '../ui/theme';
import { TimeSeriesGraph } from '../ui/timeSeriesGraph';

const SPEEDS = [0.25, 0.5, 1];
/**
 * 軌跡が最も太くなる速さの基準。記録のテンポは分からないので、
 * お手本の叩き（4拍子・♩=72）の最高速度に固定して、記録どうしを同じ目盛りで比べられるようにする
 */
const REFERENCE = { beats: 4, hardness: 1, tempo: 72 } as const;
/** 「拍の近く」でグラフに映す拍の数 */
const NEAR_BEATS = 4;
/** 重ねるお手本の図形の拍子（0 = 重ねない）。次に開いたときも引き継ぐ */
type FigureBeats = 0 | TimeSignature;
const FIGURE_BEATS: readonly FigureBeats[] = [0, 2, 3, 4];
const FIGURE_KEY = 'conductor.playbackFigure';
/** 加速度のグラフを表示するか（初期は隠す。次に開いたときも引き継ぐ） */
const GRAPH_KEY = 'conductor.playbackGraph';

export function initPlayback(onBack: () => void) {
  const $ = (id: string) => document.getElementById(id)!;
  const root = $('playback-mode');
  // 記録は軌跡も波形も計測の色にして、お手本（運動の色）と見分けられるようにする
  const color = cssColor('--measure-color');
  // 判定とお手本は運動の色
  const motionColor = cssColor('--motion-color');
  const stage = new StageView($('pb-stage'), $('pb-view-conductor'), $('pb-view-front'));
  const graph = new TimeSeriesGraph($('pb-graph'));
  const timeLabel = $('pb-time');
  const judgeLabel = $('pb-judge');
  const legend = $('pb-legend');
  const referenceSpeed = Math.max(...new ConductingMotion(REFERENCE).sampleSpeed().value);

  const state = {
    time: 0,
    playing: false,
    speed: 1,
    duration: 0,
    graph: readFlag(GRAPH_KEY, false),
    graphRange: 'near' as 'near' | 'all',
    overlay: true,
  };
  let motion: RecordedMotion | null = null;
  /** 打点と拍ごとの判定 */
  let period = 1;
  let judged: BeatJudgement[] = [];
  let overlay: { time: Float64Array; value: Float64Array } | null = null;
  /** 記録の動き（図形を差し替えるので、軌跡の表を作り直さないよう取っておく） */
  let baseSource: StageSource | null = null;
  /** 比べるお手本の硬さ（図形と重ねる波形）。記録を開いたときは判定の中央値 */
  let compareHardness = 0.5;
  let figureBeats = readChoice(FIGURE_KEY, FIGURE_BEATS, 4);
  let active = false;

  // ---- 操作 ----
  const row = rowMaker($('pb-controls'));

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
    playButtons.show(false);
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

  // グラフとその設定（グラフの範囲、お手本を重ねる）は、「グラフ」をオンにしたときだけ出す
  const graphSection = $('pb-graph-section');
  const graphRow = row();
  createToggles(
    graphRow,
    'グラフの表示',
    [
      { key: 'graph', label: 'グラフ' },
      { key: 'overlay', label: 'お手本を重ねる' },
    ],
    { graph: state.graph, overlay: state.overlay },
    (key, on) => {
      if (key === 'graph') {
        state.graph = on;
        writeFlag(GRAPH_KEY, on);
        applyGraphVisibility();
      } else {
        state.overlay = on;
        applyOverlay();
      }
      updateHardnessEnabled();
    },
  );
  const overlayButton = graphRow.querySelectorAll('button')[1];
  const rangeRow = row();

  /** グラフの表示・非表示と、グラフにだけ関わる操作を合わせる */
  function applyGraphVisibility() {
    graphSection.hidden = !state.graph;
    rangeRow.hidden = !state.graph;
    overlayButton.disabled = !state.graph;
    if (state.graph) graph.draw();
  }

  createSegmented(
    rangeRow,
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

  // お手本の図形を 3D 映像に重ねる（拍子は記録から分からないので選んでもらう）
  createSegmented(
    row(),
    'お手本の図形',
    FIGURE_BEATS.map((b) => ({ value: b, label: b ? `${b}拍子` : '図形なし' })),
    figureBeats,
    (v) => {
      figureBeats = v;
      writeChoice(FIGURE_KEY, v);
      applyFigure();
      updateHardnessEnabled();
    },
  );

  // 比べるお手本の硬さ（図形とグラフの重ね表示の両方に使う）
  const hardnessRow = row();
  const hardnessSlider = createHardnessSlider(hardnessRow, 'お手本の硬さ', (h) => setCompareHardness(h));

  /** 図形も重ね表示も出していないときは、硬さを操作できないようにする */
  function updateHardnessEnabled() {
    const enabled = figureBeats !== 0 || (state.graph && state.overlay);
    hardnessRow.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((el) => (el.disabled = !enabled));
    hardnessRow.classList.toggle('is-disabled', !enabled);
  }

  // スライダーを動かしている間は、描画1回につき1回だけ作り直す
  let pendingHardness: number | null = null;
  function setCompareHardness(h: number) {
    if (pendingHardness === null) {
      requestAnimationFrame(() => {
        const v = pendingHardness!;
        pendingHardness = null;
        compareHardness = v;
        rebuildOverlay();
        applyFigure();
        applyOverlay();
      });
    }
    pendingHardness = h;
    hardnessSlider.set(h);
  }

  /** 比べるお手本の1拍の波形を、見つけた打点に合わせて並べ直す */
  function rebuildOverlay() {
    overlay = judged.length
      ? overlayOnBeats(
          demoBeatTemplate(compareHardness, 60 / period),
          judged.map((j) => j.time),
          period,
          ANALYSIS_RATE,
        )
      : null;
  }

  /** 選んだ拍子・硬さのお手本の図形を、記録の動きに重ねて映す */
  function applyFigure() {
    if (!baseSource) return;
    const figure = figureBeats
      ? figureOutline(new ConductingMotion({ beats: figureBeats, hardness: compareHardness, tempo: 60 }))
      : { outline: null, ictus: null };
    stage.setSource({ ...baseSource, ...figure }, color, referenceSpeed);
  }

  applyGraphVisibility();
  updateHardnessEnabled();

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
      ...(show ? [item(color, '記録'), item(motionColor, `お手本：${MOTION_LABELS[nearestMotion(compareHardness)]}（♩=${Math.round(60 / period)}）`)] : []),
    );
  }

  const playButtons = createPlayButtons($('pb-panel-actions'), $('pb-side-play'), () => {
    // 終わりまで再生したあとは、始めから
    if (!state.playing && state.time >= state.duration) state.time = 0;
    state.playing = !state.playing;
    playButtons.show(state.playing);
  });
  playButtons.show(state.playing);

  $('pb-back').addEventListener('click', () => {
    state.playing = false;
    onBack();
  });

  new ControlPanel($('pb-panel'), $('pb-panel-close'), root, () => graph.draw()).bindToggle($('pb-side-toggle'));

  // ---- 描画ループ（この画面を表示している間だけ） ----
  const loop = createFrameLoop((dt) => {
    if (!motion) return;
    if (state.playing) {
      state.time += dt * state.speed;
      if (state.time >= state.duration) {
        state.time = state.duration;
        state.playing = false;
        playButtons.show(false);
      }
    }
    seek.value = String(state.time);
    stage.update(state.time);
    stage.render();
    // グラフを隠している間は描かない
    if (state.graph) {
      if (state.graphRange === 'near') {
        const span = Math.max(NEAR_BEATS * period, 2);
        graph.setView({ start: state.time - span / 2, duration: span });
      }
      graph.setCursor(state.time);
    }
    timeLabel.textContent = `${state.time.toFixed(1)} / ${state.duration.toFixed(1)} 秒`;
    const j = judgementAt(judged, period, state.time);
    judgeLabel.textContent = j ? MOTION_LABELS[j.motion] : '';
    judgeLabel.hidden = !j;
  });

  return {
    /** 記録を開く。title は一覧に出している日時 */
    open(rec: Recording, title: string) {
      // 打点を見つけ、拍ごとに硬さを推定する。スマホの向きは 3D の腕の動きにも使う
      const analysis = analyzeRecording(rec);
      motion = RecordedMotion.fromRecording(rec, {}, analysis.track);
      state.duration = motion.duration;
      state.time = 0;
      state.playing = false;
      playButtons.show(false);
      seek.max = String(state.duration);
      baseSource = recordedSource(motion);

      period = analysis.period;
      judged = analysis.beats;
      // 比べるお手本の硬さは、開くたびに判定の中央値から始める
      compareHardness = analysis.typicalHardness;
      rebuildOverlay();
      hardnessSlider.set(compareHardness);
      applyFigure();

      $('pb-title').textContent = title;
      const notes = [judgementSummary(analysis)];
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
          marks: judged.map((j) => j.time),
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
        loop.start();
      } else {
        loop.stop();
        state.playing = false;
        playButtons.show(false);
      }
    },
  };
}
