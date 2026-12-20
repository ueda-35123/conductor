import type { TimeSignature } from '../model/beatPatterns';
import {
  MOTION_DESCRIPTIONS,
  MOTION_LABELS,
  MOTION_POSITIONS,
  nearestMotion,
  type MotionName,
} from '../model/hardness';
import { ConductingMotion, type MotionSettings } from '../model/trajectory';
import { StageView } from '../scene/views';
import { AccelGraph } from '../ui/accelGraph';
import { createSegmented, createSlider, createToggles } from '../ui/controls';
import { BottomSheet } from '../ui/sheet';

const MOTIONS: MotionName[] = ['heikin', 'softShakui', 'hardShakui', 'tataki'];
/** スライダーの細かさ（目盛りの名前の位置 1/3, 2/3 にぴったり止まるよう 3 の倍数） */
const HARDNESS_STEPS = 60;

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
  const color = getComputedStyle(document.documentElement).getPropertyValue('--motion-color').trim();

  const state = {
    /** 0 = 平均運動 … 1 = 叩き */
    hardness: 1,
    beats: 4 as TimeSignature,
    /** 2拍子を上下の運動にする（叩きのときだけ選べる） */
    vertical2: false,
    tempo: 60,
    playbackRate: 1,
    playing: true,
    /** 小節の中の時刻（秒） */
    time: 0,
  };

  const $ = (id: string) => document.getElementById(id)!;
  const stage = new StageView($('stage'), $('view-conductor'), $('view-front'));
  const graph = new AccelGraph($('graph'), 'm/s');
  const beatIndicator = $('beat-indicator');

  const settings = (): MotionSettings => ({
    beats: state.beats,
    hardness: state.hardness,
    tempo: state.tempo,
    vertical2: state.vertical2,
  });
  let motion = new ConductingMotion(settings());
  /** 速さの基準（拍子・テンポごとの叩きの最高速度） */
  const referenceSpeedCache = new Map<string, number>();

  function rebuild() {
    // 硬さやテンポを変えても、小節の中の同じ位置から続ける
    const fraction = state.time / motion.measureDuration;
    motion = new ConductingMotion(settings());
    state.time = fraction * motion.measureDuration;

    // 同じ拍子・テンポの叩きの最高速度を基準にする。
    // グラフの縦軸と軌跡の太さを、硬さを変えても同じ目盛りで比べられるようにするため
    const key = `${state.beats}/${state.tempo}/${state.vertical2}`;
    let referenceSpeed = referenceSpeedCache.get(key);
    if (referenceSpeed === undefined) {
      const hardest = new ConductingMotion({ ...settings(), hardness: 1 }).sample();
      referenceSpeed = Math.max(...hardest.speed);
      referenceSpeedCache.set(key, referenceSpeed);
    }

    stage.setMotion(motion, color, referenceSpeed);
    const samples = motion.sample();
    const name = nearestMotion(state.hardness);
    const exact = Math.abs(MOTION_POSITIONS[name] - state.hardness) < 1e-6;
    const label = exact ? MOTION_LABELS[name] : `${MOTION_LABELS[name]}に近い運動`;
    graph.setData(
      { time: samples.time, value: samples.speed, duration: motion.measureDuration, marks: samples.ictusTimes },
      color,
      `${label}・${state.beats}拍子の指揮棒の先の速さ`,
    );
    graph.setYMax(referenceSpeed);

    const direction = state.beats === 2 ? (state.vertical2 ? '・上下' : '・横') : '';
    $('motion-title').textContent = `${label}（${state.beats}拍子${direction}）`;
    $('motion-desc').textContent = MOTION_DESCRIPTIONS[name];

    ticks.forEach((b, i) => b.setAttribute('aria-current', String(MOTIONS[i] === name)));
    hardnessInput.value = String(Math.round(state.hardness * HARDNESS_STEPS));
    hardnessInput.setAttribute('aria-valuetext', label);
    directionRow.hidden = !(state.beats === 2 && state.hardness === 1);
    directionControl.set(state.vertical2);
    beatsControl.set(state.beats);
  }

  // ---- 操作パネル ----
  const controls = $('controls');
  const row = () => {
    const r = document.createElement('div');
    r.className = 'row';
    controls.append(r);
    return r;
  };

  // 硬さ：平均運動 → 柔らかいしゃくい → 硬いしゃくい → 叩き を無段階に変える
  const hardnessWrap = document.createElement('div');
  hardnessWrap.className = 'hardness';
  const hardnessHead = document.createElement('span');
  hardnessHead.className = 'slider-head';
  hardnessHead.textContent = '運動の硬さ';
  const hardnessInput = document.createElement('input');
  hardnessInput.type = 'range';
  hardnessInput.min = '0';
  hardnessInput.max = String(HARDNESS_STEPS);
  hardnessInput.step = '1';
  hardnessInput.setAttribute('aria-label', '運動の硬さ');
  const setHardness = (h: number) => {
    state.hardness = h;
    // 上下の2拍子は叩きでしかできないので、硬さを変えたら横の運動に戻す
    if (h !== 1) state.vertical2 = false;
    rebuild();
  };
  hardnessInput.addEventListener('input', () => setHardness(Number(hardnessInput.value) / HARDNESS_STEPS));
  const tickRow = document.createElement('div');
  tickRow.className = 'hardness-ticks';
  const ticks = MOTIONS.map((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.left = `${MOTION_POSITIONS[m] * 100}%`;
    // 「柔らかいしゃくい」などは2行にして幅を抑える
    b.innerHTML = MOTION_LABELS[m].replace('しゃくい', '<br>しゃくい');
    b.addEventListener('click', () => setHardness(MOTION_POSITIONS[m]));
    tickRow.append(b);
    return b;
  });
  hardnessWrap.append(hardnessHead, hardnessInput, tickRow);
  row().append(hardnessWrap);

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

  // 表示：軌跡と図形の点線を、それぞれオン・オフする
  createToggles(
    row(),
    '表示',
    [
      { key: 'trail', label: '軌跡' },
      { key: 'outline', label: '図形の点線' },
    ],
    { trail: true, outline: true },
    (key, on) => stage.setVisibility({ [key]: on }),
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
  // 映像を大きくしたときの右下のボタン（再生・一時停止と、元に戻す）
  const floatPlay = $('stage-play');
  // 横向きのときの映像右下の再生ボタン
  const sidePlay = $('side-play');
  const updatePlayLabel = () => {
    playButton.textContent = state.playing ? '❚❚ 一時停止' : '▶ 再生';
    floatPlay.textContent = playButton.textContent;
    sidePlay.textContent = playButton.textContent;
  };
  const togglePlay = () => {
    state.playing = !state.playing;
    updatePlayLabel();
  };
  playButton.addEventListener('click', togglePlay);
  floatPlay.addEventListener('click', togglePlay);
  sidePlay.addEventListener('click', togglePlay);
  updatePlayLabel();
  $('sheet-bar-actions').append(playButton);

  // ---- 下から引き出す操作パネル ----
  // 開閉で映像の大きさが変わる。グラフは開いたときの幅で描き直す
  const sheet = new BottomSheet(
    $('sheet'),
    $('sheet-handle') as HTMLButtonElement,
    $('sheet-peek'),
    $('sheet-body'),
    $('demo-mode'),
    (open) => {
      if (open) graph.draw();
    },
  );
  sheet.bindToggle($('side-toggle'));

  // ---- 映像だけを大きくする ----
  const expandButton = $('stage-expand');
  const restoreButton = $('stage-restore');
  const setExpanded = (on: boolean) => {
    document.body.classList.toggle('stage-expanded', on);
    $('stage-float').hidden = !on;
    // 元に戻したら、グラフを今の大きさで描き直す
    if (!on) graph.draw();
    (on ? restoreButton : expandButton).focus();
  };
  expandButton.addEventListener('click', () => setExpanded(true));
  restoreButton.addEventListener('click', () => setExpanded(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('stage-expanded')) setExpanded(false);
  });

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
    configure: (opts) => {
      Object.assign(state, opts);
      rebuild();
    },
  };

  return {
    setActive(on: boolean) {
      active = on;
      if (on) graph.draw();
    },
  };
}
