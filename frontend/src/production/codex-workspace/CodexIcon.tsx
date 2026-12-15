import type { SVGProps } from "react";
import { CODEX_ICON_GLYPHS } from "./codex-icon-paths";

export type CodexIconName = keyof typeof CODEX_ICON_GLYPHS;
type GlyphVariant = { viewBox: string; body: string; mirrorX?: boolean };
type Glyph = GlyphVariant & { selected?: GlyphVariant; compact?: GlyphVariant & { selected?: GlyphVariant } };

/** Codex's native SVGs, with optical-size and selected navigation variants. */
export function CodexIcon({ name, size = 16, selected = false, ...props }: Omit<SVGProps<SVGSVGElement>, "name" | "children" | "dangerouslySetInnerHTML"> & {
  name: CodexIconName;
  size?: number;
  selected?: boolean;
}) {
  const glyph: Glyph = CODEX_ICON_GLYPHS[name];
  const sizedGlyph = size <= 16 && glyph.compact ? glyph.compact : glyph;
  const variant = selected ? sizedGlyph.selected ?? glyph.selected ?? sizedGlyph : sizedGlyph;
  // TQr mirrors the same native Back arrow for Forward; preserve that source
  // geometry inside the viewBox without interfering with a caller's SVG style.
  const body = variant.mirrorX ? `<g transform="translate(${variant.viewBox.split(" ")[2]} 0) scale(-1 1)">${variant.body}</g>` : variant.body;
  return <svg aria-hidden="true" focusable="false" data-codex-icon={name} width={size} height={size} viewBox={variant.viewBox} fill="currentColor" {...props} dangerouslySetInnerHTML={{ __html: body }} />;
}
