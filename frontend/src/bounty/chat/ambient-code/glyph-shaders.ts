import { HASH_GLSL, TAP_GLSL } from './shader-functions';

export const GLYPH_VERTEX = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D u_boxes;
uniform highp sampler2D u_sequence;
uniform highp sampler2D u_wind;
uniform ivec2 u_grid, u_cell, u_buffer;
uniform uint u_seed;
uniform float u_time, u_fill, u_flick;
uniform int u_count;
// The first cell's middle, and a cell's size, in CSS pixels of the pane.
uniform vec4 u_cellCss;
out vec2 v_shift;
out vec4 v_box;
out vec2 v_glow;
const ivec2 CORNER[6] = ivec2[6](ivec2(0, 0), ivec2(1, 0), ivec2(0, 1), ivec2(0, 1), ivec2(1, 0), ivec2(1, 1));
const ivec2 SAMPLES = ivec2(1, 2);
${HASH_GLSL}
${TAP_GLSL}
void none() {
  gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
  v_shift = vec2(0.0);
  v_box = vec4(0.0);
  v_glow = vec2(0.0);
}
void main() {
  int id = gl_VertexID / 6;
  ivec2 c = ivec2(id % u_grid.x, id / u_grid.x);
  uint cell = pcg((uint(c.x) * 0x9E3779B9u) ^ pcg(uint(c.y) ^ u_seed));
  if (unit(cell) >= u_fill) {
    none();
    return;
  }
  // Each cell steps through the set at its own pace, from its own place in it.
  uint pace = pcg(cell);
  int steps = int(floor(u_time * u_flick * (0.6 + 0.8 * unit(pace)) + unit(pcg(pace))));
  vec2 glow = vec2(0.0);
  if (u_tapCount > 0) {
    // A roused cell runs on through its set, and back as it settles.
    steps += int(floor(6.0 * tapsAt(u_cellCss.xy + vec2(c) * u_cellCss.zw, glow).w + unit(pcg(pace ^ 0x33u))));
    // Every cell glows with its neighbours, some a little more than others.
    glow *= 0.65 + 0.35 * unit(pcg(pace ^ 0x51u));
  }
  if (true && glow.x < 0.04 && glow.y < 0.015) {
    // No wind at the cell's samples or those around them: only its resting light is left, which cannot be seen.
    ivec2 first = c * SAMPLES, last = u_grid * SAMPLES - 1;
    float most = 0.0;
    for (int y = -1; y <= SAMPLES.y; y++) {
      for (int x = -1; x <= SAMPLES.x; x++) {
        most = max(most, texelFetch(u_wind, clamp(first + ivec2(x, y), ivec2(0), last), 0).r);
      }
    }
    if (most == 0.0) {
      none();
      return;
    }
  }
  int g = int(texelFetch(u_sequence, ivec2((int(cell >> 8u) + steps) % u_count, 0), 0).r * 255.0 + 0.5);
  uvec4 box = texelFetch(u_boxes, ivec2(g, 0), 0);
  ivec2 origin = c * u_cell;
  ivec2 px = origin + ivec2(box.xy) + CORNER[gl_VertexID - id * 6] * ivec2(box.zw);
  ivec2 home = ivec2(g & 15, g >> 4) * u_cell;
  v_shift = vec2(home - origin);
  v_box = vec4(home, home + u_cell - 1);
  v_glow = glow;
  vec2 n = vec2(px) / vec2(u_buffer) * 2.0 - 1.0;
  gl_Position = vec4(n.x, -n.y, 0.0, 1.0);
}
`;

export const GLYPH_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_shift;
in vec4 v_box;
in vec2 v_glow;
uniform highp sampler2D u_atlas;
uniform highp sampler2D u_wind;
uniform vec3 u_color, u_glowColor;
uniform ivec2 u_buffer;
uniform float u_friction, u_glowAmount, u_inkAlpha;
uniform float u_metal;
out vec4 o;
const float REST = 0.03;
const float HEAD = 3.0;
// Light theme: the click glow is brushed silver instead of blue.
const vec3 SILVER_SHADOW = vec3(0.420, 0.455, 0.502);    // #6b7480
const vec3 SILVER = vec3(0.604, 0.639, 0.678);           // #9aa3ad
const vec3 SILVER_HIGHLIGHT = vec3(0.902, 0.918, 0.933); // #e6eaee
// Edges facing the push catch the light; a narrow diagonal sheen slides with the ripple as a glint.
vec3 silver(float facing, vec2 px, float glow) {
  // On a light page metal reads from its darker body, so the body stays near the shadow tone.
  vec3 metal = mix(SILVER_SHADOW, SILVER, smoothstep(0.3, 0.95, facing));
  float sheen = pow(0.5 + 0.5 * sin((px.x + px.y) * 0.04 - glow * 6.0), 14.0);
  return mix(metal, SILVER_HIGHLIGHT, clamp(0.75 * sheen + 0.15 * facing, 0.0, 1.0));
}
ivec4 box;
float inkAt(ivec2 at) { return texelFetch(u_atlas, clamp(at, box.xy, box.zw), 0).r; }
void main() {
  box = ivec4(floor(v_box + 0.5));
  ivec2 px = ivec2(int(gl_FragCoord.x), u_buffer.y - 1 - int(gl_FragCoord.y));
  ivec2 at = px + ivec2(floor(v_shift + 0.5));
  float ink = inkAt(at);
  if (ink <= 0.0) { o = vec4(0.0); return; }
  vec4 wind = texture(u_wind, (vec2(px) + 0.5) / vec2(u_buffer));
  vec2 blows = wind.gb * 2.0 - 1.0;
  // Which way the stroke's edge faces: into the ink from the side the wind arrives on is a face to the wind.
  vec2 rise = vec2(inkAt(at + ivec2(1, 0)) - inkAt(at - ivec2(1, 0)), inkAt(at + ivec2(0, 1)) - inkAt(at - ivec2(0, 1)));
  float steep = length(rise);
  float facing = steep > 0.02 ? max(0.0, dot(rise / steep, blows)) : 0.35;
  float caught = mix(1.0, 0.45 + 1.1 * facing, u_friction);
  float light = min(1.0, wind.r * caught) + REST * wind.a;
  // The colour comes in whole and goes out quickly: halfway between it and the plain ink is only mud.
  float tint = smoothstep(0.04, 0.3, u_glowAmount * v_glow.x);
  // The canvas is shown HEAD times stronger and the plain light drawn as much weaker, which leaves a glow room above it.
  float bright = min(1.0, light) * mix(u_inkAlpha, HEAD, tint);
  float left = u_glowAmount * 0.3 * v_glow.y * wind.a;
  float a = ink * min(1.0, (bright + left) / HEAD);
  vec3 glow = mix(u_glowColor, silver(facing, vec2(px), v_glow.x), u_metal);
  o = vec4((mix(u_color, glow, tint) * bright + glow * left) / (bright + left + 0.0001) * a, a);
}
`;
