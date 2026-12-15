import { useState } from "react";
import { TOOL_ASSET_URLS } from "../../recovered/features/onboarding/signed-in/tool-assets";
import praxaLogo from "../../assets/praxa-app-icon.png";
import gmailLogo from "./connector-logos/gmail.png";
import calendarLogo from "./connector-logos/googlecalendar.png";
import driveLogo from "./connector-logos/googledrive.png";
import googleLogo from "./connector-logos/google.png";
import instagramLogo from "./connector-logos/instagram.svg";
import facebookLogo from "./connector-logos/facebook.svg";
import discordLogo from "./connector-logos/discord.svg";
import tiktokLogo from "./connector-logos/tiktok.svg";
import xLogo from "./connector-logos/twitter.svg";
import linkLogo from "./connector-logos/link.png";

const ALIASES: Readonly<Record<string, string>> = {
  google_calendar: "googlecalendar", gcalendar: "googlecalendar",
  google_drive: "googledrive", gdrive: "googledrive",
  google_super: "google", googlesuper: "google", x: "twitter", tik_tok: "tiktok",
  microsoft_365: "microsoft-365", microsoft_outlook: "outlook", stripe_link: "link", link_by_stripe: "link",
};
const BUNDLED: Readonly<Record<string, string>> = {
  gmail: gmailLogo, googlecalendar: calendarLogo, googledrive: driveLogo, google: googleLogo,
  instagram: instagramLogo, facebook: facebookLogo, discord: discordLogo,
  tiktok: tiktokLogo, twitter: xLogo, link: linkLogo, agent_inbox: praxaLogo,
};

function validImage(url: string | undefined): string | undefined {
  if (!url) return;
  if (/^(?:data:image\/|file:\/\/|sand-asset:|app:)/i.test(url)) return url;
  try { const parsed = new URL(url); if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return parsed.href; } catch { /* Invalid image metadata. */ }
}

function BrandImage({ sources, name }: { sources: readonly string[]; name: string }) {
  const [index, setIndex] = useState(0);
  return <span className="cw-agent-setup__service-logo cw-connector-logo" aria-hidden="true">
    {sources[index] ? <img src={sources[index]} alt="" referrerPolicy="no-referrer" onError={() => setIndex(value => value + 1)} /> : <span className="cw-connector-logo__wordmark">{name}</span>}
  </span>;
}

/** Shared brand sources for account cards and inline composer references. */
export function connectorLogoSources(toolkit: string, iconUrl?: string): readonly string[] {
  const raw = toolkit.replace(/^connector:/, "").toLowerCase();
  const slug = ALIASES[raw] ?? raw;
  const bundled = BUNDLED[slug] ?? TOOL_ASSET_URLS[slug];
  const provider = validImage(iconUrl);
  const cdn = /^[a-z][a-z0-9_-]{1,79}$/.test(slug) && !["google", "agent_inbox", "link"].includes(slug)
    ? `https://logos.composio.dev/api/${encodeURIComponent(slug)}` : undefined;
  const sources = [...new Set([bundled, provider, cdn].filter((url): url is string => !!url))];
  return sources;
}

/** Real brand assets, with bundled logos for common services and Composio's logo CDN for its catalog. */
export function ConnectorLogo({ toolkit, name, iconUrl }: { toolkit: string; name: string; iconUrl?: string }) {
  const sources = connectorLogoSources(toolkit, iconUrl);
  return <BrandImage key={sources.join("|")} sources={sources} name={name} />;
}
