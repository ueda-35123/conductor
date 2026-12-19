/**
 * 速さで太さが変わる軌跡（原典の図解と同じく「太いほど速い」）。
 * 点の並びに沿って、半径の変わる管を作る。
 */
import * as THREE from 'three';
import type { Vec3 } from '../model/trajectory';

const RING = 8;

export class SpeedTrail {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;

  constructor(private readonly count: number) {
    this.positions = new Float32Array(count * RING * 3);
    this.colors = new Float32Array(count * RING * 3);
    const index: number[] = [];
    for (let i = 0; i < count - 1; i++) {
      for (let r = 0; r < RING; r++) {
        const a = i * RING + r;
        const b = i * RING + ((r + 1) % RING);
        const c = (i + 1) * RING + r;
        const d = (i + 1) * RING + ((r + 1) % RING);
        index.push(a, c, b, b, c, d);
      }
    }
    this.geometry.setIndex(index);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.mesh = new THREE.Mesh(
      this.geometry,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    );
    this.mesh.frustumCulled = false;
  }

  /** 点・半径・色を与えて形を作り直す（配列の長さは count） */
  update(points: Vec3[], radii: number[], colors: THREE.Color[]) {
    const t = new THREE.Vector3();
    const n = new THREE.Vector3();
    const b = new THREE.Vector3();
    const p = new THREE.Vector3();
    const prevN = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < this.count; i++) {
      const a = points[Math.max(i - 1, 0)];
      const c = points[Math.min(i + 1, this.count - 1)];
      t.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      if (t.lengthSq() < 1e-12) t.set(1, 0, 0);
      t.normalize();
      // 断面の向き：前の点の向きをなるべく保つ（急にねじれないように）
      n.copy(prevN).addScaledVector(t, -prevN.dot(t));
      if (n.lengthSq() < 1e-8) n.set(0, 0, 1).addScaledVector(t, -t.z);
      if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
      n.normalize();
      prevN.copy(n);
      b.crossVectors(t, n);
      for (let r = 0; r < RING; r++) {
        const ang = (r / RING) * Math.PI * 2;
        p.set(...points[i])
          .addScaledVector(n, Math.cos(ang) * radii[i])
          .addScaledVector(b, Math.sin(ang) * radii[i]);
        const k = (i * RING + r) * 3;
        this.positions[k] = p.x;
        this.positions[k + 1] = p.y;
        this.positions[k + 2] = p.z;
        this.colors[k] = colors[i].r;
        this.colors[k + 1] = colors[i].g;
        this.colors[k + 2] = colors[i].b;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }
}
