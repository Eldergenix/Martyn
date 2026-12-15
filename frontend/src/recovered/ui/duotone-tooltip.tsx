import type { ReactNode } from "react";
import "./duotone-tooltip.css";

export type DuotoneTooltipVariant = "compact" | "rich";

export interface DuotoneTooltipContent {
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  readonly variant: DuotoneTooltipVariant;
}

/** Notra's duotone tooltip: a muted band tucked behind the content card. Labels at
 * or under this length stay compact; longer or multi-line text becomes the card. */
export const DUOTONE_COMPACT_LIMIT = 60;

function isShortLabel(value: unknown): value is string {
  return typeof value === "string" && value.length <= DUOTONE_COMPACT_LIMIT && !/[\r\n]/u.test(value);
}

/** Legacy `content` becomes the compact title; long or multi-line text becomes the card under the trigger's name. */
export function resolveDuotoneTooltipContent({ content, title, aside, description, accessibleName }: {
  readonly content?: ReactNode;
  readonly title?: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  readonly accessibleName?: string;
}): DuotoneTooltipContent {
  if (title != null) {
    return { title, ...(aside == null ? {} : { aside }), ...(description == null ? {} : { description }), variant: description == null ? "compact" : "rich" };
  }
  if (content == null) return { title: accessibleName ?? "", variant: "compact" };
  if (isShortLabel(content) || typeof content !== "string") return { title: content, ...(aside == null ? {} : { aside }), variant: "compact" };
  return { title: accessibleName ?? content.split(/\r?\n/u, 1)[0] ?? "", ...(aside == null ? {} : { aside }), description: content, variant: "rich" };
}

export function DuotoneTooltipSurface({ title, aside, description, className = "" }: {
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  readonly className?: string;
}): ReactNode {
  const rich = description != null;
  return <div className={`duo-tooltip${className ? ` ${className}` : ""}`} data-variant={rich ? "rich" : "compact"}>
    <div className="duo-tooltip__band">
      {rich ? <span className="duo-tooltip__title">{title}</span> : null}
      {aside == null ? null : <span className="duo-tooltip__aside">{aside}</span>}
    </div>
    <div className="duo-tooltip__card">{rich ? description : title}</div>
  </div>;
}
