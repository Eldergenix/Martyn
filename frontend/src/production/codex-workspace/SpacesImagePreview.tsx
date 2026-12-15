import { memo, useEffect, useRef, useState } from "react";
import { SpacesIcon } from "./SpacesIcon";
import { StudioAssetPreview } from "./StudioMedia";
import { isLocalSpacesImage, type SpacesImageAsset, type SpacesImageService } from "./spaces-image-service";

function LocalPreview({ service, asset, controls }: { service: SpacesImageService; asset: SpacesImageAsset; controls: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(controls);
  const [state, setState] = useState<{ id: string; url?: string; error?: string }>({ id: asset.id });
  useEffect(() => {
    if (controls || visible || !host.current) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "200px" });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [controls, visible]);
  useEffect(() => {
    if (!visible && !controls) return;
    let active = true;
    setState({ id: asset.id });
    void service.read(asset).then(value => { if (active) setState({ id: asset.id, url: value.url }); })
      .catch(error => { if (active) setState({ id: asset.id, error: error instanceof Error ? error.message : "Preview unavailable" }); });
    return () => { active = false; };
  }, [service, asset.id, visible, controls]);
  const url = state.id === asset.id ? state.url : undefined;
  const error = state.id === asset.id ? state.error : undefined;
  return <span ref={host} className="sp-local-image-preview" style={isLocalSpacesImage(asset) ? { aspectRatio: `${asset.width} / ${asset.height}` } : undefined}>
    {url ? <img src={url} alt={asset.name} decoding="async" onError={() => setState({ id: asset.id, error: "Preview unavailable" })} />
      : <span className="cw-studio-media-fallback" title={error}><SpacesIcon name="image" size={24}/>{error ? "Preview unavailable" : controls ? "Loading image…" : ""}</span>}
  </span>;
}

export const SpacesImagePreview = memo(function SpacesImagePreview({ service, asset, controls = false }: { service: SpacesImageService; asset: SpacesImageAsset; controls?: boolean }) {
  return isLocalSpacesImage(asset) ? <LocalPreview key={asset.id} service={service} asset={asset} controls={controls}/> : <StudioAssetPreview asset={asset} controls={controls}/>;
});
