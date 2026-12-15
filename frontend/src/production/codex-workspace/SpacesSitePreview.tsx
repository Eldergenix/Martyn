import { useEffect, useRef, useState } from "react";
import { spacesPreviewDocument, SPACES_PREVIEW_PARTITION_PREFIX } from "../../../../source/shared/spaces-preview";

export function SpacesSitePreview({ html, title }: { html: string; title: string }) {
  const host = useRef<HTMLDivElement>(null);
  const partition = useRef(`${SPACES_PREVIEW_PARTITION_PREFIX}${crypto.randomUUID().replaceAll("-", "")}`);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!host.current) return;
    setError("");
    const guest = document.createElement("webview");
    try {
      const bytes = new TextEncoder().encode(spacesPreviewDocument(html));
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      guest.setAttribute("partition", partition.current);
      guest.setAttribute("webpreferences", "contextIsolation=yes,sandbox=yes,nodeIntegration=no,nodeIntegrationInSubFrames=no,nodeIntegrationInWorker=no,webSecurity=yes");
      guest.setAttribute("src", `data:text/html;charset=utf-8;base64,${btoa(binary)}`);
      guest.setAttribute("aria-label", `${title} site preview`);
      guest.style.cssText = "display:flex;width:100%;height:100%;min-height:420px;background:white;";
      const failed = () => setError("The site preview could not open. Reopen the site after updating the local app.");
      guest.addEventListener("did-fail-load", failed);
      guest.addEventListener("render-process-gone", failed);
      host.current.appendChild(guest);
      return () => { guest.removeEventListener("did-fail-load", failed); guest.removeEventListener("render-process-gone", failed); guest.remove(); };
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  }, [html, title]);
  return <div className="sp-site-preview" style={{ height: "100%", minHeight: 420 }}>{error ? <p role="alert">{error}</p> : null}<div ref={host} style={{ height: "100%" }}/></div>;
}
