import './style.css';
import { initDemoMode } from './modes/demo';
import { initMeasureMode } from './modes/measure';

const demoPanel = document.getElementById('demo-mode')!;
const measurePanel = document.getElementById('measure-mode')!;
const tabs = {
  demo: document.getElementById('tab-demo')!,
  measure: document.getElementById('tab-measure')!,
};

const demo = initDemoMode();
const measure = initMeasureMode(measurePanel);

type Mode = keyof typeof tabs;

/** シートの中のモード切り替え（お手本の画面では上端のタブの代わりに使う） */
const modeButtons = document.querySelectorAll<HTMLButtonElement>('[data-mode]');

function show(mode: Mode) {
  demoPanel.hidden = mode !== 'demo';
  measurePanel.hidden = mode !== 'measure';
  document.body.classList.toggle('mode-demo', mode === 'demo');
  for (const [key, tab] of Object.entries(tabs)) tab.setAttribute('aria-selected', String(key === mode));
  for (const b of modeButtons) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  demo.setActive(mode === 'demo');
  measure.setActive(mode === 'measure');
}

tabs.demo.addEventListener('click', () => show('demo'));
tabs.measure.addEventListener('click', () => show('measure'));
for (const b of modeButtons) b.addEventListener('click', () => show(b.dataset.mode as Mode));
show('demo');
