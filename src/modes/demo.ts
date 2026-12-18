import type { TimeSignature } from '../model/beatPatterns';
import { MOTION_DESCRIPTIONS, MOTION_LABELS, type MotionType } from '../model/motionProfiles';
import { ConductingMotion } from '../model/trajectory';
import { StageView } from '../scene/views';
import { AccelGraph } from '../ui/accelGraph';
import { createSegmented, createSlider } from '../ui/controls';

const MOTIONS: MotionType[] = ['tataki', 'heikin', 'shakui'];

declare global {
  interface Window {
    __conductor?: { seek: (t: number) => void; pause: () => void };
  }
}

/** お手本モードを組み立てる */
export function initDemoMode() {
  const MOTION_COLORS: Record<MotionType, string> = (() => {
    const css = getComputedStyle(document.documentElement);
    return {
      tataki: css.getPropertyValue('--motion-tataki').trim(),
      heikin: css.getPropertyValue('--motion-heikin').trim(),
      shakui: css.getPropertyValue('--motion-shakui').trim(),
    };
  })();

  const state = {
    motion: 'tataki' as MotionType,
    beats: 4 as TimeSignature,
    tempo: 60,
    playbackRate: 1,
    playing: true,
    /** 小節の中の時刻（秒） */
    time: 0,
  };

  const $ = (id: string) => document.getElementById(id)!;
  const stage = new StageView($('stage'), $('view-conductor'), $('view-front'));
  const graph = new AccelGraph($('graph'));
  const beatIndicator = $('beat-indicator');

  let motion = new ConductingMotion(state);

  function rebuild() {
    // テンポや拍子を変えても、小節の中の同じ位置から続ける
    const fraction = state.time / motion.measureDuration;
    motion = new ConductingMotion(state);
    state.time = fraction * motion.measureDuration;

    const color = MOTION_COLORS[state.motion];
    stage.setMotion(motion, color);
    const samples = motion.sample();
    graph.setData(
      { time: samples.time, value: samples.accel, duration: motion.measureDuration, marks: samples.ictusTimes },
      color,
      `${MOTION_LABELS[state.motion]}・${state.beats}拍子の加速度の大きさ`,
    );
    // 3つの運動を同じ目盛りで見比べられるよう、縦軸は3運動の最大値にそろえる
    const yMax = Math.max(
      ...MOTIONS.map((m) => Math.max(...new ConductingMotion({ ...state, motion: m }).sample().accel)),
    );
    graph.setYMax(yMax);

    const title = $('motion-title');
    title.replaceChildren();
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = color;
    title.append(swatch, `${MOTION_LABELS[state.motion]}（${state.beats}拍子）`);
    $('motion-desc').textContent = MOTION_DESCRIPTIONS[state.motion];
  }

  // ---- 操作パネル ----
  const controls = $('controls');
  const row = () => {
    const r = document.createElement('div');
    r.className = 'row';
    controls.append(r);
    return r;
  };

  createSegmented(
    row(),
    '運動',
    MOTIONS.map((m) => ({ value: m, label: MOTION_LABELS[m], swatch: MOTION_COLORS[m] })),
    state.motion,
    (v) => {
      state.motion = v;
      rebuild();
    },
  );

  createSegmented(
    row(),
    '拍子',
    ([2, 3, 4] as TimeSignature[]).map((b) => ({ value: b, label: `${b}拍子` })),
    state.beats,
    (v) => {
      state.beats = v;
      rebuild();
    },
  );

  const sliders = row();
  createSlider(
    sliders,
    'テンポ',
    { min: 40, max: 140, step: 2, value: state.tempo, format: (v) => `♩=${v}` },
    (v) => {
      state.tempo = v;
      rebuild();
    },
  );
  const rateWrap = document.createElement('div');
  rateWrap.className = 'slider';
  const rateHead = document.createElement('span');
  rateHead.className = 'slider-head';
  rateHead.textContent = '再生速度';
  rateWrap.append(rateHead);
  createSegmented(
    rateWrap,
    '再生速度',
    [0.25, 0.5, 1].map((r) => ({ value: r, label: `${r}×` })),
    state.playbackRate,
    (v) => {
      state.playbackRate = v;
    },
  );
  sliders.append(rateWrap);

  const playButton = document.createElement('button');
  playButton.type = 'button';
  playButton.className = 'play-button';
  const updatePlayLabel = () => {
    playButton.textContent = state.playing ? '❚❚ 一時停止' : '▶ 再生';
  };
  playButton.addEventListener('click', () => {
    state.playing = !state.playing;
    updatePlayLabel();
  });
  updatePlayLabel();
  row().append(playButton);

  // ---- 描画ループ ----
  let last = performance.now();
  let active = true;
  function frame(now: number) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    // 別のタブを表示している間は描画しない
    if (!active) {
      requestAnimationFrame(frame);
      return;
    }
    if (state.playing) {
      state.time = (state.time + dt * state.playbackRate) % motion.measureDuration;
    }
    stage.update(state.time);
    stage.render();
    graph.setCursor(state.time);
    beatIndicator.textContent = `${motion.beatAt(state.time).beat + 1} 拍目`;
    requestAnimationFrame(frame);
  }

  rebuild();
  requestAnimationFrame(frame);

  // テスト・確認用に時刻を外から指定できるようにする
  window.__conductor = {
    seek: (t) => {
      state.time = t % motion.measureDuration;
    },
    pause: () => {
      state.playing = false;
      updatePlayLabel();
    },
  };

  return {
    setActive(on: boolean) {
      active = on;
      if (on) graph.draw();
    },
  };
}
