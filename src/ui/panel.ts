/**
 * 操作パネル。
 *
 * 縦長の画面では、映像を全面に出し、「操作」ボタンで下から映像に重ねて出す（背景は半透明）。
 * 閉じるのはパネルの「閉じる」ボタンか Esc キー。開閉しても映像の大きさは変えない。
 * 毎回閉じた状態から始める（映像を大きく見られるところから）。
 *
 * 横向きの画面では、右に常に表示する（開閉しない）。
 */
const portrait = window.matchMedia('(orientation: portrait)');

export class ControlPanel {
  private open = false;
  private readonly toggles: HTMLElement[] = [];

  constructor(
    private readonly panel: HTMLElement,
    closeButton: HTMLElement,
    /** この画面全体（隠れているときは Esc で閉じない） */
    private readonly layout: HTMLElement,
    /** パネルが見えるようになったとき（中のグラフを、見えている幅で描き直すため）に呼ぶ */
    private readonly onShow: () => void,
  ) {
    closeButton.addEventListener('click', () => this.setOpen(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open && portrait.matches && !this.layout.closest('[hidden]')) this.setOpen(false);
    });
    portrait.addEventListener('change', () => this.apply());
    this.apply();
  }

  /** 押すたびに開閉するボタン（縦長の「操作」ボタン）を結び付ける */
  bindToggle(button: HTMLElement) {
    this.toggles.push(button);
    button.addEventListener('click', () => this.setOpen(!this.open));
    this.apply();
  }

  setOpen(open: boolean) {
    if (open === this.open) return;
    this.open = open;
    this.apply();
  }

  /** パネルが見えているか（横向きでは常に見えている） */
  get visible() {
    return !portrait.matches || this.open;
  }

  private apply() {
    this.panel.classList.toggle('open', this.open);
    // 開いている間は、映像の右下のボタンを隠す（半透明のパネル越しに透けて見えないように）
    this.layout.classList.toggle('panel-open', this.open);
    // 閉じているときは、画面外の操作部品にフォーカスが移らないようにする
    this.panel.inert = !this.visible;
    for (const b of this.toggles) b.setAttribute('aria-expanded', String(this.open));
    if (this.visible) this.onShow();
  }
}
