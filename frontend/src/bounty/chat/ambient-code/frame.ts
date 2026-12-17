import type { AmbientCodeRenderer } from './renderer';

function ease(value: number) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export function createAmbientFrame(canvas: HTMLCanvasElement, renderer: AmbientCodeRenderer) {
  let frame = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let windTime = 0;
  let resumeAt = 0;
  let revealAt = 0;
  let calmAt = 180;
  let rippleUntil = 0;
  let wakeUntil = 0;
  let visible = false;
  let reduced = false;
  let dark = true;
  const draw = () => {
    const reveal = ease((elapsed - revealAt) / 4) * (1 - ease((elapsed - calmAt) / 8));
    renderer.render(windTime, dark, reduced ? 1 : reveal, elapsed);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
  };
  const tick = (now: number) => {
    frame = 0;
    if (!visible || reduced) return;
    const interval = elapsed < rippleUntil ? 10 : 40;
    if (!lastFrame || now - lastFrame >= interval) {
      const delta = lastFrame ? Math.min(0.25, (now - lastFrame) / 1000) : 0;
      lastFrame = now;
      elapsed += delta;
      const energy = 1 - ease((elapsed - calmAt) / 8);
      windTime += delta * energy * ease((elapsed - resumeAt) / 3);
      draw();
      if (energy === 0 && elapsed >= wakeUntil && elapsed >= rippleUntil) return;
    }
    frame = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (elapsed >= calmAt + 8) {
      resumeAt = elapsed;
      revealAt = elapsed;
    }
    calmAt = elapsed + 180;
    if (!frame && visible && !reduced) frame = requestAnimationFrame(tick);
  };
  return {
    stop,
    wake,
    interactive: () => visible && !reduced,
    pointer(x: number, y: number, action: 'move' | 'press') {
      if (!visible || reduced) return;
      const now =
        elapsed + (lastFrame ? Math.min(0.25, (performance.now() - lastFrame) / 1000) : 0);
      if (action === 'move') {
        renderer.pointerMove(x, y, now);
        wakeUntil = now + 2.4;
      } else {
        renderer.pointerDown(x, y, now);
        rippleUntil = now + 3.6;
      }
      wake();
    },
    leave: renderer.pointerLeave,
    refresh(available: boolean, reducedMotion: boolean, darkTheme: boolean) {
      stop();
      visible = available;
      reduced = reducedMotion;
      dark = darkTheme;
      canvas.style.opacity = available ? '.78' : '0';
      if (!available) return;
      draw();
      if (!reduced) frame = requestAnimationFrame(tick);
    },
  };
}
