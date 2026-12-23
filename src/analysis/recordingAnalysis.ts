/**
 * 記録を解析する：スマホの向きの推定、テンポと打点の検出、拍ごとの硬さの判定。
 * 再生画面で記録を開いたときに使う（画面から切り離して、単体テストを書けるようにする）。
 */
import { median } from '../math/signal';
import { MOTION_LABELS, type MotionName } from '../model/hardness';
import { estimateOrientation, type OrientationTrack } from '../sensor/orientation';
import type { Recording } from '../sensor/recording';
import { analyzeBeats, recordingSignals, type MotionSignals } from './beats';
import { judgeBeats, type BeatJudgement } from './classify';

const MOTION_ORDER: MotionName[] = ['heikin', 'softShakui', 'hardShakui', 'tataki'];

export interface RecordingAnalysis {
  /** スマホの向き（3D の腕の動きを作るのにも使う） */
  track: OrientationTrack;
  /** 解析に使った信号（等間隔に並べ直したもの） */
  signals: MotionSignals;
  /** 1拍の長さ（秒） */
  period: number;
  /** 拍ごとの判定（打点の時刻の順） */
  beats: BeatJudgement[];
  /** 拍ごとの硬さの中央値（打点がなければ 0.5） */
  typicalHardness: number;
}

export function analyzeRecording(rec: Recording): RecordingAnalysis {
  const track = estimateOrientation(rec.samples);
  const signals = recordingSignals(rec, undefined, track);
  const { period, ictusTimes } = analyzeBeats(signals);
  const beats = judgeBeats(signals.accel, signals.rate, ictusTimes, period);
  const typicalHardness = beats.length ? median(beats.map((b) => b.hardness)) : 0.5;
  return { track, signals, period, beats, typicalHardness };
}

/** 判定のまとめ（例：「推定テンポ ♩=67、16拍。判定：硬いしゃくい 5拍、叩き 11拍。」） */
export function judgementSummary(a: Pick<RecordingAnalysis, 'period' | 'beats'>): string {
  if (a.beats.length < 2) {
    return '打点を見つけられませんでした（振っている時間が短いか、動きが小さい可能性があります）。';
  }
  const counts = MOTION_ORDER.map((m) => [m, a.beats.filter((b) => b.motion === m).length] as const).filter(([, n]) => n > 0);
  return `推定テンポ ♩=${Math.round(60 / a.period)}、${a.beats.length}拍。判定：${counts
    .map(([m, n]) => `${MOTION_LABELS[m]} ${n}拍`)
    .join('、')}。`;
}

/** 時刻 t を含む拍（打点を中心とした1拍の範囲）の判定。どの拍にも入らなければ null */
export function judgementAt(beats: BeatJudgement[], period: number, t: number): BeatJudgement | null {
  let found: BeatJudgement | null = null;
  for (const b of beats) {
    if (b.time - period / 2 <= t) found = b;
    else break;
  }
  return found && t <= found.time + period / 2 ? found : null;
}
