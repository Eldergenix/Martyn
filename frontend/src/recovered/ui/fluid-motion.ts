import { isMotionReduced } from "../shared/motion-preference";

// Fluid Functionalism's three spring tiers, adapted to the renderer's native
// animation API. A sampled critical spring provides interruption-safe easing
// without introducing a second React animation runtime.
const criticalSpring = `linear(${Array.from({ length: 31 }, (_, index) => {
  const time = index / 30;
  const position = (1 - (1 + 8 * time) * Math.exp(-8 * time)) / (1 - 9 * Math.exp(-8));
  return position.toFixed(5);
}).join(", ")})`;

export const FLUID_MOTION = {
  fast: { duration: 80, exit: 60, easing: criticalSpring },
  moderate: { duration: 160, exit: 120, easing: criticalSpring },
  slow: { duration: 240, exit: 160, easing: criticalSpring },
} as const;

export function animateFluid(element: HTMLElement, keyframes: Keyframe[], tier: keyof typeof FLUID_MOTION = "moderate", options?: KeyframeAnimationOptions): Animation | null {
  if (isMotionReduced() || typeof element.animate !== "function") return null;
  return element.animate(keyframes, { duration: FLUID_MOTION[tier].duration, easing: FLUID_MOTION[tier].easing, ...options });
}
