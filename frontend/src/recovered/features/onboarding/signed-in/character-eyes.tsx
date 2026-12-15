import { useEffect, useRef, useState } from "react";
import type { OnboardingCharacterState } from "./scene";

type EyePose = { upper: number; lower: number; bend: number; slant: number; width: number };
const OPEN: EyePose = { upper: 1, lower: 1, bend: 0, slant: 0, width: 1 };
const SMILE: EyePose = { ...OPEN, upper: 0, lower: 0, bend: -1 };
const REST: EyePose = { ...OPEN, upper: 0, lower: 0 };

function expression(state: OnboardingCharacterState, engaged: boolean): readonly [EyePose, EyePose] {
  const both = (pose: EyePose): readonly [EyePose, EyePose] => [pose, pose];
  switch (state) {
    case "sleeping": case "powering-down": return both(REST);
    case "happy": case "excited": case "laughing": case "celebrate": case "proud": return both(SMILE);
    case "sad": return both({ ...REST, bend: .65 });
    case "playful": return [OPEN, SMILE];
    case "surprised": case "scared": case "alerting": return both({ ...OPEN, upper: 1.2, lower: 1.2, width: 1.12 });
    case "thinking": case "confused": return [{ ...OPEN, upper: .18, lower: .65 }, { ...OPEN, upper: .55, lower: .9 }];
    case "angry": case "suspicious": return [{ ...OPEN, upper: .12, lower: .5, slant: .4 }, { ...OPEN, upper: .12, lower: .5, slant: -.4 }];
    case "drowsy": case "bored": return both({ ...OPEN, upper: .08, lower: .35 });
    case "shy": return both({ ...REST, bend: -.45 });
    case "working": case "writing": case "searching": return both({ ...OPEN, upper: .55, lower: .9 });
    case "curious": return [OPEN, { ...OPEN, upper: 1.2, lower: 1.1 }];
    default: return both(engaged && (state === "idle" || state === "listening") ? SMILE : OPEN);
  }
}

function eyePath(width: number, height: number, pose: EyePose): string {
  const w = width * pose.width, slant = pose.slant * width;
  const top = (pose.bend * width - pose.upper * height) * 4 / 3;
  const bottom = (pose.bend * width + pose.lower * height) * 4 / 3;
  // Matching cubic segments let ovals morph into half lids, arches and lines.
  return `M${-w} ${-slant}C${-w} ${top - slant} ${w} ${top + slant} ${w} ${slant}C${w} ${bottom + slant} ${-w} ${bottom - slant} ${-w} ${-slant}Z`;
}

export function CharacterEyes({ state, sizePx, paused }: { state: OnboardingCharacterState; sizePx: number; paused: boolean }) {
  const root = useRef<SVGGElement>(null);
  const [engaged, setEngaged] = useState(false);
  const width = Math.max(10, Math.min(18, .78 * 259 / sizePx));
  const height = 3 * Math.max(7, Math.min(12, .55 * 259 / sizePx));
  const stroke = Math.max(4, Math.min(7, .45 * 259 / sizePx));
  const poses = expression(state, !paused && engaged);
  const canBlink = poses.some(pose => pose.upper + pose.lower > 0);

  useEffect(() => {
    const node = root.current, avatar = node?.ownerSVGElement?.parentElement;
    if (!node || !avatar || paused) return;
    const trigger = avatar.closest("button, a, [role='button']") ?? avatar;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = typeof IntersectionObserver === "undefined";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let animations: Animation[] = [];
    let disposed = false;
    const active = () => !disposed && visible && !document.hidden && !preference.matches && node.isConnected;
    const stop = () => {
      clearTimeout(timer); timer = undefined;
      animations.forEach(animation => animation.cancel()); animations = [];
    };
    const schedule = (delay: number) => {
      if (!canBlink || !active() || timer !== undefined) return;
      timer = setTimeout(blink, delay);
    };
    const blink = () => {
      timer = undefined;
      if (!active()) return;
      animations.forEach(animation => animation.cancel()); animations = [];
      node.querySelectorAll<SVGGElement>(".praxa-orb-eye__lid").forEach((lid, index) => {
        // Fast lid closure, a short closed hold, then a gentler reopening.
        const options = { duration: 270, delay: index * 12, easing: "ease-in-out" };
        animations.push(lid.animate([
          { transform: "scaleY(1)", opacity: 1, offset: 0 },
          { transform: "scaleY(.2)", opacity: 1, offset: .2 },
          { transform: "scaleY(.025)", opacity: 0, offset: .28 },
          { transform: "scaleY(.025)", opacity: 0, offset: .42 },
          { transform: "scaleY(1)", opacity: 1, offset: 1 },
        ], options));
        const line = lid.nextElementSibling;
        if (line) animations.push(line.animate([
          { opacity: 0, offset: 0 }, { opacity: 1, offset: .28 },
          { opacity: 1, offset: .42 }, { opacity: 0, offset: 1 },
        ], options));
      });
      // A brief second blink occasionally breaks up the otherwise quiet rhythm.
      schedule(Math.random() < .14 ? 440 : 2800 + Math.random() * 3600);
    };
    const sync = () => {
      if (active()) schedule(1400 + Math.random() * 2400);
      else stop();
    };
    const updateEngagement = () => setEngaged(trigger.matches(":hover, :focus-visible"));
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
      sync();
    });
    observer?.observe(avatar);
    document.addEventListener("visibilitychange", sync);
    preference.addEventListener("change", sync);
    trigger.addEventListener("pointerenter", updateEngagement);
    trigger.addEventListener("pointerleave", updateEngagement);
    trigger.addEventListener("focusin", updateEngagement);
    trigger.addEventListener("focusout", updateEngagement);
    updateEngagement();
    sync();
    return () => {
      disposed = true; stop(); observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      preference.removeEventListener("change", sync);
      trigger.removeEventListener("pointerenter", updateEngagement);
      trigger.removeEventListener("pointerleave", updateEngagement);
      trigger.removeEventListener("focusin", updateEngagement);
      trigger.removeEventListener("focusout", updateEngagement);
    };
  }, [canBlink, paused]);

  return <g ref={root} className="praxa-orb-eyes" data-eyes-paused={paused || undefined} data-eye-expression={!paused && engaged && (state === "idle" || state === "listening") ? "happy" : state}>
    {poses.map((pose, index) => <g key={index} transform={`translate(${114.2705 + (index === 0 ? -29 : 29)} ${114.2705 - 8})`}>
      <g className="praxa-orb-eye__lid">
        <path className="praxa-orb-eye__shape" d={eyePath(width, height, pose)} style={{ d: `path("${eyePath(width, height, pose)}")`, strokeWidth: pose.upper + pose.lower === 0 ? stroke : 0 }} fill="#fff" stroke="#fff" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <path className="praxa-orb-eye__closed" d={`M${-width} 0H${width}`} fill="none" stroke="#fff" strokeWidth={stroke} strokeLinecap="round" opacity="0" />
    </g>)}
  </g>;
}
