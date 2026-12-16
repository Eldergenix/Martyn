"use strict";
var NullwrightChrome = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // frontend/src/bounty/brand/chromeRenderer.ts
  var chromeRenderer_exports = {};
  __export(chromeRenderer_exports, {
    mountChromeMark: () => mountChromeMark
  });
  var vertex = "attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}";
  var fragment = `precision highp float;
varying vec2 uv; uniform sampler2D tex; uniform vec2 tilt;
vec3 env(vec2 d){
  float L = length(d);
  vec3 c = vec3(.52, .52, .54) - vec3(.16) * d.y;
  c += vec3(.9) * exp(-dot(d - vec2(-.45, -.5), d - vec2(-.45, -.5)) * 3.2);
  c += vec3(.75) * smoothstep(.35, 1., d.y) * smoothstep(-.2, .5, -d.x + .3);
  c *= 1. - .5 * exp(-pow((d.x - d.y * .5 - .42) * 3.6, 2.));
  c += vec3(1., .58, .25) * exp(-dot(d - vec2(.5, .3), d - vec2(.5, .3)) * 40.) * .55;
  c = mix(c, vec3(.07, .07, .08), smoothstep(.9, 1.2, L));
  c += vec3(1.) * exp(-pow((L - 1.45) * 4.5, 2.)) * .9;
  c += vec3(.45, .58, 1.) * exp(-pow((L - 1.8) * 4., 2.)) * .22;
  return c;
}
void main(){
  vec4 t = texture2D(tex, uv);
  float a = t.r;
  if (a < .004) { gl_FragColor = vec4(0.); return; }
  vec2 nxy = t.gb * 2. - 1.;
  vec3 n = vec3(nxy, sqrt(max(0., 1. - dot(nxy, nxy))));
  vec2 d = 2. * n.z * n.xy * 1.5 + tilt * .45;
  vec3 col = env(d) + pow(1. - n.z, 3.) * .2;
  float outline = 1. - smoothstep(.0, .3, t.a);
  col = mix(col, vec3(.05), outline * .8);
  gl_FragColor = vec4(clamp(col, 0., 1.) * a, a);
}`;
  function blur(source, size, radius) {
    let a = source.slice();
    let b = new Float32Array(source.length);
    const span = radius * 2 + 1;
    const pass = (from, to, horizontal) => {
      for (let line = 0; line < size; line++) {
        const at = (i) => {
          const k = Math.min(size - 1, Math.max(0, i));
          return horizontal ? from[line * size + k] : from[k * size + line];
        };
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += at(i);
        for (let i = 0; i < size; i++) {
          to[horizontal ? line * size + i : i * size + line] = sum / span;
          sum += at(i + radius + 1) - at(i - radius);
        }
      }
    };
    for (let k = 0; k < 3; k++) {
      pass(a, b, true);
      pass(b, a, false);
    }
    return a;
  }
  function surface(path, size, extent, bleed) {
    const raster = document.createElement("canvas");
    raster.width = raster.height = size;
    const ctx = raster.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const scale = size / bleed / extent;
    ctx.setTransform(scale, 0, 0, scale, size / 2, size / 2);
    ctx.fillStyle = "#fff";
    ctx.fill(new Path2D(path));
    const pixels = ctx.getImageData(0, 0, size, size).data;
    const mask = new Float32Array(size * size);
    for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4 + 3] / 255;
    const radius = Math.max(2, Math.round(size * 0.011));
    const bevel = blur(mask, size, radius);
    const dome = blur(mask, size, Math.max(4, Math.round(size * 0.04)));
    const depth = radius * 2.4, rise = size * 0.03;
    const height = new Float32Array(mask.length);
    for (let i = 0; i < mask.length; i++) {
      const t = Math.min(1, Math.max(0, (bevel[i] - 0.5) * 2));
      height[i] = depth * Math.sqrt(1 - (1 - t) * (1 - t) * 0.985) + rise * dome[i];
    }
    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const left = height[y * size + Math.max(0, x - 1)], right = height[y * size + Math.min(size - 1, x + 1)];
        const up = height[Math.max(0, y - 1) * size + x], down = height[Math.min(size - 1, y + 1) * size + x];
        const nx = -(right - left) / 2, ny = -(down - up) / 2;
        const length = Math.hypot(nx, ny, 1);
        out[i * 4] = Math.round(mask[i] * 255);
        out[i * 4 + 1] = Math.round((nx / length * 0.5 + 0.5) * 255);
        out[i * 4 + 2] = Math.round((ny / length * 0.5 + 0.5) * 255);
        out[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, (bevel[i] - 0.5) * 2)) * 255);
      }
    }
    return out;
  }
  function mountChromeMark(canvas, path, options) {
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false });
    if (!gl) return;
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      if (!shader) return;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : void 0;
    };
    const program = gl.createProgram();
    const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
    if (!program || !vs || !fs) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const tiltUniform = gl.getUniformLocation(program, "tilt");
    const bleed = options.bleed ?? 1;
    let size = 0;
    const build = () => {
      const next = Math.min(1100, Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2)));
      if (!next || next === size) return false;
      const data = surface(path, next, options.extent, bleed);
      if (!data) return false;
      size = next;
      canvas.width = canvas.height = size;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.viewport(0, 0, size, size);
      return true;
    };
    const tilt = { x: -0.25, y: -0.2 }, target = { x: -0.25, y: -0.2 };
    let frame = 0;
    const draw = () => {
      frame = 0;
      tilt.x += (target.x - tilt.x) * 0.08;
      tilt.y += (target.y - tilt.y) * 0.08;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(tiltUniform, tilt.x, tilt.y);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (Math.abs(target.x - tilt.x) + Math.abs(target.y - tilt.y) > 2e-3) frame = requestAnimationFrame(draw);
    };
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    build();
    draw();
    const resize = new ResizeObserver(() => {
      if (build()) kick();
    });
    resize.observe(canvas);
    const follow = options.follow !== false && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = (event) => {
      const r = canvas.getBoundingClientRect();
      target.x = Math.max(-1, Math.min(1, (event.clientX - (r.left + r.width / 2)) / innerWidth * 2)) * 0.6;
      target.y = Math.max(-1, Math.min(1, (event.clientY - (r.top + r.height / 2)) / innerHeight * 2)) * 0.6;
      kick();
    };
    if (follow) addEventListener("pointermove", move, { passive: true });
    return () => {
      resize.disconnect();
      if (follow) removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }
  return __toCommonJS(chromeRenderer_exports);
})();
