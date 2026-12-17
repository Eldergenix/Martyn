import type { Programs } from './programs';
const GLYPHS =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~·';
const SEQUENCES = [
  'ab0cAde1fEgh2iGjk3lHmn4oKpq5rMst6uRvw7xSyz8nT9eW',
  'abcd3efgRhijk7lmnAopqr0stuEvwxy5zaeKiou2gcS9',
  '0a1b2C3d4e5F6g7h8i9J0k1m2N3p4q5R6s7t8U9v0w1X2y3z',
];
export function createGlyphAtlas(canvas: HTMLCanvasElement, gpu: Programs) {
  const { gl, glyphs, glyphUniform, upload, sequenceKey } = gpu;
  const selectedSequence = SEQUENCES[Math.floor(sequenceKey * SEQUENCES.length)] ?? SEQUENCES[0]!;
  const atlas = canvas.ownerDocument.createElement('canvas');
  const maybeContext = atlas.getContext('2d', { willReadFrequently: true });
  if (!maybeContext) return null;
  const context = maybeContext;

  function setAtlas(cellWidth: number, cellHeight: number, dpr: number): void {
    atlas.width = cellWidth * 16;
    atlas.height = cellHeight * 6;
    const fontFamily =
      canvas.ownerDocument.defaultView?.getComputedStyle(canvas).fontFamily ||
      'ui-monospace, SFMono-Regular, Menlo, monospace';
    const weight = dpr >= 1.5 ? 300 : 400;
    context.font = `${weight} 100px ${fontFamily}`;
    const characterRatio = context.measureText('0').width / 100 || 0.6;
    const fontSize = Math.min(Math.round(9 * dpr), Math.floor((cellWidth - 2) / characterRatio));
    context.font = `${weight} ${fontSize}px ${fontFamily}`;
    context.textBaseline = 'alphabetic';
    context.textAlign = 'left';
    context.fillStyle = 'white';
    const metrics = context.measureText('Mg|');
    const ascent = metrics.fontBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent;
    const baseline = Math.round((cellHeight - ascent - descent) / 2 + ascent);
    const charWidth = context.measureText('0').width;
    const left = Math.floor((cellWidth - charWidth) / 2);
    const missing = [...GLYPHS].map((character, index) => {
      if (Math.abs(context.measureText(character).width - charWidth) > 0.5) return true;
      const x = (index % 16) * cellWidth;
      const y = Math.floor(index / 16) * cellHeight;
      context.save();
      context.beginPath();
      context.rect(x, y, cellWidth, cellHeight);
      context.clip();
      context.fillText(character, x + left, y + baseline);
      context.restore();
      return false;
    });
    const rgba = context.getImageData(0, 0, atlas.width, atlas.height).data;
    const coverage = Uint8Array.from(
      { length: atlas.width * atlas.height },
      (_, index) => rgba[index * 4 + 3] ?? 0,
    );
    const boxes = new Uint8Array(96 * 4);
    for (let index = 0; index < 96; index += 1) {
      const x = (index % 16) * cellWidth;
      const y = Math.floor(index / 16) * cellHeight;
      let minX = cellWidth;
      let minY = cellHeight;
      let maxX = -1;
      let maxY = -1;
      for (let row = 0; row < cellHeight; row += 1) {
        for (let col = 0; col < cellWidth; col += 1) {
          if ((coverage[(y + row) * atlas.width + x + col] ?? 0) < 8) continue;
          minX = Math.min(minX, col);
          minY = Math.min(minY, row);
          maxX = Math.max(maxX, col);
          maxY = Math.max(maxY, row);
        }
      }
      if (maxX >= 0) boxes.set([minX, minY, maxX - minX + 1, maxY - minY + 1], index * 4);
    }
    const sequence = [...selectedSequence]
      .map((char) => GLYPHS.indexOf(char))
      .filter((index) => index > 0 && !missing[index]);
    if (!sequence.length) sequence.push(GLYPHS.indexOf('.'));
    upload(1, atlas.width, atlas.height, coverage, 'r8');
    upload(2, 96, 1, boxes, 'boxes');
    upload(3, sequence.length, 1, Uint8Array.from(sequence), 'r8');
    gl.useProgram(glyphs);
    gl.uniform1i(glyphUniform('u_count'), sequence.length);
  }
  const refreshInk = () => {
    const color = canvas.ownerDocument.defaultView?.getComputedStyle(canvas).color ?? '#808080';
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [red = 128, green = 128, blue = 128, alpha = 255] = context.getImageData(0, 0, 1, 1).data;
    gl.useProgram(glyphs);
    gl.uniform3f(gpu.uniforms.color, red / 255, green / 255, blue / 255);
    gl.uniform1f(gpu.uniforms.inkAlpha, alpha / 255);
  };
  return { setAtlas, refreshInk };
}
