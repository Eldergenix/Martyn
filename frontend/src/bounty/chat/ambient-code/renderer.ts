// Nex /app home backdrop. The first pass simulates wind, the second paints the glyph atlas.
import { createPrograms } from './programs';
import { createGlyphAtlas } from './glyph-atlas';
import { createPointerField } from './pointer-field';
export type AmbientCodeRenderer = NonNullable<ReturnType<typeof createAmbientCodeRenderer>>;

export function createAmbientCodeRenderer(canvas: HTMLCanvasElement) {
  const gpu = createPrograms(canvas);
  if (!gpu) return null;
  const atlas = createGlyphAtlas(canvas, gpu);
  if (!atlas) {
    gpu.dispose();
    return null;
  }
  const {
    gl,
    field,
    glyphs,
    framebuffer,
    textures,
    uniforms,
    fieldUniform,
    glyphUniform,
    upload,
    seed,
  } = gpu;
  const { setAtlas, refreshInk } = atlas;
  const { prepare, pointerMove, pointerDown, pointerLeave } = createPointerField(gpu);
  let columns = 0;
  let rows = 0;
  let previousCell = 0;
  let previousDpr = 0;
  let darkMode: boolean | undefined;
  return {
    pointerMove,
    pointerDown,
    pointerLeave,
    dispose: gpu.dispose,
    resize(width: number, height: number, dpr: number) {
      if (width <= 0 || height <= 0 || dpr <= 0) return;
      const deviceWidth = Math.round(width * dpr);
      const deviceHeight = Math.round(height * dpr);
      const cellWidth = Math.max(5, Math.round(6.5 * dpr));
      const cellHeight = cellWidth * 2;
      columns = Math.ceil(deviceWidth / cellWidth);
      rows = Math.ceil(deviceHeight / cellHeight);
      if (columns < 24 || rows < 8) {
        columns = 0;
        rows = 0;
        canvas.style.visibility = 'hidden';
        return;
      }
      canvas.style.visibility = '';
      const excess = (columns * cellWidth * rows * cellHeight) / 21000000;
      if (excess > 1) {
        columns = Math.floor(columns / Math.sqrt(excess));
        rows = Math.floor(rows / Math.sqrt(excess));
      }
      const bufferWidth = columns * cellWidth;
      const bufferHeight = rows * cellHeight;
      const left = Math.round((deviceWidth - bufferWidth) / 2);
      const top = Math.round((deviceHeight - bufferHeight) / 2);
      if (canvas.width !== bufferWidth) canvas.width = bufferWidth;
      if (canvas.height !== bufferHeight) canvas.height = bufferHeight;
      canvas.style.width = `${bufferWidth / dpr}px`;
      canvas.style.height = `${bufferHeight / dpr}px`;
      canvas.style.left = `${left / dpr}px`;
      canvas.style.top = `${top / dpr}px`;
      if (cellWidth !== previousCell || dpr !== previousDpr) {
        setAtlas(cellWidth, cellHeight, dpr);
        previousCell = cellWidth;
        previousDpr = dpr;
      }
      upload(0, columns, rows * 2, null, 'rgba8');
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        textures[0] ?? null,
        0,
      );
      gl.useProgram(field);
      gl.uniform2f(fieldUniform('u_sampleCss'), cellWidth / dpr, cellHeight / dpr / 2);
      gl.uniform2f(fieldUniform('u_originCss'), left / dpr, top / dpr);
      gl.uniform2f(fieldUniform('u_paneCss'), width, height);
      gl.uniform2f(fieldUniform('u_canvasCss'), bufferWidth / dpr, bufferHeight / dpr);
      gl.useProgram(glyphs);
      gl.uniform2i(glyphUniform('u_grid'), columns, rows);
      gl.uniform4f(
        glyphUniform('u_cellCss'),
        (left + cellWidth / 2) / dpr,
        (top + cellHeight / 2) / dpr,
        cellWidth / dpr,
        cellHeight / dpr,
      );
      gl.uniform2i(glyphUniform('u_cell'), cellWidth, cellHeight);
      gl.uniform2i(glyphUniform('u_buffer'), bufferWidth, bufferHeight);
      refreshInk();
    },
    render(windTime: number, dark: boolean, reveal = 1, time = windTime) {
      if (!columns || !rows || gl.isContextLost()) return;
      const setTouch = prepare(time);
      if (dark !== darkMode) {
        darkMode = dark;
        refreshInk();
        gl.useProgram(glyphs);
        // Dark keeps the blue glow; light renders it as silver (see `silver` in the glyph shader).
        if (dark) gl.uniform3f(uniforms.glowColor, 0.1, 0.68, 1);
        else gl.uniform3f(uniforms.glowColor, 0.604, 0.639, 0.678);
        gl.uniform1f(uniforms.metal, dark ? 0 : 1);
      }
      const fieldTime = (seed / 4294967296) * 64 + windTime;
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.viewport(0, 0, columns, rows * 2);
      gl.useProgram(field);
      gl.uniform1f(uniforms.fieldTime, fieldTime);
      gl.uniform1f(uniforms.reveal, reveal);
      setTouch(0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(glyphs);
      gl.uniform1f(uniforms.glyphTime, fieldTime);
      setTouch(1);
      gl.drawArrays(gl.TRIANGLES, 0, 6 * columns * rows);
    },
  };
}
