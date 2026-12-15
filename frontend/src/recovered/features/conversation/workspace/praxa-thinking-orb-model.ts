// Motion and liquid rendering constants copied from the actual Praxa mobile
// chat indicator: src/components/chat/dark-thinking-dots-model.ts. Units are
// points and seconds. Keep its opening, pulses, crossings, and glow together.
export const DARK_THINKING_DOTS = {
  count: 6,
  ringRadius: 9.022,
  spin: 0.75,
  origin: 0,
  pulse: { period: 1.1, step: 0.148, peak: 0.55, min: 1.213, max: 2.597 },
  entry: { wd: 6.059, sigma: 3.484, fade: 0.18 },
  shuffle: {
    first: 5.166,
    period: 5,
    lead: 0.184,
    go: [0, 0.186, 0.386],
    follow: [0.583, 0.782, 0.983],
    wd: 6.126,
    sigma: 3.29,
  },
  render: {
    reach: 1.744,
    edge: 0.593,
    stretch: 0.254,
    swellFrom: 1.439,
    swellTo: 3.27,
    glowGain: 0.345,
    glowFalloff: 2.073,
    ink: 252 / 255,
  },
  extent: 25,
  stillTime: 2.4,
} as const;

export const DARK_THINKING_DOT_FLOATS = DARK_THINKING_DOTS.count * 4;
export const DARK_THINKING_EXIT_MS = 320;

export function springRemainder(u: number, wd: number, sigma: number): number {
  return Math.exp(-sigma * u) * (Math.cos(wd * u) + (sigma / wd) * Math.sin(wd * u));
}

export function darkThinkingOpening(t: number): number {
  const { wd, sigma } = DARK_THINKING_DOTS.entry;
  return t <= 0 ? 0 : 1 - springRemainder(t, wd, sigma);
}

export function darkThinkingFadeIn(t: number): number {
  const x = Math.min(1, Math.max(0, t / DARK_THINKING_DOTS.entry.fade));
  return x * x * (3 - 2 * x);
}

/** [x, y, radius, clockwise heading] for each of the six liquid dots. */
export function darkThinkingDotsAt<T extends number[] | Float32Array>(t: number, out: T): T {
  const { count, ringRadius, spin, origin, pulse, shuffle } = DARK_THINKING_DOTS;
  const opening = darkThinkingOpening(t) * ringRadius;
  const start = shuffle.first - shuffle.lead;
  const current = t >= start ? Math.floor((t - start) / shuffle.period) : -1;
  const swaps = Math.max(current, 0);
  const anchor = shuffle.first + current * shuffle.period;
  const leavers = current % 2 === 0 ? 0 : 3;
  for (let slot = 0; slot < count; slot++) {
    const heading = origin + (slot * Math.PI) / 3 + spin * t;
    let reach = 1;
    if (current >= 0) {
      const j = (slot - leavers + count) % count;
      const cross = j < 3 ? shuffle.go[j] : shuffle.follow[j - 3];
      const u = t - anchor - (cross - shuffle.lead);
      if (u >= 0) reach = 2 * springRemainder(u, shuffle.wd, shuffle.sigma) - 1;
    }
    const dot = (slot + 3 * swaps) % count;
    const phase = (2 * Math.PI * (t - pulse.peak - pulse.step * dot)) / pulse.period;
    const radius = pulse.min + ((pulse.max - pulse.min) * (1 + Math.cos(phase))) / 2;
    const r = reach * opening;
    out[slot * 4] = r * Math.cos(heading);
    out[slot * 4 + 1] = r * Math.sin(heading);
    out[slot * 4 + 2] = radius;
    out[slot * 4 + 3] = heading;
  }
  return out;
}
