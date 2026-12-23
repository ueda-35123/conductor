/** ボタンを並べた切り替えスイッチ（1つだけ選べる） */
export interface SegmentOption<T> {
  value: T;
  label: string;
}

export function createSegmented<T>(
  container: HTMLElement,
  name: string,
  options: SegmentOption<T>[],
  initial: T,
  onChange: (value: T) => void,
): { set: (value: T) => void; group: HTMLElement } {
  const group = document.createElement('div');
  group.className = 'segmented';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', name);
  const buttons = options.map((opt) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.append(opt.label);
    b.addEventListener('click', () => {
      set(opt.value);
      onChange(opt.value);
    });
    group.append(b);
    return b;
  });
  const set = (value: T) => {
    options.forEach((opt, i) => buttons[i].setAttribute('aria-checked', String(opt.value === value)));
  };
  set(initial);
  container.append(group);
  return { set, group };
}

/** 1つずつオン・オフできるボタンの組（いくつでもオンにできる） */
export function createToggles<K extends string>(
  container: HTMLElement,
  name: string,
  options: { key: K; label: string }[],
  initial: Record<K, boolean>,
  onChange: (key: K, on: boolean) => void,
) {
  const group = document.createElement('div');
  group.className = 'segmented';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', name);
  for (const opt of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = opt.label;
    b.setAttribute('aria-pressed', String(initial[opt.key]));
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      onChange(opt.key, on);
    });
    group.append(b);
  }
  container.append(group);
}

/**
 * スライダーと数値の入力欄を組にした操作部品。どちらを動かしても、もう一方が同じ値になる。
 * 入力欄は確定（Enter か、欄の外をタップ）した時点で反映し、範囲外は端の値に丸め、数字でなければ元に戻す。
 */
export function createNumberSlider(
  container: HTMLElement,
  label: string,
  opts: { min: number; max: number; step: number; value: number; prefix?: string },
  onInput: (value: number) => void,
) {
  const wrap = document.createElement('div');
  wrap.className = 'slider';
  const head = document.createElement('div');
  head.className = 'slider-head';
  const name = document.createElement('label');
  name.textContent = label;
  const valueBox = document.createElement('span');
  valueBox.className = 'slider-value';
  if (opts.prefix) valueBox.append(opts.prefix);
  const field = document.createElement('input');
  field.type = 'text';
  field.inputMode = 'numeric';
  field.autocomplete = 'off';
  field.className = 'number-field';
  field.value = String(opts.value);
  const fieldId = `field-${label}`;
  field.id = fieldId;
  name.htmlFor = fieldId;
  valueBox.append(field);
  head.append(name, valueBox);

  const range = document.createElement('input');
  range.type = 'range';
  range.min = String(opts.min);
  range.max = String(opts.max);
  range.step = String(opts.step);
  range.value = String(opts.value);
  range.setAttribute('aria-label', label);

  let current = opts.value;
  const commit = (v: number) => {
    current = v;
    field.value = String(v);
    range.value = String(v);
    onInput(v);
  };

  range.addEventListener('input', () => commit(Number(range.value)));
  field.addEventListener('change', () => {
    // 全角数字も受け付ける
    const text = field.value.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const v = Number(text);
    if (text === '' || !Number.isFinite(v)) {
      field.value = String(current);
      return;
    }
    const stepped = Math.round(v / opts.step) * opts.step;
    const clamped = Math.min(Math.max(stepped, opts.min), opts.max);
    if (clamped === current) field.value = String(current);
    else commit(clamped);
  });
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') field.blur();
  });
  field.addEventListener('focus', () => field.select());

  wrap.append(head, range);
  container.append(wrap);
}

/**
 * 0〜1 の値を無段階に選ぶスライダーと、名前の付いた目盛り（押すとその位置へ移る）。
 * steps はスライダーの細かさで、目盛りの位置がちょうど止まれる値にする。
 */
export function createScaleSlider(
  container: HTMLElement,
  label: string,
  steps: number,
  ticks: { position: number; html: string }[],
  onInput: (value: number) => void,
) {
  const wrap = document.createElement('div');
  wrap.className = 'hardness';
  const head = document.createElement('span');
  head.className = 'slider-head';
  head.textContent = label;
  const range = document.createElement('input');
  range.type = 'range';
  range.min = '0';
  range.max = String(steps);
  range.step = '1';
  range.setAttribute('aria-label', label);
  range.addEventListener('input', () => onInput(Number(range.value) / steps));

  const tickRow = document.createElement('div');
  tickRow.className = 'hardness-ticks';
  const buttons = ticks.map((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.left = `${t.position * 100}%`;
    b.innerHTML = t.html;
    b.addEventListener('click', () => onInput(t.position));
    tickRow.append(b);
    return b;
  });
  wrap.append(head, range, tickRow);
  container.append(wrap);

  return {
    /** 値と、読み上げ用の値の説明、強調する目盛りの番号を表示に反映する */
    set(value: number, valueText: string, currentTick: number) {
      range.value = String(Math.round(value * steps));
      range.setAttribute('aria-valuetext', valueText);
      buttons.forEach((b, i) => b.setAttribute('aria-current', String(i === currentTick)));
    },
  };
}

/** 操作の行（.row）を container の末尾に足していく関数を作る */
export function rowMaker(container: HTMLElement) {
  return () => {
    const r = document.createElement('div');
    r.className = 'row';
    container.append(r);
    return r;
  };
}
