/**
 * 3D の舞台と2つの視点（指揮者目線・正面）の描画。
 * 1つの canvas を2つの領域に分けて、それぞれのカメラで描く。
 */
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { ConductingMotion, Vec3 } from '../model/trajectory';
import { solveArm } from '../model/arm';
import { ConductorFigure, HEAD_LAYER } from './arm';
import { SpeedTrail } from './speedTrail';

const BACKGROUND = new THREE.Color(0x191919);

/** 図形上の位置（正面から見た棒の先）から、腕の姿勢で決まる棒の先の 3D 位置を求める */
const tipOf = (p: Vec3): Vec3 => solveArm(p).tip.toArray() as Vec3;
const TRAIL_POINTS = 180;
/** 軌跡（尾）として残す長さ（拍）。同じ時間だけ残すので、尾が長いほど速い */
const TRAIL_BEATS = 1;
/** 軌跡の太さ（半径、メートル）：最も遅いとき〜最も速いとき */
const TRAIL_RADIUS_MIN = 0.0015;
const TRAIL_RADIUS_MAX = 0.018;

interface ViewDef {
  cell: HTMLElement;
  camera: THREE.PerspectiveCamera;
  /** 必ず映したい範囲の、縦・横の角度（度） */
  fitV: number;
  fitH: number;
}

/**
 * 縦・横とも必要な範囲が映るように、縦の視野角を決める。
 * 横に広い領域では縦で、縦に長い領域では横で決まる。
 */
function fovToFit(fitV: number, fitH: number, aspect: number): number {
  const halfH = THREE.MathUtils.degToRad(fitH / 2);
  const vFromH = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfH) / aspect));
  return Math.max(fitV, vFromH);
}

function makeNumberSprite(text: string): THREE.Sprite {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(25,25,25,0.85)';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#efefef';
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, size / 2 + 2);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false }),
  );
  sprite.scale.setScalar(0.045);
  sprite.renderOrder = 10;
  return sprite;
}

/**
 * 1小節分の棒の先の位置と速さの表を作る。刻みは軌跡の点の間隔（1拍 ÷ 点の間の数）で、小節をちょうど割り切る。
 * 速さは前後の位置の差から求める（小節の終わりは始めにつながる）。
 */
function buildTipTable(motion: ConductingMotion) {
  const perBeat = Math.round((TRAIL_POINTS - 1) / TRAIL_BEATS);
  const step = motion.beatDuration / perBeat;
  const n = perBeat * motion.settings.beats;
  const positions = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) positions.set(tipOf(motion.positionAt(i * step)), i * 3);
  const speeds = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = ((i - 1 + n) % n) * 3;
    const b = ((i + 1) % n) * 3;
    speeds[i] =
      Math.hypot(positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]) /
      (2 * step);
  }
  return { step, positions, speeds };
}

export class StageView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly figure = new ConductorFigure();
  private readonly views: ViewDef[];
  private readonly trail = new SpeedTrail(TRAIL_POINTS);
  /** 軌跡が最も太くなる速さ（m/s）。全運動で共通の基準 */
  private referenceSpeed = 1;
  /**
   * 1小節分の棒の先の位置（x, y, z の順）と速さの表。刻みは軌跡の点の間隔と同じ。
   * 腕の計算は重いので、運動を設定したときに一度だけ求め、毎フレームは補間するだけにする
   */
  private tipTable = { step: 1, positions: new Float64Array(0), speeds: new Float64Array(0) };
  private readonly outline: Line2;
  private readonly outlineMaterial: LineMaterial;
  private readonly markers = new THREE.Group();
  private motion: ConductingMotion | null = null;
  private color = new THREE.Color(0xffffff);
  private readonly container: HTMLElement;

  constructor(container: HTMLElement, conductorCell: HTMLElement, frontCell: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setScissorTest(true);
    this.renderer.domElement.className = 'stage-canvas';
    container.prepend(this.renderer.domElement);

    this.scene.background = BACKGROUND;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 3, -2);
    this.scene.add(key);
    const back = new THREE.DirectionalLight(0xffffff, 0.8);
    back.position.set(-1, 2, 2);
    this.scene.add(back);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.2, 48),
      new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    this.scene.add(this.figure.group);

    this.outlineMaterial = new LineMaterial({
      color: 0x5a5a5a,
      linewidth: 1.5,
      dashed: true,
      dashSize: 0.015,
      gapSize: 0.012,
    });
    this.outline = new Line2(new LineGeometry(), this.outlineMaterial);
    this.scene.add(this.trail.mesh, this.outline, this.markers);

    // 指揮者目線: 自分の目の位置から打点のあたりを見下ろす（頭は映さない）。
    // 目から見て、図形の最も高い頭上の頂点はほぼ目の高さ、打点のときのこぶしは約60°下にあるので、
    // その中間（約30°下）を向き、上下に余白を足して約70°を必ず映す。
    const conductorCam = new THREE.PerspectiveCamera(70, 1, 0.05, 20);
    conductorCam.position.set(0.03, 1.58, -0.09);
    conductorCam.lookAt(0.08, 1.24, -0.69);

    // 正面: 奏者の席から指揮者を見る
    const frontCam = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
    frontCam.position.set(0.05, 1.32, -2.7);
    frontCam.lookAt(0.05, 1.27, 0);
    frontCam.layers.enable(HEAD_LAYER);

    this.views = [
      // 横は図形の左右の端（左に約24°、右に約33°）に余白を足す
      { cell: conductorCell, camera: conductorCam, fitV: 70, fitH: 70 },
      { cell: frontCell, camera: frontCam, fitV: 24, fitH: 24 },
    ];

    // 3D の線とスプライトは両方のカメラに映す
    for (const o of [this.trail.mesh, this.outline, this.markers]) o.layers.enable(HEAD_LAYER);
  }

  /**
   * 表示する運動を設定する。
   * referenceSpeed は軌跡が最も太くなる速さ（m/s）で、速さと太さの関係を全運動で同じにするために外から渡す。
   */
  setMotion(motion: ConductingMotion, color: string, referenceSpeed: number) {
    this.motion = motion;
    this.color.set(color);
    this.referenceSpeed = Math.max(referenceSpeed, 1e-6);
    this.tipTable = buildTipTable(motion);

    // 図形・打点・軌跡は、腕の姿勢から求めた棒の先の実際の位置で描く
    // （正面から見た形は図形と一致し、奥行きは腕の動きで変わる）
    const outlinePts = motion.outline().map(tipOf);
    outlinePts.push(outlinePts[0]);
    this.outline.geometry.dispose();
    const og = new LineGeometry();
    og.setPositions(outlinePts.flat());
    this.outline.geometry = og;
    this.outline.computeLineDistances();

    this.markers.clear();
    const placed: number[][] = [];
    motion.ictusPositions().map(tipOf).forEach((p, i) => {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.008, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xefefef }),
      );
      dot.position.set(...p);
      dot.layers.enable(HEAD_LAYER);
      const label = makeNumberSprite(String(i + 1));
      // 同じ位置の点（2拍子の①②など）は番号を横にずらす
      const overlaps = placed.filter((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.03).length;
      placed.push(p);
      label.position.set(p[0] + overlaps * 0.05, p[1] - 0.035, p[2]);
      label.layers.enable(HEAD_LAYER);
      this.markers.add(dot, label);
    });
  }

  /** 軌跡と図形の点線（打点の番号を含む）を表示するかどうか */
  setVisibility(opts: { trail?: boolean; outline?: boolean }) {
    if (opts.trail !== undefined) this.trail.mesh.visible = opts.trail;
    if (opts.outline !== undefined) {
      this.outline.visible = opts.outline;
      this.markers.visible = opts.outline;
    }
  }

  /** 時刻 t の姿勢と、直前の軌跡を描く */
  update(t: number) {
    const motion = this.motion;
    if (!motion) return;
    this.figure.setPose(solveArm(motion.positionAt(t)));

    // 直前の1拍分を尾として残す。尾の長さと太さで速さを表す（太さは原典の図解と同じ）
    const { step, positions, speeds } = this.tipTable;
    const n = speeds.length;
    const f = t / step;
    const base = Math.floor(f);
    const frac = f - base;
    const at = (i: number) => ((i % n) + n) % n;
    const lerp = (a: number, b: number) => a + (b - a) * frac;
    const pts: Vec3[] = [];
    const radii: number[] = [];
    for (let k = TRAIL_POINTS - 1; k >= 0; k--) {
      const i = at(base - k);
      const j = at(base - k + 1);
      pts.push([
        lerp(positions[3 * i], positions[3 * j]),
        lerp(positions[3 * i + 1], positions[3 * j + 1]),
        lerp(positions[3 * i + 2], positions[3 * j + 2]),
      ]);
      const v = lerp(speeds[i], speeds[j]);
      radii.push(TRAIL_RADIUS_MIN + (TRAIL_RADIUS_MAX - TRAIL_RADIUS_MIN) * Math.min(v / this.referenceSpeed, 1));
    }
    // 今の位置は不透明、古いほど透明にして、尾の端で消す
    const alphas = pts.map((_, i) => (i / (pts.length - 1)) ** 1.5);
    this.trail.update(pts, radii, this.color, alphas);
  }

  render() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const canvas = this.renderer.domElement;
    if (canvas.width !== Math.floor(width * this.renderer.getPixelRatio()) ||
        canvas.height !== Math.floor(height * this.renderer.getPixelRatio())) {
      this.renderer.setSize(width, height, false);
    }
    const box = this.container.getBoundingClientRect();
    for (const { cell, camera, fitV, fitH } of this.views) {
      const r = cell.getBoundingClientRect();
      const x = r.left - box.left;
      const y = box.bottom - r.bottom; // WebGL は下端が原点
      this.renderer.setViewport(x, y, r.width, r.height);
      this.renderer.setScissor(x, y, r.width, r.height);
      camera.aspect = r.width / Math.max(r.height, 1);
      camera.fov = fovToFit(fitV, fitH, camera.aspect);
      camera.updateProjectionMatrix();
      this.outlineMaterial.resolution.set(r.width, r.height);
      this.renderer.render(this.scene, camera);
    }
  }
}
