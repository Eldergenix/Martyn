import { Component, createRef, type HTMLAttributes } from "react";
import { useReducedMotion } from "../../../shared/motion-preference";
import { animateFluid } from "../../../ui/fluid-motion";
import "./restored-composer-surface.css";

type SurfaceProps = HTMLAttributes<HTMLDivElement> & {
  layout: "single-line" | "multiline";
  variant?: boolean;
};
type LayoutSnapshot = ReadonlyMap<HTMLElement, { rect: DOMRect; radius: string }>;

/** React's pre-mutation snapshot captures the visible position even when the
 * previous morph is interrupted. The editor itself is never scaled or replaced. */
class ComposerSurfaceLayout extends Component<SurfaceProps & { reducedMotion: boolean }, { expanded: boolean }, LayoutSnapshot | null> {
  state = { expanded: false };
  private readonly surface = createRef<HTMLDivElement>();
  private readonly animations = new Map<HTMLElement, Animation>();

  getSnapshotBeforeUpdate(previous: Readonly<SurfaceProps & { reducedMotion: boolean }>): LayoutSnapshot | null {
    const surface = this.surface.current;
    if (!surface || previous.layout === this.props.layout || this.props.reducedMotion) return null;
    return new Map(Array.from(surface.querySelectorAll<HTMLElement>(
      ":scope > .cw-restored-composer__material, :scope > .cw-chat-composer__editor, :scope > .cw-chat-composer__add, :scope > .cw-chat-composer__footer",
    ), element => [element, { rect: element.getBoundingClientRect(), radius: getComputedStyle(element).borderTopLeftRadius }]));
  }

  componentDidUpdate(_previous: Readonly<SurfaceProps & { reducedMotion: boolean }>, _state: { expanded: boolean }, snapshot: LayoutSnapshot | null) {
    if (this.props.layout === "single-line" && this.state.expanded) this.setState({ expanded: false });
    if (!snapshot && !this.props.reducedMotion) return;
    for (const animation of this.animations.values()) animation.cancel();
    this.animations.clear();
    if (!snapshot || this.props.reducedMotion) return;
    for (const [element, measured] of snapshot) {
      const before = measured.rect;
      const after = element.getBoundingClientRect();
      if (!before.width || !before.height || !after.width || !after.height) continue;
      const x = before.left - after.left, y = before.top - after.top;
      const material = element.classList.contains("cw-restored-composer__material");
      if (Math.abs(x) < .5 && Math.abs(y) < .5 && (!material || Math.abs(before.height - after.height) < .5 && Math.abs(before.width - after.width) < .5)) continue;
      const scaleX = before.width / after.width, scaleY = before.height / after.height;
      const from = `translate(${x}px, ${y}px)${material ? ` scale(${scaleX}, ${scaleY})` : ""}`;
      const frames: Keyframe[] = [{ transform: from }, { transform: "none" }];
      if (material) {
        const [radiusX = 0, radiusY = radiusX] = measured.radius.split(/\s+/u).map(value => parseFloat(value) || 0);
        // CSS clamps rounded-full to the available box. Compensate for the
        // material's initial scale so its old pill corners don't flatten.
        const fit = Math.min(1, radiusX ? before.width / (2 * radiusX) : 1, radiusY ? before.height / (2 * radiusY) : 1);
        frames[0]!.borderRadius = `${radiusX * fit / scaleX}px / ${radiusY * fit / scaleY}px`;
        frames[1]!.borderRadius = getComputedStyle(element).borderTopLeftRadius;
      }
      const animation = animateFluid(element, frames, "moderate");
      if (!animation) continue;
      this.animations.set(element, animation);
      void animation.finished.then(() => {
        if (this.animations.get(element) === animation) this.animations.delete(element);
      }, () => { /* A reversed wrap or unmount intentionally cancels this morph. */ });
    }
  }

  componentWillUnmount() {
    for (const animation of this.animations.values()) animation.cancel();
    this.animations.clear();
  }

  render() {
    const { layout, variant, reducedMotion: _reducedMotion, className, children, ...props } = this.props;
    const expanded = variant && layout === "multiline" && this.state.expanded;
    const surface = <div {...props} ref={this.surface} data-restored-layout={layout} data-composer-expanded={expanded || undefined} className={`composer-surface-chrome cw-restored-composer cw-chat-composer__surface${className ? ` ${className}` : ""}`}>
      <span className="cw-restored-composer__material" aria-hidden="true" />
      {children}
      {variant && layout === "multiline" && <button type="button" className="cw-composer-expand" aria-label={expanded ? "Collapse composer" : "Expand composer"} aria-pressed={expanded} onClick={() => this.setState({ expanded: !expanded })}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={expanded ? "M3 8h5V3M17 12h-5v5M8 8 3 3m9 9 5 5" : "M3 8V3h5M17 12v5h-5M3 3l5 5m9 9-5-5"} /></svg></button>}
    </div>;
    return variant ? <div className="cw-composer-frame" data-restored-layout={layout}>
      {surface}
    </div> : surface;
  }
}

/** Portable ComposerSurface from Restored composer/composer.tsx. The owning
 * composer retains the editor, draft, attachments, voice and submit lifecycle. */
export function RestoredComposerSurface(props: SurfaceProps) {
  return <ComposerSurfaceLayout {...props} reducedMotion={useReducedMotion()} />;
}
