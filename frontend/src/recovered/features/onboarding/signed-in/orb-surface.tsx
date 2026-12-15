import { useEffect, useRef, useState } from "react";
import amberImage from "./orb/creative-1.be8a6b68.png";
import violetImage from "./orb/creative-5.f21107e1.png";
import blueImage from "./orb/creative-9.e00adc24.png";
import amberTexture from "./orb/creative-1.18030cd4.webp";
import violetTexture from "./orb/creative-5.d389d3b1.webp";
import blueTexture from "./orb/creative-9.1a6c0a5a.webp";
import "./orb-surface.css";

// Keep the original gradient renders and paired motion textures. Apply the same
// color treatment to both states, retaining stored color IDs and their aliases.
const ORBS = [
  { image: amberImage, texture: amberTexture, filter: "hue-rotate(-16deg) saturate(.72) brightness(1.12)" },
  { image: blueImage, texture: blueTexture, filter: "hue-rotate(65deg) saturate(1.1) contrast(.75) brightness(1.5)" },
  { image: violetImage, texture: violetTexture, filter: "hue-rotate(12deg) saturate(.65) brightness(1.08)" },
  { image: violetImage, texture: violetTexture },
  { image: violetImage, texture: violetTexture, filter: "saturate(.3) brightness(1.16)" },
  { image: blueImage, texture: blueTexture, filter: "hue-rotate(80deg) saturate(1.15) brightness(1.3)" },
];
export const ORB_PALETTE = [
  { id: "brown", label: "Coral" }, { id: "green", label: "Sky" },
  { id: "red", label: "Lavender" }, { id: "violet", label: "Violet" },
  { id: "gray", label: "Pearl" }, { id: "blue", label: "Blue" },
] as const;
const COLOR_TEXTURE: Record<string, number> = { black: 5, brown: 0, red: 2, orange: 0, yellow: 0, green: 1, cyan: 1, blue: 5, violet: 3, magenta: 2, gray: 4 };
export function resolveOrbColor(color: string) { return ORB_PALETTE[COLOR_TEXTURE[color] ?? 5].id; }

export function OrbSurface({ color, sizePx }: { color: string; sizePx: number }) {
  const root = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const orb = ORBS[COLOR_TEXTURE[color] ?? 5];
  useEffect(() => {
    const node = root.current, target = canvas.current;
    if (!node || !target) return;
    const trigger = node.closest("button, a, [role='button']") ?? node.parentElement ?? node;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = typeof IntersectionObserver === "undefined";
    let hovered = trigger.matches(":hover"), focused = trigger.matches(":focus-visible");
    let disposed = false, generation = 0, starting = false;
    let stop: (() => void) | undefined;
    const sync = () => {
      const active = visible && !document.hidden && !preference.matches && (hovered || focused);
      node.dataset.hovered = String(hovered || focused);
      if (!active) {
        generation += 1; starting = false; stop?.(); stop = undefined; setReady(false);
        return;
      }
      if (stop || starting) return;
      starting = true;
      const current = ++generation;
      void import("./orb/orb-renderer").then(({ startOrbMotion }) => {
        if (disposed || generation !== current) return;
        starting = false;
        stop = startOrbMotion(target, orb.texture, sizePx * 228.44 / 259, () => {
          if (!disposed && generation === current) setReady(true);
        });
      }).catch(() => { if (generation === current) starting = false; });
    };
    const enter = () => { hovered = true; sync(); };
    const leave = () => { hovered = false; sync(); };
    const focus = () => { focused = trigger.matches(":focus-visible"); sync(); };
    const blur = (event: FocusEvent) => { if (!trigger.contains(event.relatedTarget as Node | null)) { focused = false; sync(); } };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0; sync();
    });
    observer?.observe(node);
    trigger.addEventListener("pointerenter", enter);
    trigger.addEventListener("pointerleave", leave);
    trigger.addEventListener("focusin", focus);
    trigger.addEventListener("focusout", blur);
    document.addEventListener("visibilitychange", sync);
    preference.addEventListener("change", sync);
    sync();
    return () => {
      disposed = true; generation += 1; stop?.(); observer?.disconnect();
      trigger.removeEventListener("pointerenter", enter);
      trigger.removeEventListener("pointerleave", leave);
      trigger.removeEventListener("focusin", focus);
      trigger.removeEventListener("focusout", blur);
      document.removeEventListener("visibilitychange", sync);
      preference.removeEventListener("change", sync);
    };
  }, [orb, sizePx]);
  return <span className="praxa-orb-surface" ref={root} data-ready={ready || undefined} data-orb-size={sizePx <= 22 ? "tiny" : sizePx <= 36 ? "small" : undefined} style={{ fontSize: sizePx * 228.44 / 259 }}>
    <span className="praxa-orb-surface__clip" style={{ filter: orb.filter }}>
      <img alt="" aria-hidden="true" className="praxa-orb-surface__image" src={orb.image} draggable={false} />
      <canvas aria-hidden="true" className="praxa-orb-surface__motion" ref={canvas} />
      <span className="praxa-orb-surface__grain"><span /></span>
    </span>
    <span className="praxa-orb-surface__hover-ring" />
  </span>;
}
