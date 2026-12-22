/**
 * 時系列グラフ（1系列。加速度の大きさや速さ）。打点に縦線と拍番号、再生位置にカーソルを描く。
 * 指でなぞると、その時刻の値を表示する。
 */
export interface GraphData {
  time: ArrayLike<number>;
  value: ArrayLike<number>;
  /** 横軸の長さ（秒） */
  duration: number;
  /** 横軸の左端の時刻（秒）。省略時は 0 */
  start?: number;
  /** 打点の時刻（秒） */
  marks: number[];
}

const PAD = { left: 34, right: 8, top: 8, bottom: 18 };

export class TimeSeriesGraph {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tooltip: HTMLElement;
  private data: GraphData | null = null;
  private cursor: number | null = 0;
  private hoverTime: number | null = null;
  private color = '#ffffff';
  private yMax = 1;
  /** 値の単位（なぞったときの表示に使う） */
  private unit: string;

  constructor(container: HTMLElement, unit = 'm/s²') {
    this.unit = unit;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'graph-canvas';
    this.canvas.setAttribute('role', 'img');
    this.ctx = this.canvas.getContext('2d')!;
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'graph-tooltip';
    this.tooltip.hidden = true;
    container.append(this.canvas, this.tooltip);

    const onMove = (e: PointerEvent) => {
      if (!this.data) return;
      const r = this.canvas.getBoundingClientRect();
      const plotW = r.width - PAD.left - PAD.right;
      const f = (e.clientX - r.left - PAD.left) / plotW;
      this.hoverTime = f >= 0 && f <= 1 ? (this.data.start ?? 0) + f * this.data.duration : null;
      this.draw();
    };
    this.canvas.addEventListener('pointermove', onMove);
    this.canvas.addEventListener('pointerdown', onMove);
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverTime = null;
      this.draw();
    });
  }

  setData(data: GraphData, color: string, label: string) {
    this.data = data;
    this.color = color;
    let max = 0;
    for (let i = 0; i < data.value.length; i++) max = Math.max(max, data.value[i]);
    this.yMax = niceCeil(max * 1.05);
    this.canvas.setAttribute('aria-label', label);
    this.draw();
  }

  /** 値の単位を変える（表示する量を切り替えたとき） */
  setUnit(unit: string) {
    this.unit = unit;
  }

  /** 再生位置。null で非表示 */
  setCursor(t: number | null) {
    this.cursor = t;
    this.draw();
  }

  /** 縦軸の上限を固定する（運動どうしを同じ目盛りで見比べるため） */
  setYMax(v: number) {
    this.yMax = niceCeil(v);
    this.draw();
  }

  draw() {
    const { canvas, ctx } = this;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const data = this.data;
    if (!data) return;

    const plotW = w - PAD.left - PAD.right;
    const plotH = h - PAD.top - PAD.bottom;
    const start = data.start ?? 0;
    const x = (t: number) => PAD.left + ((t - start) / data.duration) * plotW;
    const y = (v: number) => PAD.top + plotH * (1 - Math.min(v / this.yMax, 1));
    const textSecondary = '#9c9c9c';

    // 目盛り（控えめに）
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillStyle = textSecondary;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const step = this.yMax / 2;
    for (let v = 0; v <= this.yMax + 1e-9; v += step) {
      ctx.beginPath();
      ctx.moveTo(PAD.left, Math.round(y(v)) + 0.5);
      ctx.lineTo(w - PAD.right, Math.round(y(v)) + 0.5);
      ctx.stroke();
      ctx.fillText(formatTick(v), PAD.left - 5, y(v));
    }

    // 打点の縦線と拍番号
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.setLineDash([3, 3]);
    data.marks.forEach((t, i) => {
      if (t < start || t > start + data.duration) return;
      const px = Math.round(x(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, PAD.top);
      ctx.lineTo(px, PAD.top + plotH);
      ctx.stroke();
      ctx.fillText(String(i + 1), Math.max(px, PAD.left + 4), PAD.top + plotH + 4);
    });
    ctx.setLineDash([]);

    // 値の線
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < data.time.length; i++) {
      const px = x(data.time[i]);
      const py = y(data.value[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 再生位置
    if (this.cursor !== null) {
      const cx = x(this.cursor);
      ctx.strokeStyle = '#efefef';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, PAD.top);
      ctx.lineTo(cx, PAD.top + plotH);
      ctx.stroke();
      const cv = valueAt(data, this.cursor);
      ctx.fillStyle = this.color;
      ctx.strokeStyle = '#191919';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, y(cv), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // なぞった位置の値
    if (this.hoverTime !== null) {
      const hv = valueAt(data, this.hoverTime);
      const hx = x(this.hoverTime);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, PAD.top);
      ctx.lineTo(hx, PAD.top + plotH);
      ctx.stroke();
      this.tooltip.hidden = false;
      this.tooltip.textContent = `${this.hoverTime.toFixed(2)} 秒 ・ ${hv.toFixed(hv < 10 ? 2 : 1)} ${this.unit}`;
      const tw = this.tooltip.offsetWidth;
      this.tooltip.style.left = `${Math.min(Math.max(hx - tw / 2, 0), w - tw)}px`;
    } else {
      this.tooltip.hidden = true;
    }
  }
}

/** 時刻 t に最も近いサンプルの値（サンプル間隔が一定でなくてもよい） */
function valueAt(data: GraphData, t: number): number {
  const n = data.time.length;
  if (n === 0) return 0;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (data.time[mid] <= t) lo = mid;
    else hi = mid;
  }
  return Math.abs(data.time[hi] - t) < Math.abs(data.time[lo] - t) ? data.value[hi] : data.value[lo];
}

function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

/** 目盛りの数字（小数第2位まで、末尾の 0 は省く） */
function formatTick(v: number): string {
  return String(Number(v.toFixed(2)));
}
