/**
 * 次に開いたときにも引き継ぐ表示の設定（localStorage）。
 * 保存できない環境（プライベートブラウズなど）では、引き継がずに初期値を使う。
 */
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 引き継がない
  }
}

/** オン・オフを読む。保存がなければ initial */
export function readFlag(key: string, initial: boolean): boolean {
  const v = read(key);
  return v === null ? initial : v === 'true';
}

export function writeFlag(key: string, value: boolean) {
  write(key, String(value));
}

/** 決まった選択肢のどれかを読む。保存がない、または選択肢にない値なら initial */
export function readChoice<T extends string | number>(key: string, choices: readonly T[], initial: T): T {
  const v = read(key);
  return choices.find((c) => String(c) === v) ?? initial;
}

export function writeChoice(key: string, value: string | number) {
  write(key, String(value));
}
