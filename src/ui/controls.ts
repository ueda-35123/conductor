/** ボタンを並べた切り替えスイッチ（1つだけ選べる） */
export interface SegmentOption<T> {
  value: T;
  label: string;
  /** 選択時の印の色（運動の色など） */
  swatch?: string;
}

export function createSegmented<T>(
  container: HTMLElement,
  name: string,
  options: SegmentOption<T>[],
  initial: T,
  onChange: (value: T) => void,
): { set: (value: T) => void } {
  const group = document.createElement('div');
  group.className = 'segmented';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', name);
  const buttons = options.map((opt) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    if (opt.swatch) {
      const s = document.createElement('span');
      s.className = 'swatch';
      s.style.background = opt.swatch;
      b.append(s);
    }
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
  return { set };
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

export function createSlider(
  container: HTMLElement,
  label: string,
  opts: { min: number; max: number; step: number; value: number; format: (v: number) => string },
  onInput: (value: number) => void,
) {
  const wrap = document.createElement('label');
  wrap.className = 'slider';
  const head = document.createElement('span');
  head.className = 'slider-head';
  const name = document.createElement('span');
  name.textContent = label;
  const out = document.createElement('output');
  out.textContent = opts.format(opts.value);
  head.append(name, out);
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(opts.min);
  input.max = String(opts.max);
  input.step = String(opts.step);
  input.value = String(opts.value);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = opts.format(v);
    onInput(v);
  });
  wrap.append(head, input);
  container.append(wrap);
}
