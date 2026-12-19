import type { Provider } from "../../../source/shared/nullwright";
import type { SandboxProvider } from "../../../source/shared/sandboxCredentials";
import abliteration from "./brand/abliteration.svg";
import baseten from "./brand/baseten.svg";
import daytona from "./brand/daytona.svg";
import deepinfra from "./brand/deepinfra.svg";
import e2b from "./brand/e2b.svg";
import modal from "./brand/modal.svg";
import claude from "./brand/claude.svg";
import cloudflare from "./brand/cloudflare.svg";
import openai from "./brand/openai.svg";
import custom from "./brand/custom.svg";
import hinoki from "./brand/hinoki.svg";
import huggingface from "./brand/huggingface.svg";
import litellm from "./brand/litellm.svg";
import local from "./brand/local.svg";
import lysios from "./brand/lysios.svg";
import notholy from "./brand/notholy.svg";
import nvidia from "./brand/nvidia.svg";
import openrouter from "./brand/openrouter.svg";
import vercel from "./brand/vercel.svg";
import "./provider-logo.css";
import "./active-icons.css";

const logos = new Map(Object.entries({
  abliteration, claude, cloudflare, codex: openai, custom, hinoki, huggingface, litellm, local, lysios, notholy, nvidia, openrouter, vercel,
  baseten, daytona, deepinfra, e2b, modal,
} satisfies Record<Provider | "hinoki" | SandboxProvider, string>));

export function ProviderLogo({ provider, size = 20 }: { provider: string; size?: number }) {
  const src = logos.get(provider);
  if (!src) return null;

  return <img className="nw-provider-logo" data-provider={provider} src={src}
    width={size} height={size} alt="" draggable={false}/>;
}
