import { useId, useLayoutEffect, useRef, useState } from "react";
import type { NativeNotificationsSwitchBridge, NativeNotificationsSwitchUpdate } from "../../../../../../source/shared/native-notifications-switch.js";

interface NotificationsSwitchProps {
  checked: boolean;
  disabled: boolean;
  labelId: string;
  nativeBridge?: NativeNotificationsSwitchBridge;
  onChange(checked: boolean): Promise<void>;
}

export function NotificationsSwitch({ checked, disabled, labelId, nativeBridge, onChange }: NotificationsSwitchProps) {
  const controlId = `notifications-${useId()}`;
  const slot = useRef<HTMLSpanElement>(null);
  const [requestedValue, setRequestedValue] = useState<boolean | null>(null);
  const [nativeReady, setNativeReady] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const value = requestedValue ?? checked;
  const isDisabled = disabled || requestedValue != null;
  const latest = useRef({ value, isDisabled, onChange });
  latest.current = { value, isDisabled, onChange };
  const scheduleNativeUpdate = useRef<(() => void) | null>(null);
  const updateNativeNow = useRef<(() => void) | null>(null);

  const change = useRef((next: boolean) => {
    if (!mounted.current || latest.current.isDisabled || inFlight.current || next === latest.current.value) return;
    inFlight.current = true;
    const save = latest.current.onChange;
    latest.current = { ...latest.current, value: next, isDisabled: true };
    setRequestedValue(next);
    // Acknowledge the native pending state before saving, even when a rejected
    // write settles faster than the next render/animation frame.
    updateNativeNow.current?.();
    // Keep the thumb responsive while the per-agent setting is saved; the
    // controller owns errors and the authoritative value used on completion.
    void Promise.resolve().then(() => save(next)).catch(() => {}).finally(() => {
      inFlight.current = false;
      if (mounted.current) setRequestedValue(null);
    });
  });

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useLayoutEffect(() => {
    if (nativeBridge == null || slot.current == null) {
      setNativeReady(false);
      return;
    }
    const element = slot.current;
    const panel = element.closest(".sand-agent-details-pane");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
    let active = true;
    let frame = 0;
    let lastUpdate = "";
    let updateSequence = 0;
    let geometryDirty = true;
    let geometry: Pick<NativeNotificationsSwitchUpdate, "bounds" | "visible"> | undefined;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!active) return;
      if (geometryDirty || geometry == null) {
        const bounds = element.getBoundingClientRect();
        // Native views sit above Chromium. Hide this one when a web dialog,
        // sticky header, or a scrolled panel covers any part of its reserved slot.
        const visible = document.visibilityState !== "hidden" && bounds.width > 0 && bounds.height > 0
          && [[bounds.left + 1, bounds.top + 1], [bounds.right - 1, bounds.bottom - 1], [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2]]
            .every(([x, y]) => {
              const hit = document.elementFromPoint(x!, y!);
              return hit != null && element.contains(hit);
            });
        geometry = { bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, visible };
        geometryDirty = false;
      }
      const theme = document.documentElement.dataset.theme;
      const payload: NativeNotificationsSwitchUpdate = {
        controlId,
        ...geometry,
        checked: latest.current.value,
        disabled: latest.current.isDisabled,
        dark: theme === "dark" || theme === "cursor-dark" || (theme !== "light" && theme !== "cursor-light" && systemDark.matches),
        reduceMotion: reducedMotion.matches,
      };
      const serialized = JSON.stringify(payload);
      if (serialized === lastUpdate) return;
      lastUpdate = serialized;
      const sequence = ++updateSequence;
      void nativeBridge.update(payload).then((available) => {
        if (active && sequence === updateSequence) setNativeReady(available && payload.visible);
      }).catch(() => { if (active && sequence === updateSequence) setNativeReady(false); });
    };
    const schedule = () => { if (active && frame === 0) frame = requestAnimationFrame(update); };
    const scheduleLayout = () => { geometryDirty = true; schedule(); };
    const onScroll = (event: Event) => {
      // Scrolling chat history or the sidebar does not move this fixed panel.
      if (event.target === document || event.target instanceof Element && event.target.contains(element)) scheduleLayout();
    };
    scheduleNativeUpdate.current = schedule;
    updateNativeNow.current = update;
    const unsubscribe = nativeBridge.onChanged((event) => {
      if (active && event.controlId === controlId) change.current(event.checked);
    });
    const sizeObserver = new ResizeObserver(scheduleLayout);
    sizeObserver.observe(element);
    if (panel != null) sizeObserver.observe(panel);
    const layoutObserver = new MutationObserver(scheduleLayout);
    // Watch the settings content and the panel's ancestor boundaries. Observing
    // every message/avatar mutation in the document forced unnecessary layout
    // and hit testing while streaming or scrolling elsewhere in the app.
    layoutObserver.observe(panel ?? element, { attributes: true, attributeFilter: ["class", "style", "hidden", "open"], childList: true, subtree: true });
    for (let ancestor = (panel ?? element).parentElement; ancestor != null; ancestor = ancestor.parentElement) {
      layoutObserver.observe(ancestor, { attributes: true, attributeFilter: ["class", "style", "hidden", "open"], childList: true });
    }
    layoutObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-reduced-transparency", "class", "style"] });
    window.addEventListener("resize", scheduleLayout);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("visibilitychange", scheduleLayout);
    reducedMotion.addEventListener("change", schedule);
    systemDark.addEventListener("change", schedule);
    update();
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      scheduleNativeUpdate.current = null;
      updateNativeNow.current = null;
      unsubscribe();
      sizeObserver.disconnect();
      layoutObserver.disconnect();
      window.removeEventListener("resize", scheduleLayout);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("visibilitychange", scheduleLayout);
      reducedMotion.removeEventListener("change", schedule);
      systemDark.removeEventListener("change", schedule);
      void nativeBridge.remove(controlId).catch(() => {});
    };
  }, [nativeBridge, controlId]);

  useLayoutEffect(() => { scheduleNativeUpdate.current?.(); }, [value, isDisabled]);

  return <span className="sand-agent-settings__control sand-notifications-switch-slot" data-native={nativeReady || undefined} ref={slot}>
    {/* Chromium owns keyboard/VoiceOver navigation; SwiftUI owns the visual
        control and pointer input. Both use the same persisted agent value. */}
    <button aria-checked={value} aria-disabled={isDisabled} aria-labelledby={labelId} className="sand-notifications-switch" onClick={() => change.current(!value)} role="switch" type="button">
      <span aria-hidden="true" className="sand-notifications-switch__thumb" />
    </button>
  </span>;
}
