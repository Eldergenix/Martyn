import { markPath } from "./nullwrightMark";

/** The flat app mark at icon size. It takes the current text color. */
export function MarkIcon({ className }: { className?: string }) {
  return <svg className={className} viewBox="-58 -50 116 100" fill="currentColor" aria-hidden="true"><path d={markPath}/></svg>;
}
