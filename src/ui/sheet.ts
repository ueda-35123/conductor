/**
 * 下から引き出す操作パネル（ボトムシート）。閉じた状態では帯（ピーク）だけが見える。
 * つまみや帯をタップすると開閉する。開閉の状態は次に開いたときにも引き継ぐ。
 */
const STORAGE_KEY = 'conductor.sheetOpen';

export class BottomSheet {
  private open: boolean;

  constructor(
    private readonly sheet: HTMLElement,
    private readonly handle: HTMLButtonElement,
    peek: HTMLElement,
    private readonly onChange: (open: boolean) => void,
  ) {
    this.open = readStored();
    // 帯のどこを押しても開閉する（帯の中のボタンなど、ほかの操作は除く）
    peek.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, input, a') && target.closest('button') !== handle) return;
      this.setOpen(!this.open);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open) this.setOpen(false);
    });
    this.apply();
  }

  get isOpen() {
    return this.open;
  }

  setOpen(open: boolean) {
    if (open === this.open) return;
    this.open = open;
    try {
      localStorage.setItem(STORAGE_KEY, String(open));
    } catch {
      // 保存できない環境（プライベートブラウズなど）では引き継がない
    }
    this.apply();
  }

  private apply() {
    this.sheet.classList.toggle('open', this.open);
    this.handle.setAttribute('aria-expanded', String(this.open));
    this.handle.setAttribute('aria-label', this.open ? '操作パネルを閉じる' : '操作パネルを開く');
    this.onChange(this.open);
  }
}

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}
