import { FIELD_VERTEX, FIELD_FRAGMENT } from './wind-shaders';
import { GLYPH_VERTEX, GLYPH_FRAGMENT } from './glyph-shaders';
function hash(value: number): number {
  let n = value >>> 0;
  n = Math.imul(n ^ (n >>> 16), 569420461);
  n = Math.imul(n ^ (n >>> 15), 1935289751);
  return (n ^ (n >>> 15)) >>> 0;
}

function randomFor(seed: number, name: string): () => number {
  let n = hash(seed);
  for (const char of name) n = hash(n ^ char.charCodeAt(0));
  return () => {
    n = (n + 2654435769) >>> 0;
    return hash(n) / 4294967296;
  };
}

function compileProgram(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) {
      gl.deleteProgram(program);
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}
export type Programs = NonNullable<ReturnType<typeof createPrograms>>;

function configurePrograms(
  gl: WebGL2RenderingContext,
  field: WebGLProgram,
  glyphs: WebGLProgram,
  seed: number,
) {
  const fieldUniform = (name: string) => gl.getUniformLocation(field, name);
  const glyphUniform = (name: string) => gl.getUniformLocation(glyphs, name);
  const uniforms = {
    fieldTime: fieldUniform('u_time'),
    reveal: fieldUniform('u_reveal'),
    glyphTime: glyphUniform('u_time'),
    color: glyphUniform('u_color'),
    glowColor: glyphUniform('u_glowColor'),
    metal: glyphUniform('u_metal'),
    inkAlpha: glyphUniform('u_inkAlpha'),
  };
  const touchUniforms = [field, glyphs].map((program) => ({
    now: gl.getUniformLocation(program, 'u_now'),
    tapCount: gl.getUniformLocation(program, 'u_tapCount'),
    wakeCount: gl.getUniformLocation(program, 'u_wakeCount'),
    taps: gl.getUniformLocation(program, 'u_taps'),
    wakes: gl.getUniformLocation(program, 'u_wakes'),
    ways: gl.getUniformLocation(program, 'u_ways'),
  }));
  const random = randomFor(seed, 'wind');
  const direction = random();
  const angle = Math.PI / 10 + (Math.PI / 4.3 - Math.PI / 10) * ((direction * 2) % 1);
  const heading = direction < 0.5 ? angle : Math.PI - angle;
  const between = (low: number, high: number) => low + (high - low) * random();
  gl.useProgram(field);
  gl.uniform1ui(fieldUniform('u_seed'), seed);
  gl.uniform1f(fieldUniform('u_tail'), 0.35);
  gl.uniform1f(fieldUniform('u_sweep'), 0.3);
  gl.uniform1f(fieldUniform('u_morph'), 3);
  gl.uniform4f(
    fieldUniform('u_wind'),
    heading,
    between(42, 64),
    between(380, 560),
    between(120, 190),
  );
  gl.uniform4f(fieldUniform('u_gust'), between(60, 110), between(300, 440), 0.5, 0.4);
  gl.uniform4f(fieldUniform('u_shape'), 0.6, 0.75, 0.65, 0.5);
  gl.useProgram(glyphs);
  gl.uniform1i(glyphUniform('u_wind'), 0);
  gl.uniform1i(glyphUniform('u_atlas'), 1);
  gl.uniform1i(glyphUniform('u_boxes'), 2);
  gl.uniform1i(glyphUniform('u_sequence'), 3);
  gl.uniform1ui(glyphUniform('u_seed'), seed);
  gl.uniform1f(glyphUniform('u_fill'), 1);
  gl.uniform1f(glyphUniform('u_flick'), 1.2);
  gl.uniform1f(glyphUniform('u_friction'), 0.6);
  gl.uniform1f(glyphUniform('u_glowAmount'), 1);
  return { fieldUniform, glyphUniform, uniforms, touchUniforms };
}
export function createPrograms(canvas: HTMLCanvasElement) {
  const maybeGl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  });
  if (!maybeGl) return null;
  const gl = maybeGl;

  const field = compileProgram(gl, FIELD_VERTEX, FIELD_FRAGMENT);
  const glyphs = compileProgram(gl, GLYPH_VERTEX, GLYPH_FRAGMENT);
  if (!field || !glyphs) {
    if (field) gl.deleteProgram(field);
    if (glyphs) gl.deleteProgram(glyphs);
    return null;
  }

  const textures: WebGLTexture[] = [];
  for (let unit = 0; unit < 4; unit += 1) {
    const texture = gl.createTexture();
    if (!texture) {
      textures.forEach((entry) => gl.deleteTexture(entry));
      gl.deleteProgram(field);
      gl.deleteProgram(glyphs);
      return null;
    }
    textures.push(texture);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const filter = unit === 0 ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    textures.forEach((entry) => gl.deleteTexture(entry));
    gl.deleteProgram(field);
    gl.deleteProgram(glyphs);
    return null;
  }
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const seed = canvas.ownerDocument.defaultView?.crypto.getRandomValues(new Uint32Array(1))[0] ?? 1;
  const upload = (
    unit: number,
    width: number,
    height: number,
    data: Uint8Array | null,
    format: 'r8' | 'rgba8' | 'boxes',
  ) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, textures[unit] ?? null);
    const internal = format === 'r8' ? gl.R8 : format === 'rgba8' ? gl.RGBA8 : gl.RGBA8UI;
    const external = format === 'r8' ? gl.RED : format === 'rgba8' ? gl.RGBA : gl.RGBA_INTEGER;
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, external, gl.UNSIGNED_BYTE, data);
  };
  const dispose = () => {
    gl.deleteProgram(field);
    gl.deleteProgram(glyphs);
    textures.forEach((texture) => gl.deleteTexture(texture));
    gl.deleteFramebuffer(framebuffer);
  };
  return {
    gl,
    field,
    glyphs,
    framebuffer,
    textures,
    upload,
    dispose,
    seed,
    sequenceKey: randomFor(seed, 'look')(),
    ...configurePrograms(gl, field, glyphs, seed),
  };
}
