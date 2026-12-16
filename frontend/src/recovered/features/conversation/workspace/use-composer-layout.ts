import { useLayoutEffect, useState, type RefObject } from "react";

/** Shares the compact-to-multiline layout across the chat and Home composers. */
export function useComposerLayout(composerRef: RefObject<HTMLFormElement | null>, prompt: string, richText?: string) {
  const [multiline, setMultiline] = useState(false);
  useLayoutEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    const measure = () => {
      const field = composer.querySelector<HTMLElement>(".sand-prompt-field");
      const surface = composer.querySelector<HTMLElement>(".cw-chat-composer__surface");
      if (!field || !surface) return;
      if (Array.from(composer.querySelectorAll<HTMLElement>(".cw-unfurl-shell")).some(shell => shell.offsetHeight > 0)) {
        setMultiline(true);
        return;
      }
      const leading = composer.querySelector<HTMLElement>(".cw-chat-composer__add");
      const trailing = composer.querySelector<HTMLElement>(".cw-chat-composer__footer");
      // Measure against the single-row slot even after stacking. Measuring the
      // expanded editor would repeatedly expand/collapse a just-wrapped line.
      const style = getComputedStyle(surface);
      const insets = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const gaps = (parseFloat(style.columnGap) || 0) * 2;
      const width = Math.max(0, surface.clientWidth - insets - gaps - (leading?.offsetWidth ?? 28) - (trailing?.offsetWidth ?? 64));
      if (width < 120) { setMultiline(true); return; }
      const probe = field.cloneNode(true) as HTMLElement;
      probe.removeAttribute("id");
      probe.removeAttribute("contenteditable");
      probe.setAttribute("aria-hidden", "true");
      probe.inert = true;
      probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:${width}px;min-height:0;height:auto;max-height:none`;
      field.parentElement?.append(probe);
      const expanded = probe.scrollHeight > 32;
      probe.remove();
      setMultiline(expanded);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(composer);
    return () => observer?.disconnect();
  }, [composerRef, prompt, richText]);
  // Typing and line wrapping settle immediately; only the actual layout is
  // measured. Animating height here would reflow the transcript on every frame.
  return multiline;
}
