import { createAmbientFrame } from './frame';
import { createAmbientCodeRenderer } from './renderer';

type Frame = ReturnType<typeof createAmbientFrame>;

const controls = [
  'a,button,input,textarea,select,label,summary',
  "[contenteditable]:not([contenteditable='false']),[draggable='true'],[tabindex]:not([tabindex='-1'])",
  ...'button link textbox combobox listbox option menu menuitem tab switch checkbox radio slider dialog'
    .split(' ')
    .map((role) => `[role='${role}']`),
].join(',');

function followInput(host: HTMLElement, frame: Frame, signal: AbortSignal) {
  const point = (event: PointerEvent, action: 'move' | 'press') => {
    const rect = host.getBoundingClientRect();
    if (rect.width && rect.height)
      frame.pointer(
        ((event.clientX - rect.left) * host.clientWidth) / rect.width,
        ((event.clientY - rect.top) * host.clientHeight) / rect.height,
        action,
      );
  };
  const options = { signal, passive: true };
  host.addEventListener(
    'pointermove',
    (event) => {
      if (frame.interactive() && event.pointerType === 'mouse') point(event, 'move');
    },
    options,
  );
  host.addEventListener(
    'pointerdown',
    (event) => {
      if (!frame.interactive() || event.button !== 0) return;
      const control = event.target instanceof Element ? event.target.closest(controls) : null;
      if (control && control !== host && host.contains(control)) frame.wake();
      else point(event, 'press');
    },
    options,
  );
  host.addEventListener('pointerleave', frame.leave, options);
  host.addEventListener(
    'keydown',
    () => {
      if (frame.interactive()) frame.wake();
    },
    { ...options, capture: true },
  );
}

export function mountAmbientCode(
  canvas: HTMLCanvasElement,
  host: HTMLElement,
) {
  const renderer = createAmbientCodeRenderer(canvas);
  if (!renderer) return;
  const frame = createAmbientFrame(canvas, renderer);
  const events = new AbortController();
  const options = { signal: events.signal };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const contrast = matchMedia('(prefers-contrast: more), (forced-colors: active)');
  let inView = true,
    sized = false,
    lost = false;
  let resizeTimer = 0;
  const refresh = () => {
    const active =
      sized && inView && !lost && !contrast.matches && !document.hidden && document.hasFocus();
    frame.refresh(active, motion.matches, true);
  };
  const resize = () => {
    const { width: cssWidth } = host.getBoundingClientRect();
    const width = host.clientWidth,
      height = host.clientHeight;
    sized = width > 0 && height > 0;
    if (sized && !lost)
      renderer.resize(width, height, (window.devicePixelRatio * cssWidth) / width);
    refresh();
  };
  const onFocus = () => {
    if (!document.hidden && document.hasFocus()) frame.wake();
    refresh();
  };
  const sizeObserver = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    if (!sized) resize();
    else resizeTimer = window.setTimeout(resize, 150);
  });
  const viewObserver = new IntersectionObserver((entries) => {
    inView = entries[0]?.isIntersecting ?? false;
    refresh();
  });
  sizeObserver.observe(host);
  viewObserver.observe(host);
  for (const media of [motion, contrast])
    media.addEventListener('change', refresh, options);
  for (const type of ['focus', 'blur']) window.addEventListener(type, onFocus, options);
  document.addEventListener('visibilitychange', onFocus, options);
  window.addEventListener('resize', resize, options);
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      lost = true;
      refresh();
    },
    options,
  );
  followInput(host, frame, events.signal);
  resize();
  return () => {
    events.abort();
    clearTimeout(resizeTimer);
    sizeObserver.disconnect();
    viewObserver.disconnect();
    frame.stop();
    renderer.dispose();
    canvas.style.opacity = '0';
  };
}
