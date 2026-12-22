import './style.css';
import { initDemoMode } from './modes/demo';
import { initMeasureMode } from './modes/measure';

const demoPanel = document.getElementById('demo-mode')!;
const tabs = {
  demo: document.getElementById('tab-demo')!,
  measure: document.getElementById('tab-measure')!,
};

const demo = initDemoMode();
const measure = initMeasureMode(document.getElementById('measure-mode')!);

type Mode = keyof typeof tabs;

function show(mode: Mode) {
  demoPanel.hidden = mode !== 'demo';
  // 計測タブの画面（計測・記録の再生）の表示は、計測モードが決める
  for (const [key, tab] of Object.entries(tabs)) tab.setAttribute('aria-selected', String(key === mode));
  demo.setActive(mode === 'demo');
  measure.setActive(mode === 'measure');
}

tabs.demo.addEventListener('click', () => show('demo'));
tabs.measure.addEventListener('click', () => show('measure'));

