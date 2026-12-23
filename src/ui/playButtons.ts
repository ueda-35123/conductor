/**
 * 再生・一時停止のボタン。操作パネルの上の帯と、縦長のときの映像の右下の2つを、同じ表示にそろえる。
 */
export function createPlayButtons(barActions: HTMLElement, stageButton: HTMLElement, onToggle: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'play-button';
  barActions.append(button);
  button.addEventListener('click', onToggle);
  stageButton.addEventListener('click', onToggle);
  return {
    /** 再生中かどうかを表示に反映する */
    show(playing: boolean) {
      button.textContent = playing ? '❚❚ 一時停止' : '▶ 再生';
      stageButton.textContent = button.textContent;
    },
  };
}
