import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { SandPopover } from "../../../ui/sand-floating-primitives";
import { SettingsIcon } from "../../../ui/settings-icon";
import "./theme-color-picker.css";

export interface ThemeColorPickerProps {
  readonly label: string;
  readonly value: string | null;
  readonly fallback: string;
  readonly disabled: boolean;
  readonly onChange: (value: string | null) => void;
}

type ColorFormat = "HEX" | "RGB" | "HSL";
type RGB = readonly [number, number, number];
interface LCH { l: number; c: number; h: number }
const MAX_CHROMA = 132;
interface EyeDropperResult { readonly sRGBHex: string }
type EyeDropperConstructor = new () => { open(options?: { signal?: AbortSignal }): Promise<EyeDropperResult> };
const clamp = (value: number, min = 0, max = 1): number => Math.max(min, Math.min(max, value));
const FORMATS: readonly ColorFormat[] = ["HEX", "RGB", "HSL"];

function hexToRgb(hex: string): RGB | null {
  const raw = hex.trim().replace(/^#/, "");
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(raw)) return null;
  const expanded = raw.length === 3 ? [...raw].map((digit) => digit + digit).join("") : raw;
  return [0, 2, 4].map((index) => Number.parseInt(expanded.slice(index, index + 2), 16)) as unknown as RGB;
}
function rgbToHex(rgb: RGB): string {
  return `#${rgb.map((channel) => Math.round(clamp(channel, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
}
function rgbToHsv([red, green, blue]: RGB): { h: number; s: number; v: number } {
  const r = red / 255, g = green / 255, b = blue / 255;
  const maximum = Math.max(r, g, b), minimum = Math.min(r, g, b), delta = maximum - minimum;
  const hue = delta === 0 ? 0 : maximum === r ? ((g - b) / delta) % 6 : maximum === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { h: (hue * 60 + 360) % 360, s: maximum === 0 ? 0 : delta / maximum, v: maximum };
}
// CSS lch() uses CIELAB with a D50 white point. These Bradford-adapted
// matrices keep the picker and hexadecimal sRGB settings in the same space.
function rgbToLch(rgb: RGB): LCH {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const x = 0.4360657428 * r! + 0.3851514688 * g! + 0.1430784544 * b!;
  const y = 0.2224931918 * r! + 0.7168870538 * g! + 0.0606197905 * b!;
  const z = 0.0139239045 * r! + 0.0970812857 * g! + 0.7140993584 * b!;
  const transform = (value: number) => value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116;
  const fx = transform(x / 0.9642956764), fy = transform(y), fz = transform(z / 0.8251046025);
  const a = 500 * (fx - fy), labB = 200 * (fy - fz);
  return { l: 116 * fy - 16, c: Math.hypot(a, labB), h: (Math.atan2(labB, a) * 180 / Math.PI + 360) % 360 };
}
function lchToRgb({ l, c, h }: LCH): RGB {
  const radians = h * Math.PI / 180;
  const fy = (l + 16) / 116, fx = fy + c * Math.cos(radians) / 500, fz = fy - c * Math.sin(radians) / 200;
  const inverse = (value: number) => value ** 3 > 216 / 24389 ? value ** 3 : (116 * value - 16) / (24389 / 27);
  const x = inverse(fx) * 0.9642956764, y = inverse(fy), z = inverse(fz) * 0.8251046025;
  const linear = [
    3.134135956 * x - 1.617386332 * y - 0.490661946 * z,
    -0.978795502 * x + 1.916254568 * y + 0.033442731 * z,
    0.07195538 * x - 0.228976826 * y + 1.405386058 * z,
  ];
  return linear.map((channel) => Math.round(clamp(channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055) * 255)) as unknown as RGB;
}
function hslToRgb(h: number, s: number, l: number): RGB {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const hue = ((h % 360) + 360) % 360 / 60;
  const secondary = chroma * (1 - Math.abs(hue % 2 - 1)), offset = l - chroma / 2;
  const rgb = hue < 1 ? [chroma, secondary, 0] : hue < 2 ? [secondary, chroma, 0] : hue < 3 ? [0, chroma, secondary] : hue < 4 ? [0, secondary, chroma] : hue < 5 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  return rgb.map((channel) => Math.round((channel + offset) * 255)) as unknown as RGB;
}
function parseColor(text: string): RGB | null {
  const hex = hexToRgb(text);
  if (hex) return hex;
  const rgb = text.trim().match(/^rgb\(\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*[, ]\s*([\d.]+)(%?)\s*\)$/i);
  if (rgb) {
    const values = [1, 3, 5].map((index) => Number(rgb[index]) * (rgb[index + 1] ? 2.55 : 1));
    return values.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255) ? values as unknown as RGB : null;
  }
  const hsl = text.trim().match(/^hsl\(\s*(-?[\d.]+)(?:deg)?\s*[, ]\s*([\d.]+)%\s*[, ]\s*([\d.]+)%\s*\)$/i);
  if (!hsl) return null;
  const h = Number(hsl[1]), s = Number(hsl[2]), l = Number(hsl[3]);
  return [h, s, l].every(Number.isFinite) && s >= 0 && s <= 100 && l >= 0 && l <= 100 ? hslToRgb(h, s / 100, l / 100) : null;
}
function formatColor(hex: string, format: ColorFormat): string {
  const rgb: RGB = hexToRgb(hex) ?? [0, 0, 0];
  if (format === "HEX") return rgbToHex(rgb).toUpperCase();
  if (format === "RGB") return `rgb(${rgb.join(", ")})`;
  const hsv = rgbToHsv(rgb), l = hsv.v * (1 - hsv.s / 2);
  const s = l === 0 || l === 1 ? 0 : (hsv.v - l) / Math.min(l, 1 - l);
  return `hsl(${Math.round(hsv.h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}
function fieldForeground(hex: string): string {
  const rgb: RGB = hexToRgb(hex) ?? [0, 0, 0];
  const channels = rgb.map((channel) => { const normalized = channel / 255; return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4; });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722 > 0.179 ? "#111118" : "#ffffff";
}


/** Perceptual LCH canvas picker matching the reference geometry; saves only on commit. */
export function ThemeColorPicker({ label, value, fallback, disabled, onChange }: ThemeColorPickerProps) {
  const effective = rgbToHex(hexToRgb(value ?? fallback) ?? [89, 156, 231]);
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ColorFormat>("HEX");
  const [lch, setLch] = useState(() => rgbToLch(hexToRgb(effective)!));
  const [text, setText] = useState(() => formatColor(effective, "HEX"));
  const [error, setError] = useState<string | null>(null);
  const draftRef = useRef(lch);
  const pointerRef = useRef<{ id: number; kind: "square" | "hue" } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const eyeDropperAbortRef = useRef<AbortController | null>(null);
  const squareRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);
  const pendingFocusRef = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const squareCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hueCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const errorId = useId(), hintId = useId();
  const preview = rgbToHex(lchToRgb(lch));
  const updateDraft = (next: LCH) => {
    draftRef.current = next; setLch(next); setText(formatColor(rgbToHex(lchToRgb(next)), format)); setError(null);
  };
  const commit = (hex: string) => {
    if (disabled) return;
    const normalized = rgbToHex(hexToRgb(hex)!);
    setText(formatColor(normalized, format)); setError(null);
    if (normalized !== effective) onChange(normalized);
  };
  const resetDraft = () => {
    const next = rgbToLch(hexToRgb(effective)!);
    draftRef.current = next; setLch(next); setText(formatColor(effective, format)); setError(null);
  };
  useEffect(() => {
    const next = rgbToLch(hexToRgb(effective)!);
    draftRef.current = next; setLch(next); setText(formatColor(effective, format)); setError(null);
  }, [effective, format]);
  useEffect(() => {
    if (open) return;
    const next = rgbToLch(hexToRgb(effective)!);
    draftRef.current = next; setLch(next); setText(formatColor(effective, format));
  }, [open, effective, format]);
  useEffect(() => {
    if (!open || disabled) return;
    const square = squareCanvasRef.current?.getContext("2d");
    const hue = hueCanvasRef.current?.getContext("2d");
    if (square) {
      const image = square.createImageData(200, 200);
      for (let y = 0; y < 200; y += 1) {
        for (let x = 0; x < 200; x += 1) {
          const rgb = lchToRgb({ l: 100 - y / 199 * 100, c: x / 199 * MAX_CHROMA, h: lch.h });
          const offset = (y * 200 + x) * 4;
          image.data[offset] = rgb[0]; image.data[offset + 1] = rgb[1]; image.data[offset + 2] = rgb[2]; image.data[offset + 3] = 255;
        }
      }
      square.putImageData(image, 0, 0);
    }
    if (hue) {
      for (let y = 0; y < 200; y += 1) {
        hue.fillStyle = rgbToHex(lchToRgb({ l: 60, c: 80, h: y / 199 * 360 }));
        hue.fillRect(0, y, 6, 1);
      }
    }
  }, [open, disabled, lch.h]);
  useEffect(() => {
    if (disabled) { eyeDropperAbortRef.current?.abort(); pointerRef.current = null; }
  }, [disabled]);
  useEffect(() => () => eyeDropperAbortRef.current?.abort(), []);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (wasOpen && !open) pendingFocusRef.current = true;
    if (open && !wasOpen) pendingFocusRef.current = false;
    if (!pendingFocusRef.current || disabled) return;
    pendingFocusRef.current = false;
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, disabled]);
  const changeOpen = useCallback((next: boolean) => {
    if (disabledRef.current && next) return;
    setOpen(next);
  }, []);
  const commitText = () => {
    if (disabled) return;
    const parsed = parseColor(text);
    if (!parsed) { setError(`Enter a valid ${format === "HEX" ? "hex color, such as #599CE7" : format === "RGB" ? "RGB color, such as rgb(89, 156, 231)" : "HSL color, such as hsl(212, 75%, 63%)"}.`); return; }
    const next = rgbToLch(parsed);
    draftRef.current = next; setLch(next); commit(rgbToHex(parsed));
  };
  const sampleScreen = async () => {
    if (disabled) return;
    const EyeDropper = (window as Window & { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropper) { setOpen(true); return; }
    const controller = new AbortController();
    eyeDropperAbortRef.current?.abort(); eyeDropperAbortRef.current = controller;
    try {
      const result = await new EyeDropper().open({ signal: controller.signal });
      if (controller.signal.aborted) return;
      const rgb = hexToRgb(result.sRGBHex);
      if (rgb) { updateDraft(rgbToLch(rgb)); commit(rgbToHex(rgb)); }
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError("Screen color picking is unavailable. Use the color palette instead."); setOpen(true);
    } finally {
      if (eyeDropperAbortRef.current === controller) eyeDropperAbortRef.current = null;
      inputRef.current?.focus({ preventScroll: true });
    }
  };
  const updatePointer = (event: PointerEvent<HTMLDivElement>, kind: "square" | "hue") => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (kind === "hue") updateDraft({ ...draftRef.current, h: clamp((event.clientY - bounds.top) / bounds.height) * 360 });
    else updateDraft({ ...draftRef.current, c: clamp((event.clientX - bounds.left) / bounds.width) * MAX_CHROMA, l: (1 - clamp((event.clientY - bounds.top) / bounds.height)) * 100 });
  };
  const pointerDown = (event: PointerEvent<HTMLDivElement>, kind: "square" | "hue") => {
    if (disabled || event.button !== 0) return;
    event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
    pointerRef.current = { id: event.pointerId, kind };
    event.currentTarget.setPointerCapture(event.pointerId); updatePointer(event, kind);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>, kind: "square" | "hue") => {
    if (!disabled && pointerRef.current?.id === event.pointerId && pointerRef.current.kind === kind) updatePointer(event, kind);
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>, kind: "square" | "hue") => {
    if (pointerRef.current?.id !== event.pointerId) return;
    if (!disabled) { updatePointer(event, kind); commit(rgbToHex(lchToRgb(draftRef.current))); }
    pointerRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>, kind: "square" | "hue") => {
    if (disabled) return;
    const step = event.shiftKey ? 0.1 : 0.01;
    const next = { ...draftRef.current };
    if (kind === "hue") {
      if (event.key === "ArrowDown" || event.key === "ArrowRight") next.h = clamp(next.h + step * 360, 0, 360);
      else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next.h = clamp(next.h - step * 360, 0, 360);
      else if (event.key === "Home") next.h = 0;
      else if (event.key === "End") next.h = 360;
      else return;
    } else {
      if (event.key === "ArrowRight") next.c = clamp(next.c + step * MAX_CHROMA, 0, MAX_CHROMA);
      else if (event.key === "ArrowLeft") next.c = clamp(next.c - step * MAX_CHROMA, 0, MAX_CHROMA);
      else if (event.key === "ArrowUp") next.l = clamp(next.l + step * 100, 0, 100);
      else if (event.key === "ArrowDown") next.l = clamp(next.l - step * 100, 0, 100);
      else if (event.key === "Home") { next.c = 0; next.l = 100; }
      else if (event.key === "End") { next.c = MAX_CHROMA; next.l = 0; }
      else return;
    }
    event.preventDefault(); updateDraft(next);
  };
  const commitKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) commit(rgbToHex(lchToRgb(draftRef.current)));
  };
  const popover = <div className="praxa-theme-picker__popover" data-disabled={disabled || undefined} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); } }}>
    <div className="praxa-theme-picker__palette">
      <div aria-describedby={hintId} aria-disabled={disabled || undefined} aria-label={`${label} chroma and lightness`} aria-valuemax={MAX_CHROMA} aria-valuemin={0} aria-valuenow={Math.round(lch.c)} aria-valuetext={`Chroma ${Math.round(lch.c)}, lightness ${Math.round(lch.l)}%`} className="praxa-theme-picker__square" onKeyDown={(event) => keyboard(event, "square")} onKeyUp={commitKeyboard} onPointerCancel={() => { pointerRef.current = null; resetDraft(); }} onPointerDown={(event) => pointerDown(event, "square")} onPointerMove={(event) => pointerMove(event, "square")} onPointerUp={(event) => pointerUp(event, "square")} ref={squareRef} role="slider" tabIndex={disabled ? -1 : 0}>
        <canvas aria-hidden="true" height={200} ref={squareCanvasRef} width={200}/>
        <span className="praxa-theme-picker__marker" style={{ left: `${lch.c / MAX_CHROMA * 100}%`, top: `${100 - lch.l}%`, background: `lch(${lch.l}% ${lch.c} ${lch.h})` }}/>
      </div>
      <div aria-disabled={disabled || undefined} aria-label={`${label} hue`} aria-orientation="vertical" aria-valuemax={360} aria-valuemin={0} aria-valuenow={Math.round(lch.h)} className="praxa-theme-picker__hue" onKeyDown={(event) => keyboard(event, "hue")} onKeyUp={commitKeyboard} onPointerCancel={() => { pointerRef.current = null; resetDraft(); }} onPointerDown={(event) => pointerDown(event, "hue")} onPointerMove={(event) => pointerMove(event, "hue")} onPointerUp={(event) => pointerUp(event, "hue")} role="slider" tabIndex={disabled ? -1 : 0}>
        <canvas aria-hidden="true" height={200} ref={hueCanvasRef} width={6}/>
        <span className="praxa-theme-picker__hue-marker" style={{ top: `${lch.h / 360 * 100}%` }}/>
      </div>
    </div>
    <p className="praxa-theme-picker__sr-only" id={hintId}>Use Left and Right arrows for chroma, Up and Down for lightness. Hold Shift for larger steps.</p>
    <div className="praxa-theme-picker__popover-footer"><span>{formatColor(preview, "HEX")}</span><button disabled={disabled} onClick={() => setOpen(false)} type="button">Done</button></div>
  </div>;
  return <div className="praxa-theme-picker" data-disabled={disabled || undefined}>
    <div className="praxa-theme-picker__controls">
      <SandPopover ariaLabel={`${label} picker`} content={popover} contentStyle={{ background: "transparent", border: 0, padding: 0, boxShadow: "none" }} offset={6} onOpenChange={changeOpen} open={open} placement="bottom-end" returnFocus>
        <span aria-label={label} className="praxa-theme-picker__field" data-default={value == null || undefined} onClick={(event) => { if (disabled) event.preventDefault(); }} role="group" style={{ background: preview, color: fieldForeground(preview) } as CSSProperties} tabIndex={-1} title={value == null ? `${label}: default color` : label}>
          <button aria-label={`Pick ${label.toLowerCase()} from the screen`} className="praxa-theme-picker__eyedropper" disabled={disabled} onClick={(event) => { event.preventDefault(); event.stopPropagation(); void sampleScreen(); }} title="Pick a screen color" type="button"><SettingsIcon name="eyedropper" size={15}/></button>
          <input aria-describedby={error ? errorId : undefined} aria-invalid={error != null || undefined} aria-label={`${label} (${format})`} autoComplete="off" className="praxa-theme-picker__input" disabled={disabled} maxLength={64} onBlur={commitText} onChange={(event) => { setText(event.target.value); setError(null); }} onClick={(event) => { event.stopPropagation(); if (!disabled) setOpen(true); }} onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); commitText(); }
            if (event.key === "ArrowDown" && event.altKey) { event.preventDefault(); setOpen(true); requestAnimationFrame(() => squareRef.current?.focus()); }
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); resetDraft(); setOpen(false); }
          }} ref={inputRef} spellCheck={false} value={text}/>
          <button aria-label={`Change color format, currently ${format}`} className="praxa-theme-picker__format" disabled={disabled} onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (error) resetDraft(); setFormat(FORMATS[(FORMATS.indexOf(format) + 1) % FORMATS.length]!); }} title={`Color format: ${format}. Click for ${FORMATS[(FORMATS.indexOf(format) + 1) % FORMATS.length]}.`} type="button"><SettingsIcon name="color-format" size={16}/></button>
        </span>
      </SandPopover>
      <button aria-label={`Reset ${label.toLowerCase()}`} className="praxa-theme-picker__reset" disabled={disabled || value == null} onClick={() => { resetDraft(); onChange(null); }} type="button">Reset</button>
    </div>
    {error ? <small className="praxa-theme-picker__error" id={errorId} role="alert">{error}</small> : null}
  </div>;
}
