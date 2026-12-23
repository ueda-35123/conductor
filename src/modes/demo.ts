import type { TimeSignature } from '../model/beatPatterns';
import { hardnessLabel, MOTION_DESCRIPTIONS, nearestMotion } from '../model/hardness';
import { sampleFistAcceleration } from '../model/fistMotion';
import { ConductingMotion, type MotionSettings } from '../model/trajectory';
import { demoSource, StageView } from '../scene/views';
import type { Series } from '../model/periodicSignal';
import { TimeSeriesGraph } from '../ui/timeSeriesGraph';
import { createNumberSlider, createSegmented, createToggles, rowMaker } from '../ui/controls';
import { createFrameLoop } from '../ui/frameLoop';
import { createHardnessSlider } from '../ui/hardnessSlider';
import { ControlPanel } from '../ui/panel';
import { createPlayButtons } from '../ui/playButtons';
import { readFlag, writeFlag } from '../ui/prefs';
import { cssColor } from '../ui/theme';

type GraphKind = 'speed' | 'fistAccel';
/** グラフに出せる量。速さは軌跡の太さの基準にも使う。加速度はスマホの計測と同じ量 */
const GRAPH_KINDS: Record<GraphKind, { label: string; title: string; unit: string; sample: (m: ConductingMotion) => Series }> = {
  speed: { label: '速さ', title: '指揮棒の先の速さ（m/s）', unit: 'm/s', sample: (m) => m.sampleSpeed() },
  fistAccel: { label: '加速度', title: 'こぶしの加速度の大きさ（m/s²）', unit: 'm/s²', sample: (m) => sampleFistAcceleration(m) },
};
/** グラフを表示するか（初期は隠す。次に開いたときも引き継ぐ） */
const GRAPH_KEY = 'conductor.demoGraph';

declare global {
  interface Window {
    __conductor?: {
      seek: (t: number) => void;
      pause: () => void;
      configure: (opts: { hardness?: number; beats?: TimeSignature; vertical2?: boolean }) => void;
    };
  }
}

/** お手本モードを組み立てる */
export function initDemoMode() {
  const color = cssColor('--motion-color');

  const state = {
    /** 0 = 平均運動 … 1 = 叩き */
    hardness: 1,
    beats: 4 as TimeSignature,
    /** 2拍子を上下の運動にする（叩きのときだけ選べる） */
    vertical2: false,
    /** グラフに出す量：指揮棒の先の速さ、またはこぶしの加速度（スマホの計測と同じ量） */
    graphKind: 'speed' as GraphKind,
    /** グラフを表示するか（初期は隠す。次に開いたときも引き継ぐ） */
    graph: readFlag(GRAPH_KEY, false),
    tempo: 60,
    playing: true,
    /** 小節の中の時刻（秒） */
    time: 0,
  };

  const $ = (id: string) => document.getElementById(id)!;
  const stage = new StageView($('stage'), $('view-conductor'), $('view-front'));
  const graph = new TimeSeriesGraph($('graph'), 'm/s');
  const beatIndicator = $('beat-indicator');

  const settings = (): MotionSettings => ({
    beats: state.beats,
    hardness: state.hardness,
    tempo: state.tempo,
    vertical2: state.vertical2,
  });
  let motion = new ConductingMotion(settings());

  /**
   * 量の基準：同じ拍子・テンポの叩きでの最大値。
   * グラフの縦軸と軌跡の太さを、硬さを変えても同じ目盛りで比べられるようにするため
   */
  const referenceCache = new Map<string, number>();
  const reference = (kind: GraphKind) => {
    const key = `${kind}/${state.beats}/${state.tempo}/${state.vertical2}`;
    let v = referenceCache.get(key);
    if (v === undefined) {
      v = Math.max(...GRAPH_KINDS[kind].sample(new ConductingMotion({ ...settings(), hardness: 1 })).value);
      referenceCache.set(key, v);
    }
    return v;
  };

  function rebuild() {
    // 硬さやテンポを変えても、小節の中の同じ位置から続ける
    const fraction = state.time / motion.measureDuration;
    motion = new ConductingMotion(settings());
    state.time = fraction * motion.measureDuration;

    stage.setSource(demoSource(motion), color, reference('speed'));
    const label = hardnessLabel(state.hardness);
    updateGraph(label);

    const direction = state.beats === 2 ? (state.vertical2 ? '・上下' : '・横') : '';
    $('motion-title').textContent = `${label}（${state.beats}拍子${direction}）`;
    $('motion-desc').textContent = MOTION_DESCRIPTIONS[nearestMotion(state.hardness)];

    hardnessSlider.set(state.hardness);
    directionRow.hidden = !(state.beats === 2 && state.hardness === 1);
    directionControl.set(state.vertical2);
    beatsControl.set(state.beats);
  }

  /** グラフを、選んでいる量（速さ／こぶしの加速度）で描き直す */
  function updateGraph(label: string) {
    const kind = GRAPH_KINDS[state.graphKind];
    $('graph-title').textContent = kind.title;
    graph.setUnit(kind.unit);
    const s = kind.sample(motion);
    graph.setData(
      { time: s.time, value: s.value, duration: motion.measureDuration, marks: motion.ictusTimes() },
      color,
      `${label}・${state.beats}拍子の${kind.title}`,
    );
    graph.setYMax(reference(state.graphKind));
  }

  // グラフに出す量の切り替え
  createSegmented(
    $('graph-kind'),
    'グラフに出す量',
    (Object.keys(GRAPH_KINDS) as GraphKind[]).map((k) => ({ value: k, label: GRAPH_KINDS[k].label })),
    state.graphKind,
    (v) => {
      state.graphKind = v;
      rebuild();
    },
  ).group.classList.add('compact');

  // ---- 操作パネル ----
  const row = rowMaker($('controls'));

  // 硬さ：平均運動 → 柔らかいしゃくい → 硬いしゃくい → 叩き を無段階に変える
  const hardnessSlider = createHardnessSlider(row(), '運動の硬さ', (h) => {
    state.hardness = h;
    // 上下の2拍子は叩きでしかできないので、硬さを変えたら横の運動に戻す
    if (h !== 1) state.vertical2 = false;
    rebuild();
  });

  const beatsControl = createSegmented(
    row(),
    '拍子',
    ([2, 3, 4] as TimeSignature[]).map((b) => ({ value: b, label: `${b}拍子` })),
    state.beats,
    (v) => {
      state.beats = v;
      rebuild();
    },
  );

  // 2拍子の叩きだけ、上下の運動も選べる
  const directionRow = row();
  directionRow.classList.add('direction');
  const directionControl = createSegmented(
    directionRow,
    '2拍子の向き',
    [
      { value: false, label: '横の運動' },
      { value: true, label: '上下の運動' },
    ],
    state.vertical2,
    (v) => {
      state.vertical2 = v;
      rebuild();
    },
  );

  // 表示：軌跡と図形の点線、グラフを、それぞれオン・オフする
  const graphSection = $('graph-section');
  const showGraph = (on: boolean) => {
    state.graph = on;
    graphSection.hidden = !on;
    // 見えるようになった幅で描き直す
    if (on) graph.draw();
  };
  showGraph(state.graph);
  createToggles(
    row(),
    '表示',
    [
      { key: 'trail', label: '軌跡' },
      { key: 'outline', label: '図形の点線' },
      { key: 'graph', label: 'グラフ' },
    ],
    { trail: true, outline: true, graph: state.graph },
    (key, on) => {
      if (key === 'graph') {
        writeFlag(GRAPH_KEY, on);
        showGraph(on);
      } else {
        stage.setVisibility({ [key]: on });
      }
    },
  );

  createNumberSlider(
    row(),
    'テンポ',
    { min: 40, max: 208, step: 1, value: state.tempo, prefix: '♩=' },
    (v) => {
      state.tempo = v;
      rebuild();
    },
  );

  const playButtons = createPlayButtons($('sheet-bar-actions'), $('side-play'), () => {
    state.playing = !state.playing;
    playButtons.show(state.playing);
  });
  playButtons.show(state.playing);

  // ---- 操作パネル（縦長は映像に重ねて出し入れ、横向きは右に常に表示） ----
  // グラフは見えるようになったときの幅で描き直す
  new ControlPanel($('sheet'), $('sheet-close'), $('demo-mode'), () => graph.draw()).bindToggle($('side-toggle'));

  // ---- 描画ループ（この画面を表示している間だけ） ----
  const loop = createFrameLoop((dt) => {
    if (state.playing) {
      state.time = (state.time + dt) % motion.measureDuration;
    }
    stage.update(state.time);
    stage.render();
    // グラフを隠している間は描かない
    if (state.graph) graph.setCursor(state.time);
    beatIndicator.textContent = `${motion.beatAt(state.time).beat + 1} 拍目`;
  });

  rebuild();
  loop.start();

  // 開発サーバーで動かすときだけ、確認用（スクリーンショットなど）に時刻や設定を外から指定できるようにする
  if (import.meta.env.DEV) window.__conductor = {
    seek: (t) => {
      state.time = t % motion.measureDuration;
    },
    pause: () => {
      state.playing = false;
      playButtons.show(false);
    },
    configure: (opts) => {
      Object.assign(state, opts);
      rebuild();
    },
  };

  return {
    setActive(on: boolean) {
      if (on) {
        loop.start();
        graph.draw();
      } else {
        loop.stop();
      }
    },
  };
}
