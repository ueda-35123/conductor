/**
 * ブラウザの DeviceMotion / DeviceOrientation API から記録用のサンプルを作る。
 */
import { GravityFilter, type SensorSample } from './recording';

type PermissionFn = () => Promise<'granted' | 'denied'>;
const motionPermission = (globalThis as { DeviceMotionEvent?: { requestPermission?: PermissionFn } })
  .DeviceMotionEvent?.requestPermission;
const orientationPermission = (
  globalThis as { DeviceOrientationEvent?: { requestPermission?: PermissionFn } }
).DeviceOrientationEvent?.requestPermission;

export type SensorAvailability = 'ok' | 'insecure' | 'unsupported';

export function sensorAvailability(): SensorAvailability {
  if (!window.isSecureContext) return 'insecure';
  if (!('DeviceMotionEvent' in window)) return 'unsupported';
  return 'ok';
}

/** iPhone などでは、ボタンを押したときに許可を求める必要がある */
export const needsPermission = () => typeof motionPermission === 'function';

export async function requestPermission(): Promise<boolean> {
  if (typeof motionPermission !== 'function') return true;
  const motion = await motionPermission.call(DeviceMotionEvent);
  // 向きの許可は失敗しても計測は続けられる
  if (typeof orientationPermission === 'function') {
    await orientationPermission.call(DeviceOrientationEvent).catch(() => 'denied');
  }
  return motion === 'granted';
}

const vec = (v: { x: number | null; y: number | null; z: number | null } | null) =>
  v && v.x !== null && v.y !== null && v.z !== null ? ([v.x, v.y, v.z] as [number, number, number]) : null;

export class DeviceSensors {
  private onSample: ((s: SensorSample) => void) | null = null;
  private startTime = 0;
  private lastTime = 0;
  private orientation: [number, number, number] | null = null;
  private gravityFilter = new GravityFilter();
  /** センサーの更新間隔（ミリ秒、端末の申告値） */
  intervalMs: number | null = null;
  /** 何かサンプルが届いたか（センサーが動いていない端末の検出用） */
  receivedAny = false;

  private readonly handleMotion = (e: DeviceMotionEvent) => {
    if (!this.onSample) return;
    const accG = vec(e.accelerationIncludingGravity);
    if (!accG) return;
    const now = e.timeStamp / 1000;
    if (!this.receivedAny) {
      this.startTime = now;
      this.lastTime = now;
      this.receivedAny = true;
    }
    const dt = Math.max(now - this.lastTime, 0);
    this.lastTime = now;
    this.intervalMs = e.interval ?? null;
    const acc = vec(e.acceleration) ?? this.gravityFilter.apply(accG, dt);
    const r = e.rotationRate;
    this.onSample({
      t: now - this.startTime,
      acc,
      accG,
      rot: [r?.alpha ?? 0, r?.beta ?? 0, r?.gamma ?? 0],
      ori: this.orientation ? [...this.orientation] : null,
    });
  };

  private readonly handleOrientation = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    this.orientation = [e.alpha, e.beta, e.gamma];
  };

  start(onSample: (s: SensorSample) => void) {
    this.stop();
    this.onSample = onSample;
    this.receivedAny = false;
    this.orientation = null;
    this.gravityFilter = new GravityFilter();
    window.addEventListener('devicemotion', this.handleMotion);
    window.addEventListener('deviceorientation', this.handleOrientation);
  }

  stop() {
    this.onSample = null;
    window.removeEventListener('devicemotion', this.handleMotion);
    window.removeEventListener('deviceorientation', this.handleOrientation);
  }
}
