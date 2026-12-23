/**
 * 画面を表示している間だけ回す描画ループ。step には前のフレームからの経過時間（秒、最大 0.1）を渡す。
 */
export function createFrameLoop(step: (dt: number) => void) {
  // 止めてすぐ動かしたときに、前のループの残りが走り続けないよう、動かすたびに番号を変える
  let generation = 0;
  let running = false;
  let last = 0;
  return {
    start() {
      if (running) return;
      running = true;
      const id = ++generation;
      last = performance.now();
      const frame = (now: number) => {
        if (!running || id !== generation) return;
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        step(dt);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    stop() {
      running = false;
    },
  };
}
