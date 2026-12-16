# Shared text chat

Run this Node service separately from Electron. Only the service and its trusted proxy hold upstream keys. Use a dedicated provider account with paid fallbacks and automatic credit purchases disabled. Never put the service environment in an app bundle, renderer, desktop settings or repository.

## Local operation

1. Set the relevant service variables below in the server process. Without them, the service lists no models.
2. From the repository root on Node 26, run `node server/free-models/index.mjs`. It binds to `127.0.0.1` on port `8787`, configurable with `NULLWRIGHT_FREE_PORT`.
3. Start the desktop with only `NULLWRIGHT_FREE_GATEWAY_URL=http://127.0.0.1:8787` for this feature. A remote URL must use HTTPS. Leave this unset to disable shared access.

| Route | Required service variables | Eligibility |
| --- | --- | --- |
| OpenRouter | `NULLWRIGHT_FREE_OPENROUTER_KEY` | Explicit [free variants](https://openrouter.ai/collections/free-models/) with text input, text output and all listed rates at zero. |
| Cloudflare AI Gateway | OpenRouter key above plus `NULLWRIGHT_FREE_CF_ACCOUNT_ID`, `NULLWRIGHT_FREE_CF_GATEWAY_ID`, `NULLWRIGHT_FREE_CF_TOKEN` | Uses the [authenticated](https://developers.cloudflare.com/ai-gateway/configuration/authentication/) [OpenRouter route](https://developers.cloudflare.com/ai-gateway/usage/providers/openrouter/). Cloudflare's own [free gateway features](https://developers.cloudflare.com/ai-gateway/reference/pricing/) do not establish inference pricing. |
| LiteLLM | `NULLWRIGHT_FREE_LITELLM_URL` (proxy root), `NULLWRIGHT_FREE_LITELLM_KEY` | Only a trusted, fixed [pass-through](https://docs.litellm.ai/docs/proxy/pass_through) to OpenRouter as shown below. The proxy holds its own upstream key. |
| Vercel AI Gateway | `NULLWRIGHT_FREE_VERCEL_KEY`, `NULLWRIGHT_FREE_VERCEL_MODELS` (comma-separated reviewed IDs) | Review each model's public price and terms for ongoing no-charge use. [Included credits](https://vercel.com/docs/ai-gateway/pricing) do not qualify. The service requires zero prices in the [model catalog](https://ai-gateway.vercel.sh/v1/models) and every provider endpoint, then [restricts routing](https://vercel.com/docs/ai-gateway/models-and-providers/provider-options) to those providers. |

The service excludes the [NVIDIA Developer Program](https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317) and [NVIDIA trial endpoints](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free) from shared use. Free providers can retain prompts and responses for training. Avoid confidential or personal material.

### LiteLLM

Merge this route into the trusted proxy's existing authenticated configuration. Use a dedicated scoped proxy key. Keep model rewriting, proxy surcharges, fallback models and paid integrations disabled. Verify the proxy preserves the request body before enabling it.

```yaml
general_settings:
  pass_through_endpoints:
    - path: "/nullwright-openrouter"
      target: "https://openrouter.ai/api/v1/chat/completions"
      headers:
        Authorization: "Bearer os.environ/NULLWRIGHT_FREE_OPENROUTER_KEY"
        content-type: application/json
      forward_headers: false
```

## Request and cost boundaries

`GET /models` returns `{ models: [{ id, label }] }`. `POST /chat` accepts only `{ id, messages }` with text-only user and assistant turns ending in a user turn. It returns `{ text }` or a generic error. The ID is `sponsored:<gateway>:<model>`. No client provider key, extra fields, tools, paid fallback, or automatic retries are supported.

Every send fetches new upstream pricing before inference. A missing price, removed model, conflicting duplicate, or nonzero charge blocks that route. OpenRouter requests also set [maximum prices](https://openrouter.ai/docs/guides/routing/provider-selection) of zero for prompt, completion and request. Vercel checks rely on published rates at send time. They cannot guarantee against stale upstream prices or changes after the check. Leave Vercel disabled if a provider-enforced price ceiling is required. Hosting and proxy costs are separate.

This is an anonymous, single-process service. It permits four concurrent requests, five chat attempts per client address per minute, twenty overall per minute, and fifty overall per UTC day. It accepts up to 60 messages and 54,000 characters in a 256 KiB body. Replies request at most 2,048 tokens. The service does not persist messages. Quotas reset at process restart, and a reverse proxy uses one shared address. Public hosting requires independent access and quota controls at the edge. No desktop secret can authenticate an installed app securely.

Run `node --test tests/sponsored.test.mjs` for the local desktop-to-service workflow with offline provider fixtures.
