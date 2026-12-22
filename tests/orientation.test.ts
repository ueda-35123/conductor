import { describe, expect, it } from 'vitest';
import {
  angleBetween,
  detectRotationAxes,
  batonDirection,
  estimateOrientation,
  quatFromRotationVector,
  quatMultiply,
  rotate,
  type Quat,
  type RotationAxes,
  type Vec3,
} from '../src/sensor/orientation';
import { GravityFilter, type SensorSample } from '../src/sensor/recording';

const DEG = Math.PI / 180;
const G = 9.81;
const conj = (q: Quat): Quat => [q[0], -q[1], -q[2], -q[3]];

/** 画面を上にし、上端を前（-Z）に向けて水平に持った姿勢 */
const FLAT: Quat = quatFromRotationVector([-Math.PI / 2, 0, 0]);
/** 水平な姿勢から、先を pitch 度だけ上げた姿勢 */
const pitched = (pitch: number): Quat => quatMultiply(quatFromRotationVector([pitch * DEG, 0, 0]), FLAT);

interface SimOptions {
  /** スマホの座標での角速度（ラジアン/秒） */
  rate?: (t: number, q: Quat) => Vec3;
  duration: number;
  hz?: number;
  /** 角速度センサーのずれ（スマホの座標、度/秒） */
  bias?: Vec3;
  /** 重力以外の加速度（スマホの座標、m/s²） */
  linear?: (t: number) => Vec3;
  /** 重力の符号を逆にする端末 */
  flip?: boolean;
  /** 重力を除いた加速度を出さない端末（GravityFilter で求める） */
  noLinear?: boolean;
  /** 角速度の alpha・beta・gamma の軸の割り当て（既定は iPhone と同じ alpha = x） */
  axes?: RotationAxes;
}

/** 本当の向きの動きから、センサーの値を作る。本当の指揮棒の向きも返す */
function simulate(q0: Quat, o: SimOptions) {
  const hz = o.hz ?? 60;
  const sub = 20;
  const samples: SensorSample[] = [];
  const truth: Vec3[] = [];
  let q = q0;
  const n = Math.round(o.duration * hz);
  const filter = new GravityFilter();
  for (let i = 0; i <= n; i++) {
    const t = i / hz;
    const w = o.rate?.(t, q) ?? [0, 0, 0];
    const up = rotate(conj(q), [0, 1, 0]);
    const lin = o.linear?.(t) ?? [0, 0, 0];
    const sign = o.flip ? -1 : 1;
    const accG: Vec3 = [0, 1, 2].map((k) => sign * (up[k] * G + lin[k])) as Vec3;
    const b = o.bias ?? [0, 0, 0];
    const acc: Vec3 = o.noLinear ? filter.apply(accG, i === 0 ? 0 : 1 / hz) : lin.map((v) => sign * v) as Vec3;
    samples.push({
      t,
      acc,
      accG,
      // 度/秒。センサーのずれ（bias）はスマホの x・y・z 軸の順
      rot:
        o.axes === 'alphaZ'
          ? [w[2] / DEG + b[2], w[0] / DEG + b[0], w[1] / DEG + b[1]]
          : [w[0] / DEG + b[0], w[1] / DEG + b[1], w[2] / DEG + b[2]],
      ori: null,
    });
    truth.push(rotate(q, [0, 1, 0]));
    // 次のサンプルまで細かく刻んで本当の向きを進める
    for (let k = 0; k < sub; k++) {
      const tk = t + k / (hz * sub);
      const wk = o.rate?.(tk, q) ?? [0, 0, 0];
      const dt = 1 / (hz * sub);
      q = quatMultiply(q, quatFromRotationVector([wk[0] * dt, wk[1] * dt, wk[2] * dt]));
    }
  }
  return { samples, truth };
}

/** 推定した指揮棒の向きと本当の向きの、最大のずれ（度） */
function maxError(samples: SensorSample[], truth: Vec3[], opts = {}) {
  const track = estimateOrientation(samples, opts);
  let worst = 0;
  truth.forEach((d, i) => (worst = Math.max(worst, angleBetween(batonDirection(track, i), d))));
  return worst;
}

describe('止まっているとき', () => {
  it('構えた向き（先を20°上げた前向き）をそのまま保つ', () => {
    const { samples, truth } = simulate(pitched(20), { duration: 3 });
    expect(maxError(samples, truth)).toBeLessThan(0.5);
    const d = batonDirection(estimateOrientation(samples), samples.length - 1);
    expect(angleBetween(d, [0, Math.sin(20 * DEG), -Math.cos(20 * DEG)])).toBeLessThan(0.5);
  });

  it('重力の符号が逆の端末でも同じ向きになる', () => {
    const { samples, truth } = simulate(pitched(20), { duration: 2, flip: true });
    expect(estimateOrientation(samples).gravityFlipped).toBe(true);
    expect(maxError(samples, truth)).toBeLessThan(0.5);
  });

  it('角速度センサーのずれ（2°/秒）を重力で直す', () => {
    const { samples, truth } = simulate(pitched(10), { duration: 10, bias: [2, 0, 0] });
    // 直さなければ 10 秒で約 20° ずれる
    expect(maxError(samples, truth, { gravityGain: 0 })).toBeGreaterThan(15);
    expect(maxError(samples, truth)).toBeLessThan(3);
  });
});

/** 記録の始めは構えて止まっている（基準の向きを決める）。動き始めるまでの時間（秒） */
const STILL = 0.5;

describe('回したとき（始めの0.5秒は構えて止まっている）', () => {
  it('鉛直の軸まわりに 90° 回すと、指揮棒の先は左を向く', () => {
    // 鉛直上向き（世界の Y）を、スマホの座標で表した軸のまわりに回す
    const rate = (t: number, q: Quat): Vec3 => (t < STILL ? [0, 0, 0] : rotate(conj(q), [0, 90 * DEG, 0]));
    const { samples, truth } = simulate(FLAT, { duration: STILL + 1, rate });
    expect(maxError(samples, truth)).toBeLessThan(1);
    const d = batonDirection(estimateOrientation(samples), samples.length - 1);
    expect(angleBetween(d, [-1, 0, 0])).toBeLessThan(1.5);
  });

  it('スマホの x 軸まわりに 30° 回すと、指揮棒の先が 30° 上がる', () => {
    const rate = (t: number): Vec3 => [t >= STILL && t < STILL + 0.5 ? 60 * DEG : 0, 0, 0];
    const { samples, truth } = simulate(FLAT, { duration: STILL + 1, rate });
    expect(maxError(samples, truth)).toBeLessThan(1);
    const d = batonDirection(estimateOrientation(samples), samples.length - 1);
    expect(angleBetween(d, [0, Math.sin(30 * DEG), -Math.cos(30 * DEG)])).toBeLessThan(1);
  });

  it('振っている間の大きな加速度に、傾きが引っぱられない', () => {
    // 先を上下に 60° の幅で毎秒2回振りながら、前後に最大 20 m/s² で動かす（角速度は 0 から滑らかに始める）
    const w = 4 * Math.PI;
    const rate = (t: number): Vec3 => [t < STILL ? 0 : 30 * DEG * w * Math.sin(w * (t - STILL)), 0, 0];
    const linear = (t: number): Vec3 =>
      t < STILL ? [0, 0, 0] : [0, 20 * Math.sin(w * (t - STILL)), 5 * Math.sin(w * (t - STILL))];
    // 角速度センサーのずれ（1°/秒）も加えて、振っている間も重力で直せているかを見る
    const opts = { duration: STILL + 8, rate, linear, bias: [1, 0, 0] as Vec3 };
    const { samples, truth } = simulate(pitched(10), opts);
    expect(maxError(samples, truth, { gravityGain: 0 })).toBeGreaterThan(6);
    expect(maxError(samples, truth)).toBeLessThan(2);
  });

  it('重力を除いた加速度を出さない端末でも、大きくはずれない', () => {
    const w = 4 * Math.PI;
    const rate = (t: number): Vec3 => [t < STILL ? 0 : 30 * DEG * w * Math.sin(w * (t - STILL)), 0, 0];
    const linear = (t: number): Vec3 => (t < STILL ? [0, 0, 0] : [0, 20 * Math.sin(w * (t - STILL)), 0]);
    const { samples, truth } = simulate(pitched(10), { duration: STILL + 8, rate, linear, noLinear: true });
    expect(maxError(samples, truth)).toBeLessThan(5);
  });
});

describe('角速度の軸の割り当てを記録から選ぶ', () => {
  const w = 4 * Math.PI;
  // 構えてから、先を上下に振りつつ左右にもひねる
  const rate = (t: number): Vec3 =>
    t < STILL ? [0, 0, 0] : [30 * DEG * w * Math.sin(w * (t - STILL)), 0, 20 * DEG * w * Math.sin(2 * w * (t - STILL))];

  for (const axes of ['alphaX', 'alphaZ'] as RotationAxes[]) {
    it(`${axes === 'alphaX' ? 'alpha が x 軸まわり（iPhone）' : 'alpha が z 軸まわり'}の記録を見分け、正しく向きを求める`, () => {
      const { samples, truth } = simulate(pitched(10), { duration: STILL + 4, rate, axes });
      expect(detectRotationAxes(samples)).toBe(axes);
      expect(maxError(samples, truth)).toBeLessThan(2);
    });
  }

  it('ほとんど動いていない記録では iPhone の割り当てにする', () => {
    const { samples } = simulate(pitched(10), { duration: 2 });
    expect(detectRotationAxes(samples)).toBe('alphaX');
  });
});
