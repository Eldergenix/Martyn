/** Wind, glyph and pointer fields recovered from the observed public Claude landing texture.
 * Source: c9d397622-BbsKlRL8.js, reviewed 2026-10-15. */
export const HASH_GLSL = `
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float unit(uint h) { return float(h >> 8u) * (1.0 / 16777216.0); }
`;

export const NOISE_GLSL = `
float value(uint v) { return unit(pcg(v)) * 2.0 - 1.0; }
// Value noise on an integer lattice hashed with the visit's seed, from -1 to 1.
float noise(vec3 p, uint salt) {
  vec3 fl = floor(p), f = p - fl;
  ivec3 i = ivec3(fl);
  vec3 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  uint x0 = uint(i.x), x1 = uint(i.x + 1), y0 = uint(i.y), y1 = uint(i.y + 1);
  uint z0 = pcg(uint(i.z) ^ u_seed ^ salt), z1 = pcg(uint(i.z + 1) ^ u_seed ^ salt);
  uint a = pcg(y0 ^ z0), b = pcg(y1 ^ z0), c = pcg(y0 ^ z1), d = pcg(y1 ^ z1);
  return mix(
    mix(mix(value(x0 ^ a), value(x1 ^ a), w.x), mix(value(x0 ^ b), value(x1 ^ b), w.x), w.y),
    mix(mix(value(x0 ^ c), value(x1 ^ c), w.x), mix(value(x0 ^ d), value(x1 ^ d), w.x), w.y),
    w.z);
}
`;

export const TAP_GLSL = `
uniform float u_now;
uniform int u_tapCount;
// Each: where, when, and how hard.
uniform vec4 u_taps[6];
// How far out a heart's outline lies in a direction (a unit vector, y down), against a circle's 1.
float heart(vec2 u) {
  float k = -u.x * u.x * u.y * u.y * u.y;
  float c = sign(k) * pow(abs(k), 1.0 / 3.0);
  float r = 1.0;
  for (int i = 0; i < 6; i++) r = sqrt(max(0.05, 1.0 + c * pow(r, 5.0 / 3.0)));
  return r;
}
// At a place: the air's push in CSS pixels (xy), the wind raised or lowered (z), how roused (w). Out: a ripple's colour (x), its afterlight (y).
vec4 tapsAt(vec2 p, out vec2 glow) {
  vec4 sum = vec4(0.0);
  glow = vec2(0.0);
  // A click is a blow: a front runs out and slows, trough and weaker crest behind, shoving the air outward. Less than nothing: a heart.
  for (int i = 0; i < 6; i++) {
    if (i >= u_tapCount) break;
    vec4 tap = u_taps[i];
    float age = u_now - tap.z;
    vec2 away = p - tap.xy;
    float d = length(away);
    float reach = tap.w < 0.0 ? d / heart(away / max(d, 1.0)) : d;
    float behind = 620.0 * (1.0 - exp(-age / 1.3)) - reach;
    float width = 85.0 + 60.0 * age;
    float front = smoothstep(-16.0, 10.0, behind) * exp(-behind * behind / (width * width));
    float swell = abs(tap.w) * exp(-age / 1.5) * front;
    sum.xy += (away / max(d, 1.0)) * (44.0 * swell);
    sum.z += 1.9 * swell * (0.25 + 0.75 * cos(behind * (6.2831853 / 130.0)));
    sum.w += swell;
    // Far ahead of the front the fade would overflow, and nothing times that is not nothing.
    float trail = smoothstep(0.0, 70.0, behind) * exp(-max(behind, 0.0) / 260.0);
    glow.x += abs(tap.w) * (exp(-age / 1.0) * front + 0.7 * exp(-age / 1.3) * trail);
    glow.y += abs(tap.w) * (1.0 - exp(-age / 0.2)) * exp(-age / 1.2) * trail;
  }
  return sum;
}
`;

export const WAKE_GLSL = `
uniform int u_wakeCount;
// Each stretch of the hand's path: its middle, how warm it is by now, and one over the square of how far that reaches.
uniform vec4 u_wakes[48];
// And which way it runs (xy), with half its length (z).
uniform vec4 u_ways[48];
// A moving hand warms the air where it is and cools behind in a short tail. No front, no push: ripples are a click's.
float warmthAt(vec2 p) {
  float warmth = 0.0;
  for (int i = 0; i < 48; i++) {
    if (i >= u_wakeCount) break;
    vec4 wake = u_wakes[i];
    vec3 way = u_ways[i].xyz;
    // Each is a stretch of the path, not a point on it, so that the quickest stroke still leaves one trail.
    vec2 away = p - wake.xy;
    away -= way.xy * clamp(dot(away, way.xy), -way.z, way.z);
    warmth += wake.z * exp(-dot(away, away) * wake.w);
  }
  // However hard the air is stirred, it is only ever warmed so far.
  return 1.0 - exp(-1.5 * warmth);
}
`;
