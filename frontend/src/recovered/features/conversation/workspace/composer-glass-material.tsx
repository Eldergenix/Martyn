import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

interface RefractionMap { width: number; height: number; padding: number; image: string }

const REGULAR_GLASS_BLUR = 11;
const REFRACTIVE_RIM_BLUR = 2.5;
const RIM_DETAIL_WEIGHT = 0.4;
const RED_REFRACTION = 28;
const GREEN_REFRACTION = 27.3;
const BLUE_REFRACTION = 26.6;

/** Chromium backdrop refraction: only the background passes through this lens. */
export function ComposerGlassMaterial() {
  const element = useRef<HTMLDivElement>(null);
  const filterId = `composer-glass-${useId().replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const [map, setMap] = useState<RefractionMap | null>(null);

  useEffect(() => {
    const surface = element.current;
    if (!surface || typeof ResizeObserver === "undefined"
        || !CSS.supports("backdrop-filter", 'url("#glass")')) return;
    let previousSize = "";
    let densityQuery: MediaQueryList | null = null;
    let glassEnabled = false;
    const reducedTransparency = window.matchMedia("(prefers-reduced-transparency: reduce)");
    const increasedContrast = window.matchMedia("(prefers-contrast: more)");
    const updateMap = (width: number, height: number) => {
      if (!glassEnabled || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
      const computedRadius = parseFloat(getComputedStyle(surface).borderTopLeftRadius);
      const radius = Math.min(Number.isFinite(computedRadius) ? Math.max(0, computedRadius) : 22, width / 2, height / 2);
      const pixelRatio = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
      const size = `${width}:${height}:${radius}:${pixelRatio}`;
      if (size === previousSize) return;
      previousSize = size;
      setMap(createRefractionMap(width, height, radius, pixelRatio));
    };
    const refreshDensity = () => {
      densityQuery?.removeEventListener("change", refreshDensity);
      densityQuery = null;
      if (!glassEnabled) return;
      const style = getComputedStyle(surface);
      updateMap(parseFloat(style.width), parseFloat(style.height));
      densityQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      densityQuery.addEventListener("change", refreshDensity);
    };
    const observer = new ResizeObserver(([entry]) => updateMap(entry.contentRect.width, entry.contentRect.height));
    const refreshPreferences = () => {
      const root = document.documentElement.dataset;
      const enableGlass = root.reducedTransparency !== "true" && root.highContrast !== "true"
        && !reducedTransparency.matches && !increasedContrast.matches;
      if (glassEnabled !== enableGlass) {
        glassEnabled = enableGlass;
        previousSize = "";
        if (glassEnabled) {
          // A hidden preview can suspend frames; prepare the first lens immediately.
          refreshDensity();
          observer.observe(surface);
        } else {
          observer.disconnect();
          densityQuery?.removeEventListener("change", refreshDensity);
          densityQuery = null;
          setMap(null);
        }
      }
    };
    const preferenceObserver = new MutationObserver(refreshPreferences);
    preferenceObserver.observe(document.documentElement, { attributes: true,
      attributeFilter: ["data-reduced-transparency", "data-high-contrast"] });
    const preferenceQueries = [reducedTransparency, increasedContrast];
    preferenceQueries.forEach(query => query.addEventListener("change", refreshPreferences));
    refreshPreferences();
    return () => {
      observer.disconnect();
      densityQuery?.removeEventListener("change", refreshDensity);
      preferenceObserver.disconnect();
      preferenceQueries.forEach(query => query.removeEventListener("change", refreshPreferences));
    };
  }, []);

  return <div aria-hidden="true" className="cw-composer-glass" data-refractive={map !== null || undefined}
    ref={element} style={{ "--composer-refraction": `url("#${filterId}")` } as CSSProperties}>
    {map && <svg className="cw-composer-glass__filters" focusable="false" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id={filterId} x={-map.padding} y={-map.padding}
          width={map.width + map.padding * 2} height={map.height + map.padding * 2}
          filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation={REGULAR_GLASS_BLUR} edgeMode="duplicate" result="frostedBackdrop" />
          <feGaussianBlur in="SourceGraphic" stdDeviation={REFRACTIVE_RIM_BLUR} edgeMode="duplicate" result="rimBackdrop" />
          <feImage href={map.image} x={-map.padding} y={-map.padding}
            width={map.width + map.padding * 2} height={map.height + map.padding * 2}
            preserveAspectRatio="none" result="lens" />
          <feDisplacementMap in="rimBackdrop" in2="lens" scale={RED_REFRACTION} xChannelSelector="R" yChannelSelector="G" result="red" />
          <feColorMatrix in="red" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="redChannel" />
          <feDisplacementMap in="rimBackdrop" in2="lens" scale={GREEN_REFRACTION} xChannelSelector="R" yChannelSelector="G" result="green" />
          <feColorMatrix in="green" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="greenChannel" />
          <feDisplacementMap in="rimBackdrop" in2="lens" scale={BLUE_REFRACTION} xChannelSelector="R" yChannelSelector="G" result="blue" />
          <feColorMatrix in="blue" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blueChannel" />
          <feBlend in="redChannel" in2="greenChannel" mode="screen" result="redGreen" />
          <feBlend in="redGreen" in2="blueChannel" mode="screen" result="refractedBackdrop" />
          {/* Blue encodes the feathered rim weight; RG retain displacement. */}
          <feColorMatrix in="lens" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0" result="rimMask" />
          <feComposite in="refractedBackdrop" in2="rimMask" operator="in" result="refractiveRim" />
          <feComposite in="frostedBackdrop" in2="rimMask" operator="out" result="frostedBody" />
          <feComposite in="refractiveRim" in2="frostedBody" operator="arithmetic" k2="1" k3="1" />
        </filter>
      </defs>
    </svg>}
  </div>;
}

/** A convex rim bends the backdrop inward, with a smooth join at both edges. */
function createRefractionMap(width: number, height: number, radius: number, pixelRatio: number): RefractionMap | null {
  // Include the blur kernel and the largest displacement outside the silhouette.
  const padding = Math.ceil(REGULAR_GLASS_BLUR * 3 + RED_REFRACTION / 2);
  const mapWidth = width + padding * 2;
  const mapHeight = height + padding * 2;
  const rasterWidth = Math.ceil(mapWidth * pixelRatio);
  const rasterHeight = Math.ceil(mapHeight * pixelRatio);
  // Raster density changes sampling only; the lens remains in exact CSS coordinates.
  const sampleWidth = mapWidth / rasterWidth;
  const sampleHeight = mapHeight / rasterHeight;
  const canvas = document.createElement("canvas");
  canvas.width = rasterWidth;
  canvas.height = rasterHeight;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(rasterWidth, rasterHeight);
  const rim = Math.min(22, radius > 0 ? radius : 22, width / 2, height / 2);
  const edgeFeather = Math.min(3, rim / 4);
  for (let y = 0; y < rasterHeight; y++) {
    for (let x = 0; x < rasterWidth; x++) {
      const index = (y * rasterWidth + x) * 4;
      const dx = (x + 0.5) * sampleWidth - padding - width / 2;
      const dy = (y + 0.5) * sampleHeight - padding - height / 2;
      const qx = Math.abs(dx) - (width / 2 - radius);
      const qy = Math.abs(dy) - (height / 2 - radius);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const length = Math.hypot(ox, oy);
      const distance = radius - length - Math.min(Math.max(qx, qy), 0);
      const t = Math.max(0, Math.min(1, distance / rim));
      const edge = Math.max(0, Math.min(1, distance / edgeFeather));
      // Feather the silhouette, then taper uniformly into the softly blurred body.
      // This avoids a separate sharp band halfway through the convex rim.
      const rimProfile = edge * edge * (3 - 2 * edge) * (1 - t * t * (3 - 2 * t));
      const strength = rimProfile * 0.58;
      const nx = length > 0 ? Math.sign(dx) * ox / length : qx > qy ? Math.sign(dx) : 0;
      const ny = length > 0 ? Math.sign(dy) * oy / length : qy >= qx ? Math.sign(dy) : 0;
      image.data[index] = Math.round(127.5 - nx * strength * 127.5);
      image.data[index + 1] = Math.round(127.5 - ny * strength * 127.5);
      image.data[index + 2] = Math.round(rimProfile * RIM_DETAIL_WEIGHT * 255);
      image.data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return { width, height, padding, image: canvas.toDataURL() };
}
