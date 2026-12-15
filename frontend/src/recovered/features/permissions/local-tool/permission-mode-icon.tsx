import type { SVGProps } from "react";
import { PERMISSION_MODE_GLYPHS } from "./permission-mode-glyphs";

export type PermissionModeIconName = Exclude<keyof typeof PERMISSION_MODE_GLYPHS, "ask-compact">;

/** The trigger uses Codex's optical 16px hand; menu and dialog glyphs keep their native artwork. */
export function PermissionModeIcon({ name, compact = false, size = 16, ...props }: Omit<SVGProps<SVGSVGElement>, "name" | "children" | "dangerouslySetInnerHTML"> & {
  readonly name: PermissionModeIconName;
  readonly compact?: boolean;
  readonly size?: number;
}) {
  const glyph = PERMISSION_MODE_GLYPHS[name === "ask" && compact ? "ask-compact" : name];
  return <svg aria-hidden="true" focusable="false" data-permission-icon={name} width={size} height={size} viewBox={glyph.viewBox} fill="none" {...props}>
    {glyph.paths.map((path, index) => <path {...path} key={index} />)}
  </svg>;
}
