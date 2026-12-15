import vertexSource from "./orb.vertex.glsl?raw";
import fragmentSource from "./orb.fragment.glsl?raw";

type OrbTexture = { texture: WebGLTexture; width: number; height: number };
type OrbTarget = {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  pixels: number;
  dpr: number;
  texture: OrbTexture | null;
  time: number;
  onReady?: () => void;
};

// One GPU context serves every avatar. Keeping a context per hovered avatar can
// evict other WebGL surfaces from Electron's small context pool.
class OrbRenderer {
  private readonly targets = new Set<OrbTarget>();
  private readonly textures = new Map<string, Promise<OrbTexture | null>>();
  private readonly timeUniform: WebGLUniformLocation | null;
  private readonly resolutionUniform: WebGLUniformLocation | null;
  private readonly textureResolutionUniform: WebGLUniformLocation | null;
  private readonly dprUniform: WebGLUniformLocation | null;
  private frame: number | null = null;
  private previousTime: number | null = null;
  private failed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    private readonly program: WebGLProgram,
    private readonly geometry: WebGLVertexArrayObject,
    private readonly fluidTexture: WebGLTexture,
  ) {
    gl.useProgram(program);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    this.timeUniform = uniform("uTime");
    this.resolutionUniform = uniform("uResolution");
    this.textureResolutionUniform = uniform("uTextureResolution");
    this.dprUniform = uniform("uDpr");

    // Exact ElevenLabs silent active-orb settings. Without audio, every fluid
    // simulation pass remains zero, so a zero texture gives the same output.
    const floats: Record<string, number> = {
      uCircleSize: 1, uAlpha: 1, uExposure: 0.15, uContrast: 0,
      uSaturation: 1, uNoiseOpacity: 0, uAnimatedNoise: 0,
      uNoiseSpeed: 0.25, uNoiseAmplitude: 0.15, uNoiseScale: 0.65,
      uSphereScale: 0.9, uSpherePower: 1.1,
      uFluidColorOpacity: 0.1, uRingColorOpacity: 0.25,
      uFbmScale: 3.25, uFbmPower: 2.75, uFbmAmplitude: 0.65,
      uFbmSpeed: 4.5, uFadeInDuration: 0,
    };
    for (const [name, value] of Object.entries(floats)) gl.uniform1f(uniform(name), value);
    for (const name of ["uAudioAverage", "uAudioAverageInput", "uCumulativeAudio"]) {
      gl.uniform4f(uniform(name), 0, 0, 0, 0);
    }
    gl.uniform3f(uniform("uFluidColor"), 1, 1, 1);
    gl.uniform1i(uniform("uTexture"), 0);
    gl.uniform1i(uniform("uFluidSimTexture"), 1);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clearColor(1, 1, 1, 0);

    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.fail();
    });
  }

  add(target: OrbTarget, textureUrl: string): () => void {
    if (this.failed) return () => {};
    this.targets.add(target);
    void this.loadTexture(textureUrl).then((texture) => {
      if (!texture || this.failed || !this.targets.has(target)) return;
      target.texture = texture;
      this.schedule();
    });
    return () => {
      this.targets.delete(target);
      target.onReady = undefined;
      if (this.targets.size === 0) this.cancelFrame();
    };
  }

  private loadTexture(url: string): Promise<OrbTexture | null> {
    const cached = this.textures.get(url);
    if (cached) return cached;
    const pending = new Promise<OrbTexture | null>((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => {
        image.onload = image.onerror = null;
        if (this.failed) { resolve(null); return; }
        const gl = this.gl;
        const texture = gl.createTexture();
        if (!texture) { resolve(null); return; }
        try {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
          gl.generateMipmap(gl.TEXTURE_2D);
          resolve({ texture, width: image.naturalWidth, height: image.naturalHeight });
        } catch {
          gl.deleteTexture(texture);
          resolve(null);
        }
      };
      image.onerror = () => {
        image.onload = image.onerror = null;
        resolve(null);
      };
      image.src = url;
    });
    this.textures.set(url, pending);
    return pending;
  }

  private schedule() {
    if (!this.failed && this.frame === null) this.frame = requestAnimationFrame(this.draw);
  }

  private readonly draw = (now: number) => {
    this.frame = null;
    if (this.failed) return;
    const elapsed = this.previousTime === null ? 1 / 60 : (now - this.previousTime) / 1000;
    this.previousTime = now;
    const gl = this.gl;
    let rendered = false;
    try {
      gl.useProgram(this.program);
      gl.bindVertexArray(this.geometry);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fluidTexture);
      for (const target of this.targets) {
        const { texture } = target;
        if (!texture) continue;
        rendered = true;
        target.time += elapsed * 1.4;
        // Supersample small avatars so the moving texture and circular edge
        // retain smooth detail when reduced to their final backing resolution.
        const renderPixels = Math.max(64, target.pixels);
        if (this.canvas.width !== renderPixels || this.canvas.height !== renderPixels) {
          this.canvas.width = this.canvas.height = renderPixels;
        }
        gl.viewport(0, 0, renderPixels, renderPixels);
        gl.uniform1f(this.timeUniform, target.time);
        gl.uniform2f(this.resolutionUniform, renderPixels, renderPixels);
        gl.uniform2f(this.textureResolutionUniform, texture.width, texture.height);
        gl.uniform1f(this.dprUniform, target.dpr);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture.texture);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        target.context.clearRect(0, 0, target.pixels, target.pixels);
        target.context.drawImage(this.canvas, 0, 0, target.pixels, target.pixels);
        const onReady = target.onReady;
        target.onReady = undefined;
        onReady?.();
      }
    } catch {
      this.fail();
      return;
    }
    if (rendered && this.targets.size > 0) this.schedule();
    else this.previousTime = null;
  };

  private cancelFrame() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.previousTime = null;
  }

  private fail() {
    this.failed = true;
    this.cancelFrame();
    this.targets.clear();
  }
}

let sharedRenderer: OrbRenderer | null = null;
let rendererUnavailable = false;

function createRenderer(): OrbRenderer | null {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    alpha: true, premultipliedAlpha: true, antialias: false,
    powerPreference: "high-performance", preserveDrawingBuffer: false,
  });
  if (!gl) return null;
  const compile = (type: number, source: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    gl.deleteShader(shader);
    return null;
  };
  const vertex = compile(gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  const geometry = gl.createVertexArray();
  const buffer = gl.createBuffer();
  const fluidTexture = gl.createTexture();
  if (!geometry || !buffer || !fluidTexture) {
    gl.deleteVertexArray(geometry);
    gl.deleteBuffer(buffer);
    gl.deleteTexture(fluidTexture);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  gl.bindVertexArray(geometry);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1, 0, 0, 3, -1, 2, 0, -1, 3, 0, 2,
  ]), gl.STATIC_DRAW);
  for (const [name, offset] of [["position", 0], ["uv", 8]] as const) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 16, offset);
  }
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, fluidTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return new OrbRenderer(canvas, gl, program, geometry, fluidTexture);
}

/** Animate one avatar with the supplied reference texture; static art is the fallback. */
export function startOrbMotion(
  canvas: HTMLCanvasElement,
  textureUrl: string,
  sizePx: number,
  onReady?: () => void,
): () => void {
  if (rendererUnavailable || !Number.isFinite(sizePx) || sizePx <= 0) return () => {};
  try {
    if (!sharedRenderer) sharedRenderer = createRenderer();
    if (!sharedRenderer) { rendererUnavailable = true; return () => {}; }
    const context = canvas.getContext("2d");
    if (!context) return () => {};
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixels = Math.max(1, Math.round(sizePx * dpr));
    canvas.width = canvas.height = pixels;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    return sharedRenderer.add({ canvas, context, pixels, dpr, texture: null, time: 0, onReady }, textureUrl);
  } catch {
    return () => {};
  }
}
