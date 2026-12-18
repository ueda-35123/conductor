/**
 * 3D の舞台と2つの視点（指揮者目線・正面）の描画。
 * 1つの canvas を2つの領域に分けて、それぞれのカメラで描く。
 */
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { ConductingMotion } from '../model/trajectory';
import { ConductorFigure, HEAD_LAYER, solveArm } from './arm';

const BACKGROUND = new THREE.Color(0x191919);
const TRAIL_POINTS = 240;

interface ViewDef {
  cell: HTMLElement;
  camera: THREE.PerspectiveCamera;
  /** 縦横比 1 のときの縦の視野角 */
  baseFov: number;
}

/** 領域が縦長でも横方向に映る範囲が狭くならないよう、縦の視野角を広げる */
function fovForAspect(baseFov: number, aspect: number): number {
  if (aspect >= 1) return baseFov;
  const half = THREE.MathUtils.degToRad(baseFov / 2);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / aspect));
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

export class StageView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly figure = new ConductorFigure();
  private readonly views: ViewDef[];
  private readonly trail: Line2;
  private readonly trailMaterial: LineMaterial;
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

    this.trailMaterial = new LineMaterial({ linewidth: 4, vertexColors: true, worldUnits: false });
    this.trail = new Line2(new LineGeometry(), this.trailMaterial);
    this.outlineMaterial = new LineMaterial({
      color: 0x5a5a5a,
      linewidth: 1.5,
      dashed: true,
      dashSize: 0.015,
      gapSize: 0.012,
    });
    this.outline = new Line2(new LineGeometry(), this.outlineMaterial);
    this.scene.add(this.trail, this.outline, this.markers);

    // 指揮者目線: 自分の目の位置から打点のあたりを見下ろす（頭は映さない）
    const conductorCam = new THREE.PerspectiveCamera(58, 1, 0.05, 20);
    conductorCam.position.set(0.03, 1.63, -0.1);
    conductorCam.lookAt(0.1, 1.15, -0.62);

    // 正面: 奏者の席から指揮者を見る
    const frontCam = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
    frontCam.position.set(0.05, 1.32, -2.7);
    frontCam.lookAt(0.05, 1.27, 0);
    frontCam.layers.enable(HEAD_LAYER);

    this.views = [
      { cell: conductorCell, camera: conductorCam, baseFov: conductorCam.fov },
      { cell: frontCell, camera: frontCam, baseFov: frontCam.fov },
    ];

    // 3D の線とスプライトは両方のカメラに映す
    for (const o of [this.trail, this.outline, this.markers]) o.layers.enable(HEAD_LAYER);
  }

  setMotion(motion: ConductingMotion, color: string) {
    this.motion = motion;
    this.color.set(color);

    const outlinePts = motion.outline();
    outlinePts.push(outlinePts[0]);
    this.outline.geometry.dispose();
    const og = new LineGeometry();
    og.setPositions(outlinePts.flat());
    this.outline.geometry = og;
    this.outline.computeLineDistances();

    this.markers.clear();
    motion.ictusPositions().forEach((p, i) => {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.008, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xefefef }),
      );
      dot.position.set(...p);
      dot.layers.enable(HEAD_LAYER);
      const label = makeNumberSprite(String(i + 1));
      label.position.set(p[0], p[1] - 0.035, p[2]);
      label.layers.enable(HEAD_LAYER);
      this.markers.add(dot, label);
    });
  }

  /** 時刻 t の姿勢と、直前の軌跡を描く */
  update(t: number) {
    const motion = this.motion;
    if (!motion) return;
    this.figure.setPose(solveArm(motion.positionAt(t)));

    // 直前の約1.5拍ぶん（速さの違いが明るさで見えるように短めにする）
    const span = Math.min(motion.beatDuration * 1.5, motion.measureDuration * 0.95);
    const dt = span / (TRAIL_POINTS - 1);
    const pts: number[][] = [];
    for (let k = TRAIL_POINTS - 1; k >= 0; k--) pts.push(motion.positionAt(t - k * dt));
    const speeds = pts.map((_, i) => {
      const q = pts[Math.max(i - 1, 0)];
      const r = pts[Math.min(i + 1, pts.length - 1)];
      return Math.hypot(r[0] - q[0], r[1] - q[1], r[2] - q[2]) / (2 * dt);
    });
    const maxSpeed = Math.max(...speeds, 1e-6);
    const colors: number[] = [];
    const c = new THREE.Color();
    pts.forEach((_, i) => {
      const age = 1 - i / (pts.length - 1); // 0 = 今, 1 = 古い
      const brightness = 0.25 + 0.75 * (speeds[i] / maxSpeed); // 速いほど明るい
      c.copy(BACKGROUND).lerp(this.color, brightness * (1 - age) ** 0.7);
      colors.push(c.r, c.g, c.b);
    });
    this.trail.geometry.dispose();
    const g = new LineGeometry();
    g.setPositions(pts.flat());
    g.setColors(colors);
    this.trail.geometry = g;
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
    for (const { cell, camera, baseFov } of this.views) {
      const r = cell.getBoundingClientRect();
      const x = r.left - box.left;
      const y = box.bottom - r.bottom; // WebGL は下端が原点
      this.renderer.setViewport(x, y, r.width, r.height);
      this.renderer.setScissor(x, y, r.width, r.height);
      camera.aspect = r.width / Math.max(r.height, 1);
      camera.fov = fovForAspect(baseFov, camera.aspect);
      camera.updateProjectionMatrix();
      this.trailMaterial.resolution.set(r.width, r.height);
      this.outlineMaterial.resolution.set(r.width, r.height);
      this.renderer.render(this.scene, camera);
    }
  }
}
