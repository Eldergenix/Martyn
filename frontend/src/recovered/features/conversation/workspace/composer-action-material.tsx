import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

type MaterialTheme = "dark" | "light";

// Load the shader separately so typing and the native button never wait for WebGL.
const LiquidMetal = lazy(() => import("metal-fx").then(({ MetalFx, useMetalBend, BEND_DEFAULTS }) => ({
  default: function ComposerMetal({ paused, theme }: { paused: boolean; theme: MaterialTheme }) {
    const root = useRef<HTMLDivElement>(null);
    const bendConfig = useCallback(() => ({ ...BEND_DEFAULTS, enabled: !paused }), [paused]);
    useMetalBend(root, bendConfig);
    return <MetalFx ref={root} className="cw-composer-action-material__shader"
      preset="chromatic" variant="circle" strength={0.9} innerShadow borderRadius={16}
      theme={theme} paused={paused} disableGlow={paused} normalizeHostStyles={false}>
      <span className="cw-composer-action-material__host" />
    </MetalFx>;
  },
})));

class MetalBoundary extends Component<{ children: ReactNode }, { unavailable: boolean }> {
  state = { unavailable: false };
  static getDerivedStateFromError() { return { unavailable: true }; }
  render() { return this.state.unavailable ? null : this.props.children; }
}

/** Decorative only: the existing button owns focus, hit testing and submission.
 * Its CSS rim remains visible while loading or when WebGL is unavailable. */
export function ComposerActionMaterial({ paused }: { paused: boolean }) {
  const [appearance, setAppearance] = useState<{ theme: MaterialTheme; enabled: boolean; hidden: boolean } | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const queries = [
      window.matchMedia("(prefers-color-scheme: dark)"),
      window.matchMedia("(prefers-reduced-transparency: reduce)"),
      window.matchMedia("(prefers-contrast: more)"),
      window.matchMedia("(forced-colors: active)"),
    ];
    const refresh = () => {
      const theme = root.dataset.theme;
      const dark = theme === "dark" || theme === "cursor-dark"
        || theme !== "light" && theme !== "cursor-light" && queries[0].matches;
      const next = {
        theme: dark ? "dark" as const : "light" as const,
        enabled: root.dataset.reducedTransparency !== "true" && root.dataset.highContrast !== "true"
          && !queries.slice(1).some(query => query.matches),
        hidden: document.hidden,
      };
      setAppearance(previous => previous?.theme === next.theme && previous.enabled === next.enabled
        && previous.hidden === next.hidden ? previous : next);
    };
    const observer = new MutationObserver(refresh);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-reduced-transparency", "data-high-contrast"] });
    queries.forEach(query => query.addEventListener("change", refresh));
    document.addEventListener("visibilitychange", refresh);
    refresh();
    return () => {
      observer.disconnect();
      queries.forEach(query => query.removeEventListener("change", refresh));
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return <span aria-hidden="true" className="cw-composer-action-material">
    {appearance?.enabled && <MetalBoundary><Suspense fallback={null}>
      <LiquidMetal paused={paused || appearance.hidden} theme={appearance.theme} />
    </Suspense></MetalBoundary>}
    <span className="cw-composer-action-material__face" />
  </span>;
}

export function ComposerPlusIcon() {
  return <svg aria-hidden="true" focusable="false" className="cw-composer-action-icon" viewBox="0 0 12 12" fill="currentColor"><path d="M5.5 10V6.5H2a.5.5 0 0 1 0-1h3.5V2a.5.5 0 0 1 1 0v3.5H10a.5.5 0 0 1 0 1H6.5V10a.5.5 0 0 1-1 0Z" /></svg>;
}

export function ComposerMentionIcon() {
  return <svg aria-hidden="true" focusable="false" className="cw-composer-action-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="9.75" cy="10" r="2.5" /><path d="M12.25 7.5V10c0 3.3 4.5 3.3 4.5 0 0-4-2.75-6.75-6.75-6.75S3.25 6 3.25 10s2.75 6.75 6.75 6.75c1.6 0 3-.45 4.14-1.25" /></svg>;
}

/** The four-bar voice glyph used by the Praxa composer. */
export function ComposerVoiceIcon() {
  return <svg aria-hidden="true" focusable="false" className="cw-composer-action-icon cw-composer-action-icon--voice" viewBox="0 0 24 24">
    <rect x="4" y="10" width="1.8" height="4.8" rx="0.9" />
    <rect x="9" y="5" width="1.8" height="14.8" rx="0.9" />
    <rect x="14" y="8" width="1.8" height="8.8" rx="0.9" />
    <rect x="19" y="10" width="1.8" height="4.8" rx="0.9" />
  </svg>;
}

export function ComposerSendIcon({ compact = false }: { compact?: boolean }) {
  return compact ? <svg aria-hidden="true" focusable="false" className="cw-composer-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 7-7 7 7M12 19V5" /></svg>
    : <svg aria-hidden="true" focusable="false" className="cw-composer-action-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M16.25 3.75V7.2c0 1.68 0 2.52-.33 3.16a3 3 0 0 1-1.31 1.31c-.64.33-1.48.33-3.16.33H3M6.75 7.75 2.5 12l4.25 4.25" /></svg>;
}
