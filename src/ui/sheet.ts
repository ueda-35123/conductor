/**
 * 下から引き出す操作パネル（ボトムシート）。閉じた状態では帯（ピーク）だけが見える。
 * 帯をタップするか、上下にスワイプすると開閉する。開閉の状態は次に開いたときにも引き継ぐ。
 *
 * 縦長の画面では、シートは映像に重ねて置き、上下に動かして出し入れする（style.css 参照）。
 * ドラッグ中はシートだけを動かし、止まってから映像の大きさ（--sheet-visible）を変える。
 * 横向きの画面では、右から出し入れするサイドパネルになる（映像の右端は --sheet-visible-x）。
 * 横向きではスワイプは使わず、bindToggle で結び付けたボタンで開閉する。
 */
/** これ以上動かしたらタップではなくドラッグとみなす（px） */
const DRAG_THRESHOLD = 6;
/** これより速く払ったら、位置に関係なくその向きに開閉する（px/ms） */
const FLICK_VELOCITY = 0.4;
/** シートが動き終わるまでの時間（style.css の transition と合わせる） */
const TRANSITION_MS = 260;

const portrait = window.matchMedia('(orientation: portrait)');

export class BottomSheet {
  private open: boolean;
  private drag: { startY: number; startOffset: number; lastY: number; lastTime: number; velocity: number; moved: boolean } | null = null;
  /** ドラッグの直後に起きるクリックで、開閉が二重にならないようにする */
  private suppressClick = false;
  private insetTimer = 0;
  private readonly toggles: HTMLElement[] = [];

  constructor(
    private readonly sheet: HTMLElement,
    private readonly handle: HTMLButtonElement,
    private readonly peek: HTMLElement,
    private readonly body: HTMLElement,
    private readonly layout: HTMLElement,
    private readonly onChange: (open: boolean) => void,
    /** 開閉の状態を覚えておく名前（画面ごとに分ける） */
    private readonly storageKey = 'conductor.sheetOpen',
  ) {
    this.open = readStored(storageKey);

    peek.addEventListener('click', (e) => {
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      // 横向きではパネルの見出しを押しても閉じない（「操作」ボタンで開閉する）
      if (!portrait.matches) return;
      // 帯の中のボタン（再生など）は開閉しない。つまみは開閉する
      const target = e.target as HTMLElement;
      if (target.closest('button, input, a') && target.closest('button') !== handle) return;
      this.setOpen(!this.open);
    });
    peek.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    peek.addEventListener('pointermove', (e) => this.onPointerMove(e));
    peek.addEventListener('pointerup', (e) => this.onPointerUp(e));
    peek.addEventListener('pointercancel', () => this.cancelDrag());

    document.addEventListener('keydown', (e) => {
      // 隠れている画面のシートは閉じない
      if (e.key === 'Escape' && this.open && !this.layout.closest('[hidden]')) this.setOpen(false);
    });

    // 帯の高さ（文字の大きさなどで変わる）と画面の向きが変わったら、映像の大きさを合わせ直す
    new ResizeObserver(() => this.updateLayout(true)).observe(peek);
    portrait.addEventListener('change', () => this.apply(true));

    this.apply(true);
  }

  get isOpen() {
    return this.open;
  }

  /** 押すたびに開閉するボタンを結び付ける（横向きの「操作」ボタンなど） */
  bindToggle(button: HTMLElement) {
    this.toggles.push(button);
    button.addEventListener('click', () => this.setOpen(!this.open));
    button.setAttribute('aria-expanded', String(this.open));
  }

  setOpen(open: boolean) {
    if (open === this.open) {
      this.apply(false);
      return;
    }
    this.open = open;
    try {
      localStorage.setItem(this.storageKey, String(open));
    } catch {
      // 保存できない環境（プライベートブラウズなど）では引き継がない
    }
    this.apply(false);
  }

  private apply(immediate: boolean) {
    this.sheet.classList.toggle('open', this.open);
    this.sheet.style.transform = '';
    this.handle.setAttribute('aria-expanded', String(this.open));
    this.handle.setAttribute('aria-label', this.open ? '操作パネルを閉じる' : '操作パネルを開く');
    for (const b of this.toggles) b.setAttribute('aria-expanded', String(this.open));
    // 閉じているときは、画面外の操作部品にフォーカスが移らないようにする
    // （縦長は帯だけ見えているので中身だけ、横向きはパネル全体が画面外）
    this.body.inert = portrait.matches && !this.open;
    this.sheet.inert = !portrait.matches && !this.open;
    this.updateLayout(immediate);
    this.onChange(this.open);
  }

  /** シートが閉じたときに見える高さ（帯の高さ）と、映像の下端を設定する */
  private updateLayout(immediate: boolean) {
    const peekHeight = this.peek.offsetHeight;
    this.sheet.style.setProperty('--peek-height', `${peekHeight}px`);
    const setInset = () => {
      if (portrait.matches) {
        const visible = this.open ? this.sheet.offsetHeight : peekHeight;
        this.layout.style.setProperty('--sheet-visible', `${visible}px`);
      } else {
        const visible = this.open ? this.sheet.offsetWidth : 0;
        this.layout.style.setProperty('--sheet-visible-x', `${visible}px`);
      }
    };
    window.clearTimeout(this.insetTimer);
    // 閉じるときはすぐ映像を広げ（シートの裏で広がる）、開くときはシートが上がりきってから縮める
    if (immediate || !this.open) setInset();
    else this.insetTimer = window.setTimeout(setInset, TRANSITION_MS);
  }

  /** 閉じた位置までの距離（px）。0 = 開いた位置 */
  private closedOffset() {
    return Math.max(this.sheet.offsetHeight - this.peek.offsetHeight, 0);
  }

  private onPointerDown(e: PointerEvent) {
    if (!portrait.matches || e.button !== 0) return;
    // 帯の中の再生ボタンなどは、ドラッグの起点にしない
    const target = e.target as HTMLElement;
    if (target.closest('button, input, a') && target.closest('button') !== this.handle) return;
    this.drag = {
      startY: e.clientY,
      startOffset: this.open ? 0 : this.closedOffset(),
      lastY: e.clientY,
      lastTime: e.timeStamp,
      velocity: 0,
      moved: false,
    };
  }

  private onPointerMove(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    const dy = e.clientY - d.startY;
    if (!d.moved) {
      if (Math.abs(dy) < DRAG_THRESHOLD) return;
      d.moved = true;
      this.peek.setPointerCapture(e.pointerId);
      this.sheet.classList.add('dragging');
    }
    const dt = e.timeStamp - d.lastTime;
    if (dt > 0) d.velocity = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastTime = e.timeStamp;
    const offset = Math.min(Math.max(d.startOffset + dy, 0), this.closedOffset());
    this.sheet.style.transform = `translateY(${offset}px)`;
  }

  private onPointerUp(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d || !d.moved) return;
    this.suppressClick = true;
    // クリックが起きない場合に備えて、少し後に解除する
    window.setTimeout(() => (this.suppressClick = false), 0);
    this.sheet.classList.remove('dragging');
    const closed = this.closedOffset();
    const offset = Math.min(Math.max(d.startOffset + e.clientY - d.startY, 0), closed);
    let open: boolean;
    if (d.velocity < -FLICK_VELOCITY) open = true;
    else if (d.velocity > FLICK_VELOCITY) open = false;
    else open = offset < closed / 2;
    this.setOpen(open);
  }

  private cancelDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.sheet.classList.remove('dragging');
    this.apply(false);
  }
}

function readStored(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}
