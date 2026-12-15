import type { CSSProperties } from "react";
import { CursorIcon, type CursorIconName } from "./CursorIcon";

const paths = {
  graduation: <><path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v6c4 3 8 3 12 0v-6M22 9v7"/></>,
  checklist: <><path d="m3 6 2 2 3-4m-5 9 2 2 3-4M12 6h8m-8 8h8M4 20h4m4 0h8"/></>,
  notebook: <><rect x="5" y="3" width="15" height="18" rx="3"/><path d="M2 7h5m-5 5h5m-5 5h5M11 8h5m-5 5h5"/></>,
  chart: <><rect x="3" y="12" width="6" height="9" rx="1"/><rect x="9" y="3" width="6" height="18" rx="1"/><rect x="15" y="8" width="6" height="13" rx="1"/></>,
  star: <path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z"/>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></>,
  page: <><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6m-6 4h4"/></>,
  "new-page": <><path d="M12 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M9 8h6m-6 4h3m6 3v7m-3-3.5h6"/></>,
} as const;
export type SpacesIconName = keyof typeof paths | CursorIconName;
export function SpacesIcon({ name, size = 16, style, className }: { name: SpacesIconName; size?: number; style?: CSSProperties; className?: string }) {
  if (!(name in paths)) return <CursorIcon name={name as CursorIconName} size={size} style={style} className={className}/>;
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={style} className={className}>{paths[name as keyof typeof paths]}</svg>;
}
