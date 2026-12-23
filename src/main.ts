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


// オフラインで使えるようにする（公開版のみ。開発中はキャッシュで古い版が出ないように使わない）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service Worker を登録できませんでした', e));
  });
}
