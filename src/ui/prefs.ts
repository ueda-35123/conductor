/**
 * 次に開いたときにも引き継ぐ表示の設定（localStorage）。
 * 保存できない環境（プライベートブラウズなど）では、引き継がずに初期値を使う。
 */
export function readFlag(key: string, initial: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? initial : v === 'true';
  } catch {
    return initial;
  }
}

export function writeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // 引き継がない
  }
}
