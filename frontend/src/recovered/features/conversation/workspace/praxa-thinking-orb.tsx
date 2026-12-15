import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { DARK_THINKING_DOTS, DARK_THINKING_DOT_FLOATS, DARK_THINKING_EXIT_MS, darkThinkingDotsAt, darkThinkingFadeIn } from "./praxa-thinking-orb-model";
import "./praxa-thinking-orb.css";
import { isMotionReduced, subscribeToMotionPreference } from "../../../shared/motion-preference";

export { DARK_THINKING_EXIT_MS } from "./praxa-thinking-orb-model";

const MIN_FRAME_MS = 15;
const R = DARK_THINKING_DOTS.render;
// This is the mobile Skia shader with only GLSL syntax/coordinate conversion.
const FRAGMENT_SHADER = `
precision highp float;
uniform vec2 pixelSize;
uniform vec2 pixelRatio;
uniform vec2 center;
uniform float scale;
uniform float opacity;
uniform vec4 dots[6];
void main() {
  vec2 xy = vec2(gl_FragCoord.x, pixelSize.y - gl_FragCoord.y) / pixelRatio;
  vec2 p = (xy - center) / scale;
  float field = 0.0;
  float glow = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 d = dots[i];
    float swell = clamp((d.z - ${R.swellFrom}) / ${R.swellTo - R.swellFrom}, 0.0, 1.5);
    float stretch = sqrt(1.0 + ${R.stretch} * swell);
    vec2 radial = vec2(cos(d.w), sin(d.w));
    vec2 q = p - d.xy;
    float along = dot(q, vec2(-radial.y, radial.x)) / stretch;
    float across = dot(q, radial) * stretch;
    float dist = length(vec2(along, across));
    field += exp((d.z - dist) / ${R.reach});
    glow += ${R.glowGain} * max(d.z - ${R.swellFrom}, 0.0)
      * exp(-max(dist - d.z, 0.0) / ${R.glowFalloff});
  }
  float edge = clamp(0.5 + log(max(field, 1e-6)) * ${R.reach} / ${2 * R.edge}, 0.0, 1.0);
  float core = edge * edge * (3.0 - 2.0 * edge);
  float light = (1.0 - (1.0 - core) * (1.0 - min(glow, 1.0))) * ${R.ink} * opacity;
  gl_FragColor = vec4(light);
}`;

interface OrbRendererResources {
  program: WebGLProgram;
  buffer: WebGLBuffer;
  uniforms: Record<"pixelSize" | "pixelRatio" | "center" | "scale" | "opacity" | "dots", WebGLUniformLocation>;
}

interface OrbRenderer {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  resources: OrbRendererResources | null;
  contextLost: boolean;
}

interface OrbSurface {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  dots: Float32Array;
  scale: number;
  origin: number;
  leavingAt: number | null;
  exitFinished: boolean;
  reduced: boolean;
  paused: boolean;
  visible: boolean;
}

// One shader context and clock serve the visible orbs in every chat/list. This
// avoids the browser's context limit when several agents are thinking together.
let renderer: OrbRenderer | null | undefined;
const surfaces = new Set<OrbSurface>();
let frame: number | null = null;
let lastFrame = 0;

function createRendererResources(gl: WebGLRenderingContext): OrbRendererResources | null {
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const shaders: WebGLShader[] = [];
  let complete = false;
  try {
    if (!program || !buffer) return null;
    for (const [type, source] of [[gl.VERTEX_SHADER, "attribute vec2 position; void main() { gl_Position = vec4(position, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]] as const) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    if (position < 0) return null;
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const uniforms = {} as OrbRendererResources["uniforms"];
    for (const name of ["pixelSize", "pixelRatio", "center", "scale", "opacity", "dots"] as const) {
      const location = gl.getUniformLocation(program, name === "dots" ? "dots[0]" : name);
      if (location == null) return null;
      uniforms[name] = location;
    }
    complete = true;
    return { program, buffer, uniforms };
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
    if (!complete) {
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    }
  }
}

function releaseRendererResources(owner: OrbRenderer) {
  const resources = owner.resources;
  owner.resources = null;
  if (!resources) return;
  owner.gl.deleteBuffer(resources.buffer);
  owner.gl.deleteProgram(resources.program);
}

function createRenderer(): OrbRenderer | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;
  const resources = createRendererResources(gl);
  if (!resources) return null;
  const owner: OrbRenderer = { canvas, gl, resources, contextLost: false };
  canvas.addEventListener("webglcontextlost", event => {
    if (renderer !== owner || renderer.gl !== gl) return;
    event.preventDefault();
    owner.contextLost = true;
    releaseRendererResources(owner);
    for (const surface of surfaces) paint(surface, Date.now());
    scheduleFrame();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    if (renderer !== owner || renderer.gl !== gl || !owner.contextLost) return;
    owner.contextLost = false;
    owner.resources = createRendererResources(gl);
    for (const surface of surfaces) paint(surface, Date.now());
    scheduleFrame();
  });
  return owner;
}

/** Same liquid field in a settled pose if the GPU renderer is unavailable. */
function paintSoftware(surface: OrbSurface, opacity: number) {
  const { context, canvas, dots, scale } = surface;
  darkThinkingDotsAt(DARK_THINKING_DOTS.stillTime, dots);
  const pixels = context.createImageData(canvas.width, canvas.height);
  const ratio = canvas.width / (DARK_THINKING_DOTS.extent * scale * 2);
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
    const px = ((x + 0.5) / ratio - DARK_THINKING_DOTS.extent * scale) / scale;
    const py = ((y + 0.5) / ratio - DARK_THINKING_DOTS.extent * scale) / scale;
    let field = 0, glow = 0;
    for (let i = 0; i < DARK_THINKING_DOT_FLOATS; i += 4) {
      const radius = dots[i + 2], heading = dots[i + 3];
      const stretch = Math.sqrt(1 + R.stretch * Math.min(1.5, Math.max(0, (radius - R.swellFrom) / (R.swellTo - R.swellFrom))));
      const qx = px - dots[i], qy = py - dots[i + 1];
      const along = (-qx * Math.sin(heading) + qy * Math.cos(heading)) / stretch;
      const across = (qx * Math.cos(heading) + qy * Math.sin(heading)) * stretch;
      const distance = Math.hypot(along, across);
      field += Math.exp((radius - distance) / R.reach);
      glow += R.glowGain * Math.max(radius - R.swellFrom, 0) * Math.exp(-Math.max(distance - radius, 0) / R.glowFalloff);
    }
    const edge = Math.min(1, Math.max(0, 0.5 + Math.log(Math.max(field, 1e-6)) * R.reach / (2 * R.edge)));
    const core = edge * edge * (3 - 2 * edge);
    const index = (y * canvas.width + x) * 4;
    pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = 255;
    pixels.data[index + 3] = (1 - (1 - core) * (1 - Math.min(glow, 1))) * R.ink * opacity * 255;
  }
  context.putImageData(pixels, 0, 0);
}

function paint(surface: OrbSurface, now: number) {
  if (renderer === undefined) renderer = createRenderer();
  const extent = DARK_THINKING_DOTS.extent * surface.scale;
  const size = extent * 2;
  const pixels = Math.max(1, Math.ceil(size * (window.devicePixelRatio || 1)));
  if (surface.canvas.width !== pixels) surface.canvas.width = surface.canvas.height = pixels;
  const resources = renderer?.resources;
  const still = surface.paused || surface.reduced || document.hidden || !surface.visible || !resources;
  const t = still ? DARK_THINKING_DOTS.stillTime : Math.max(0, (now - surface.origin) / 1000);
  const exitProgress = surface.leavingAt == null ? 0 : Math.min(1, Math.max(0, (now - surface.leavingAt) / DARK_THINKING_EXIT_MS));
  surface.exitFinished = exitProgress === 1;
  const opacity = (still ? 1 : darkThinkingFadeIn(t)) * (1 - exitProgress) ** 2;
  if (!renderer || !resources) { paintSoftware(surface, opacity); return; }
  const { gl, canvas } = renderer;
  const { uniforms } = resources;
  if (canvas.width < pixels) canvas.width = canvas.height = pixels;
  gl.viewport(0, 0, pixels, pixels);
  gl.uniform2f(uniforms.pixelSize, pixels, pixels);
  gl.uniform2f(uniforms.pixelRatio, pixels / size, pixels / size);
  gl.uniform2f(uniforms.center, extent, extent);
  gl.uniform1f(uniforms.scale, surface.scale);
  gl.uniform1f(uniforms.opacity, opacity);
  gl.uniform4fv(uniforms.dots, darkThinkingDotsAt(t, surface.dots));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  surface.context.clearRect(0, 0, pixels, pixels);
  surface.context.drawImage(canvas, 0, canvas.height - pixels, pixels, pixels, 0, 0, pixels, pixels);
}

function shouldAnimate(surface: OrbSurface): boolean {
  return surface.visible && !document.hidden
    && (surface.leavingAt == null ? renderer?.resources != null && !surface.reduced && !surface.paused : !surface.exitFinished);
}

function scheduleFrame() {
  if (!Array.from(surfaces).some(shouldAnimate)) {
    if (frame != null) cancelAnimationFrame(frame);
    frame = null;
    return;
  }
  if (frame != null) return;
  frame = requestAnimationFrame(tick);
}

function tick(timestamp: number) {
  frame = null;
  const now = Date.now();
  if (timestamp - lastFrame >= MIN_FRAME_MS) {
    lastFrame = timestamp;
    for (const surface of surfaces) if (shouldAnimate(surface)) paint(surface, now);
  }
  scheduleFrame();
}

export interface PraxaThinkingOrbProps {
  /** Mobile ThinkingDot uses 0.55; its full thinking row uses 1. */
  scale?: number;
  /** Layout slot; the mobile compact glyph occupies 10px and overflows it. */
  size?: number;
  /** Actual submission start in Date.now milliseconds; mount origin otherwise. */
  origin?: number;
  /** The dots keep moving during the mobile 320ms answer-arrival fade. */
  leaving?: boolean;
  /** An inactive or disconnected owner shows the mobile settled pose. */
  paused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function PraxaThinkingOrb({ scale = 0.55, size = 10, origin, leaving = false, paused = false, className, style }: PraxaThinkingOrbProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mountedAt = useRef<number | null>(null);
  const leavingAt = useRef<number | null>(null);
  if (mountedAt.current == null) mountedAt.current = Date.now();
  if (leaving && leavingAt.current == null) leavingAt.current = Date.now();
  if (!leaving) leavingAt.current = null;
  const start = typeof origin === "number" && Number.isFinite(origin) ? origin : mountedAt.current;
  const orbScale = Number.isFinite(scale) && scale > 0 ? scale : 0.55;
  const extent = DARK_THINKING_DOTS.extent * orbScale;
  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const surface: OrbSurface = { canvas: element, context, dots: new Float32Array(DARK_THINKING_DOT_FLOATS), scale: orbScale, origin: start, leavingAt: leavingAt.current, exitFinished: false, reduced: isMotionReduced(), paused, visible: true };
    const update = () => { surface.reduced = isMotionReduced(); paint(surface, Date.now()); scheduleFrame(); };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      surface.visible = entries[0]?.isIntersecting ?? true;
      update();
    });
    surfaces.add(surface);
    observer?.observe(element);
    const unsubscribeMotion = subscribeToMotionPreference(update);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      surfaces.delete(surface);
      observer?.disconnect();
      unsubscribeMotion();
      document.removeEventListener("visibilitychange", update);
      scheduleFrame();
    };
  }, [orbScale, start, leaving, paused]);
  return <span aria-hidden="true" className={["praxa-thinking-orb", className].filter(Boolean).join(" ")} style={{ width: size, height: size, ...style }}>
    <canvas ref={canvas} style={{ width: extent * 2, height: extent * 2 }} />
  </span>;
}
