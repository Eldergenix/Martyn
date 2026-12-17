import { HASH_GLSL, NOISE_GLSL, TAP_GLSL, WAKE_GLSL } from './shader-functions';

export const FIELD_VERTEX = `#version 300 es
precision highp float;
precision highp int;
uniform uint u_seed;
uniform float u_time;
uniform vec4 u_wind;
uniform vec2 u_canvasCss;
out vec4 v_air;
${HASH_GLSL}
${NOISE_GLSL}
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
  vec2 heading = vec2(cos(u_wind.x), sin(u_wind.x));
  // It surges and slackens as it goes.
  float carried = u_wind.y * (u_time + 1.0 * noise(vec3(u_time * 0.09, 3.7, 0.0), 0x58u));
  v_air = vec4(heading, carried, 0.58 * (abs(heading.x) * u_canvasCss.x + abs(heading.y) * u_canvasCss.y));
}
`;

export const FIELD_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform uint u_seed;
uniform vec2 u_sampleCss, u_originCss, u_paneCss;
uniform float u_time, u_reveal;
// The wind: its heading, its speed, and the length and width of a gust.
uniform vec4 u_wind;
// How far its path is bent and the size of a bend; then how much lull lies between gusts, and how streaked a gust is.
uniform vec4 u_gust;
// A gust's shape: how broken its outline, how sharp its start, how far the air curls, how many strands trail it.
uniform vec4 u_shape;
// How far behind itself a gust fades out, 0 to 1; and how far gusts keep to the crests of the wind's long swells.
uniform float u_tail, u_sweep;
// How fast a gust changes shape as it travels, against a slow 1.
uniform float u_morph;
in vec4 v_air;
out vec4 o;

const float TAU = 6.2831853;
const vec2 CALM = vec2(250.0, 80.0);
const float CALM_LEFT = 0.3;
const float CARD_Y = 0.45;
${HASH_GLSL}
${NOISE_GLSL}
${TAP_GLSL}
${WAKE_GLSL}

// Gradient noise on the same lattice, about -1 to 1: it crosses zero between every pair of points, so it has no soft blobs.
vec3 slope(uint v) {
  uint h = pcg(v);
  return vec3(float(h & 1023u), float((h >> 10u) & 1023u), float((h >> 20u) & 1023u)) * (2.0 / 1023.0) - 1.0;
}
float swirl(vec3 p, uint salt) {
  vec3 fl = floor(p), f = p - fl;
  ivec3 i = ivec3(fl);
  vec3 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  uint x0 = uint(i.x), x1 = uint(i.x + 1), y0 = uint(i.y), y1 = uint(i.y + 1);
  uint z0 = pcg(uint(i.z) ^ u_seed ^ salt), z1 = pcg(uint(i.z + 1) ^ u_seed ^ salt);
  uint a = pcg(y0 ^ z0), b = pcg(y1 ^ z0), c = pcg(y0 ^ z1), d = pcg(y1 ^ z1);
  return 1.5 * mix(
    mix(mix(dot(slope(x0 ^ a), f), dot(slope(x1 ^ a), f - vec3(1.0, 0.0, 0.0)), w.x),
        mix(dot(slope(x0 ^ b), f - vec3(0.0, 1.0, 0.0)), dot(slope(x1 ^ b), f - vec3(1.0, 1.0, 0.0)), w.x), w.y),
    mix(mix(dot(slope(x0 ^ c), f - vec3(0.0, 0.0, 1.0)), dot(slope(x1 ^ c), f - vec3(1.0, 0.0, 1.0)), w.x),
        mix(dot(slope(x0 ^ d), f - vec3(0.0, 1.0, 1.0)), dot(slope(x1 ^ d), f - vec3(1.0)), w.x), w.y),
    w.z);
}

// The gusts in the wind's own frame: longer along it than across, four sizes travelling nearly together, and thin strands between.
float gustsAt(vec2 at, float carried) {
  float gain = mix(0.38, 0.62, u_shape.x);
  float gust = 0.0, weight = 1.0, power = 0.0;
  vec2 size = vec2(0.85, 0.75) * u_wind.zw;
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    gust += weight * swirl(vec3((at.x - carried * (1.0 + 0.1 * k)) / size.x, at.y / size.y, u_morph * u_time * (0.03 + 0.018 * k) + 11.0 * k), 0x60u + uint(i));
    power += weight * weight;
    weight *= gain;
    size *= vec2(0.5, 0.58);
  }
  float strand = 1.0 - abs(swirl(vec3((at.x - 1.15 * carried) / (0.7 * u_wind.z), at.y / (0.95 * u_wind.w), u_morph * u_time * 0.05 + 2.0), 0x66u));
  // Long swells, about one to the pane: gusts gather on a crest, so what is lit keeps together and the pane is seldom full or empty.
  float span = v_air.w;
  // A crest runs now ahead of its time and now behind it, by up to half the way to the next: it keeps no beat.
  float swell = cos((at.x - carried + 0.5 * span * noise(vec3(u_time * 0.045, at.y / (2.5 * u_wind.w), 7.0), 0x67u)) * (TAU / span));
  return gust * inversesqrt(power) + u_shape.w * 0.5 * (strand * strand * strand - 0.35) + u_sweep * swell;
}

void main() {
  vec2 p = u_originCss + gl_FragCoord.xy * u_sampleCss;
  vec2 heading = v_air.xy;
  vec2 across = vec2(-heading.y, heading.x);
  // What the hand has done here, read a little off true, so that a ripple's outline is never a drawn circle.
  vec4 hand = vec4(0.0);
  float warm = 0.0;
  if (u_tapCount + u_wakeCount > 0) {
    vec2 near = p + 24.0 * vec2(
      noise(vec3(p / 95.0, u_now * 0.12), 0x71u),
      noise(vec3(p / 95.0 + 9.1, u_now * 0.12 + 4.0), 0x72u));
    vec2 glow;
    hand = tapsAt(near, glow);
    // The warmth lights the characters by itself, calm air or not; a little of it also raises whatever wind is passing.
    warm = warmthAt(near);
    hand.zw += vec2(0.25, 0.05) * warm;
  }
  // Air that has been pushed shows here what was over there.
  vec2 from = p - hand.xy;
  // The wind's path bends, slowly, and what it carries bends with it.
  vec2 turn = vec2(
    noise(vec3(from / u_gust.y, u_time * 0.04), 0x51u),
    noise(vec3(from / u_gust.y + 17.3, u_time * 0.04 + 5.0), 0x52u));
  vec2 bent = from + u_gust.x * turn;
  vec2 q = vec2(dot(bent, heading), dot(bent, across));
  float carried = v_air.z;

  // The air curls as it travels: small eddies carried on large, and every gust's outline dragged through both.
  vec2 riding = vec2(q.x - 0.85 * carried, q.y);
  float eddySize = 1.15 * u_wind.w, fineSize = 0.38 * u_wind.w;
  vec2 eddy = vec2(
    swirl(vec3(riding / eddySize, u_morph * u_time * 0.04), 0x59u),
    swirl(vec3(riding / eddySize + 31.7, u_morph * u_time * 0.04 + 3.0), 0x5au));
  vec2 folded = riding + u_shape.z * 0.9 * u_wind.w * eddy;
  vec2 fine = vec2(
    swirl(vec3(folded / fineSize, u_morph * u_time * 0.06), 0x5bu),
    swirl(vec3(folded / fineSize + 13.1, u_morph * u_time * 0.06 + 7.0), 0x5cu));
  // And the smallest folds, two or three rows of characters across, so that no edge runs straight down the rows.
  vec2 creased = (folded + 0.3 * u_wind.w * fine) / 24.0;
  vec2 tiny = vec2(
    swirl(vec3(creased, u_time * 0.07), 0x5du),
    swirl(vec3(creased + 5.3, u_time * 0.07 + 1.0), 0x5eu));
  // Roused air curls further.
  vec2 pull = u_shape.z * (1.0 + 0.9 * min(hand.w, 1.5)) * (u_wind.w * (0.9 * eddy + 0.3 * fine) + u_shape.x * 30.0 * tiny);
  vec2 curled = q + pull;
  vec2 blows = normalize(heading + 0.6 * turn + hand.xy / 14.0 + u_shape.z * ((0.45 * eddy.x + 0.25 * fine.x) * heading + (0.45 * eddy.y + 0.25 * fine.y) * across));

  float still = gustsAt(curled, carried);
  float field = still + hand.z;

  // Light begins at once on the side a gust is heading for and thins out behind, so a still frame shows which way the wind goes.
  float level = mix(0.02, 0.82, u_gust.z);
  float band = mix(0.26, 0.03, u_shape.y);
  // Under this nothing shows, whatever lies ahead; and that is most of the pane, where the rest is not worked out.
  bool blowing = field > level - band - 0.55 * u_tail;
  float strength = 0.0, streaks = 0.0;
  if (blowing || warm > 0.0) {
    // Within a gust, thin quick streaks, as wind draws on water.
    float thread = noise(vec3((curled.x - carried * 1.6) / 140.0, curled.y / 30.0, u_time * 0.16), 0x57u);
    streaks = 1.0 - smoothstep(0.0, 0.5, abs(thread));
  }
  if (blowing) {
    float ahead = gustsAt(curled + vec2(56.0, 0.0), carried);
    float leaving = smoothstep(-0.05, 0.07, ahead - still);
    float lit = smoothstep(level - band - 0.55 * u_tail * leaving, level + band, field);
    float broad = lit * lit * mix(0.45, 1.0, clamp((field - level) / 0.45, 0.0, 1.0)) * (0.82 + 0.18 * fine.y);
    strength = broad * mix(1.0, 0.25 + 0.95 * streaks, u_gust.w);
  }
  if (warm > 0.0) {
    // Where the hand has warmed the air it shows, wind or no wind, in the air's own fine grain, which drifts with it.
    float grain = 0.55 * fine.y + 0.45 * tiny.x + 0.3 * (streaks - 0.4);
    strength = 1.0 - (1.0 - strength) * (1.0 - 0.85 * warm * smoothstep(-0.5, 0.25, grain));
  }

  // Thinner behind the content.
  vec2 e = (p - vec2(0.5 * u_paneCss.x, CARD_Y * u_paneCss.y)) / CALM;
  float calm = 1.0 - (1.0 - CALM_LEFT) * exp(-0.9 * dot(e, e));
  // What the hand does shows at once, however little of the wind has arrived.
  float shown = max(u_reveal, min(1.0, 2.0 * hand.w + warm));
  o = vec4(strength * calm * shown, blows * 0.5 + 0.5, calm * shown);
}
`;
