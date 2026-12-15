import type { SVGProps } from "react";
import { CURSOR_ICON_ALIASES, CURSOR_ICON_PATHS } from "./cursor-icon-paths";
import { CodexIcon } from "./CodexIcon";

export type CursorIconName = keyof typeof CURSOR_ICON_ALIASES | keyof typeof CURSOR_ICON_PATHS | "pin" | "pin-slash";

/** Cursor's bundled outline and named filled glyphs, rendered without loading its icon font. */
export function CursorIcon({ name, size = 16, ...props }: Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: CursorIconName;
  size?: number;
}) {
  if (name === "pin" || name === "pin-slash") return <CodexIcon name={name} size={size} {...props} />;
  if (name === "sidebar" || name === "layout-sidebar-left" || name === "layout-sidebar-right") {
    return <CodexIcon name="sidebar" size={size} {...props} style={{ ...(name === "layout-sidebar-right" ? { transform: "scaleX(-1)" } : {}), ...props.style }} />;
  }
  const glyph = name in CURSOR_ICON_ALIASES
    ? CURSOR_ICON_ALIASES[name as keyof typeof CURSOR_ICON_ALIASES]
    : name as keyof typeof CURSOR_ICON_PATHS;
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 300 300" fill="currentColor" {...props}>
    <path d={CURSOR_ICON_PATHS[glyph]} transform="translate(0 300) scale(1 -1)" />
  </svg>;
}
