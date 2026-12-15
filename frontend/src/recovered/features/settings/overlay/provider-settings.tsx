import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ProductionCoordinatorClient } from "../../../../production/coordinator-client";
import { usePraxaRuntime } from "../../../../production/codex-workspace/praxa-runtime";
import type { AgentModelSelection, DesktopBridge, SecretsSnapshot } from "../../../contracts/desktop-bridge";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { isInferenceModelId, OPENAI_MODEL_ID } from "../../../../../../source/shared/inference-provider-models";
import { isRouterProviderId, ROUTER_PROVIDERS, routerProviderById, type RouterProviderId } from "./router";
import { loadInferenceRouter, saveInferenceRouter, type InferenceRouterSnapshot } from "./provider-settings-model";
import { useSettingsDirty } from "./navigation-guard";
import "./provider-settings.css";

export interface ProviderSettingsPanelProps {
  bridge: DesktopBridge;
  coordinatorClient?: ProductionCoordinatorClient | null;
  onProviderChanged?(provider: RouterProviderId): void;
}

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function ProviderSettingsPanel(props: ProviderSettingsPanelProps) {
  const runtime = usePraxaRuntime(props.bridge.agent, props.coordinatorClient ?? null, "provider-settings");
  if (runtime == null) return <div className="praxa-provider-settings"><p role="status">Provider settings are available once the current agent service is confirmed. Reopen this section if the connection is unavailable.</p></div>;
  if (runtime === "e2b") return <div className="praxa-provider-settings">
    <p className="praxa-provider-settings__intro">Your chats use Praxa's cloud agent service.</p>
    <div className="praxa-provider-settings__card">
      <div className="praxa-provider-settings__connection"><strong>Cloud provider and model</strong><span className="praxa-provider-settings__badge">Managed by Praxa</span></div>
      <p>Praxa's cloud model catalog determines the model used for these chats. Provider accounts, API keys, and model overrides are available when the app uses a local runtime.</p>
    </div>
  </div>;
  return <LocalProviderSettingsPanel {...props} />;
}

function LocalProviderSettingsPanel({ bridge, coordinatorClient, onProviderChanged }: ProviderSettingsPanelProps) {
  const [snapshot, setSnapshot] = useState<InferenceRouterSnapshot | null>(null);
  const [secrets, setSecrets] = useState<SecretsSnapshot | null>(null);
  const [cursorSignedIn, setCursorSignedIn] = useState<boolean | null>(null);
  const [cursorModel, setCursorModel] = useState<AgentModelSelection | null>(null);
  const [model, setModel] = useState("");
  const [keyDraft, setKeyDraft] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [secretError, setSecretError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fieldId = useId();
  const onProviderChangedRef = useRef(onProviderChanged);
  onProviderChangedRef.current = onProviderChanged;
  const savedModel = snapshot?.provider === "cursor" ? cursorModel?.modelId ?? "" : snapshot == null ? "" : snapshot.models[snapshot.provider] ?? "";
  const dirty = keyDraft.length > 0 || (snapshot?.provider !== "openai" && model.trim() !== savedModel);
  useSettingsDirty(dirty);

  const applySnapshot = useCallback((next: InferenceRouterSnapshot) => {
    setSnapshot(next);
    onProviderChangedRef.current?.(next.provider);
    if (next.provider !== "cursor") setModel(next.models[next.provider] ?? "");
    setConfirmRemove(false);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const results = await Promise.allSettled([loadInferenceRouter(bridge), bridge.secrets.list(), bridge.cursorAccount.getStatus()]);
    const [router, keys, account] = results;
    if (router.status === "fulfilled") {
      applySnapshot(router.value);
      if (router.value.provider === "cursor") {
        try { const value = await bridge.agent.getDefaultModel(); setCursorModel(value); setModel(value?.modelId ?? ""); }
        catch (reason) { setError(`Default model unavailable: ${errorText(reason)}`); }
      }
    } else setError(errorText(router.reason));
    if (keys.status === "fulfilled") { setSecrets(keys.value); setSecretError(null); }
    else { setSecrets(null); setSecretError(errorText(keys.reason)); }
    setCursorSignedIn(account.status === "fulfilled" ? account.value.kind === "logged-in" : null);
    setLoading(false);
  }, [bridge, applySnapshot]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => coordinatorClient?.subscribeTransport(state => { if (state === "connected" && !dirty && !busy) void refresh(); }), [coordinatorClient, refresh, dirty, busy]);

  const changeProvider = async (provider: string) => {
    if (!isRouterProviderId(provider) || snapshot?.provider === provider || busy || dirty) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const next = await saveInferenceRouter(bridge, provider);
      applySnapshot(next);
      if (provider === "cursor") { const value = await bridge.agent.getDefaultModel(); setCursorModel(value); setModel(value?.modelId ?? ""); }
      setNotice(next.synced === false ? "Provider saved for local chats. The computer could not be reached; it will sync when it reconnects." : "Provider saved. Your next messages will use this provider.");
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };

  const saveModel = async () => {
    if (snapshot == null || snapshot.provider === "openai" || busy) return;
    const value = model.trim();
    if (value !== "" && !isInferenceModelId(value)) { setError("Enter a model ID with no spaces, up to 200 characters."); return; }
    if (snapshot.provider === "cursor" && value === "") { setError("Enter the Cursor model ID to use by default."); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      if (snapshot.provider === "cursor") {
        const saved = await bridge.agent.setDefaultModel({ modelId: value, maxMode: true, parameters: cursorModel?.parameters ?? [] });
        if (saved == null || saved.modelId !== value) throw new Error("The default model was not saved by the computer.");
        setCursorModel(saved); setModel(saved.modelId);
        setNotice("Default model saved for new Cursor agents.");
      } else {
        const next = await saveInferenceRouter(bridge, snapshot.provider, value || null);
        applySnapshot(next);
        setNotice(next.synced === false ? "Model saved for local chats. The computer could not be reached; it will sync when it reconnects." : "Model saved. It will be used on the next message.");
      }
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };

  const mutateKey = async (remove: boolean) => {
    if (snapshot == null || (snapshot.provider !== "openai" && snapshot.provider !== "openrouter") || busy) return;
    const name = snapshot.provider === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY";
    const value = keyDraft.trim();
    if (!remove && value.length === 0) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = remove ? await bridge.secrets.remove([name]) : await bridge.secrets.upsert({ [name]: value });
      setKeyDraft(""); setConfirmRemove(false);
      setSecrets(await bridge.secrets.list());
      setNotice(result.synced ? (remove ? "Saved key removed." : "API key saved and synced to the computer.") : (remove ? "Key removed locally. The computer could not be reached to sync this change." : "Key saved locally. The computer could not be reached to sync this change."));
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };

  if (snapshot == null) return <div className="praxa-provider-settings"><p role={error ? "alert" : "status"}>{error ?? "Loading provider settings…"}</p>{error ? <SandButton size="sm" variant="secondary" onClick={() => void refresh()} disabled={loading}>Retry</SandButton> : null}</div>;
  const provider = snapshot.provider;
  const selected = routerProviderById(provider);
  const apiProvider = provider === "openai" || provider === "openrouter" ? provider : null;
  const secretName = apiProvider === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY";
  const hasSavedKey = apiProvider != null && secrets?.keys.includes(secretName) === true;
  const hasEnvironmentKey = apiProvider != null && snapshot.environmentCredentials[apiProvider];
  const cli = provider === "codex" || provider === "claude-code" ? snapshot.local[provider] : null;
  const effectiveModel = provider === "cursor" ? null : snapshot.effectiveModels[provider];
  const usage = snapshot.usage[provider];
  return <div className="praxa-provider-settings">
    <p className="praxa-provider-settings__intro">Choose the account and model used by your agents. Agent names, instructions, and chat history stay with each conversation.</p>
    <section>
      <h3>Provider</h3>
      <div className="sand-settings-row">
        <span className="sand-settings-copy"><strong>Route agent requests through</strong><small>{selected.description}</small></span>
        <SandSelect ariaLabel="Inference provider" className="ui-select-trigger" disabled={busy || loading || dirty} options={ROUTER_PROVIDERS.map(option => ({ value: option.id, label: option.label }))} onValueChange={value => void changeProvider(value)} value={provider} placement="bottom-end" />
      </div>
    </section>
    <section>
      <h3>Connection</h3>
      <div className="praxa-provider-settings__card">
        {apiProvider ? <>
          <div className="praxa-provider-settings__connection"><strong>{hasSavedKey ? "Saved API key" : hasEnvironmentKey ? "Environment API key" : "API key required"}</strong><span className="praxa-provider-settings__badge" data-ready={hasSavedKey || hasEnvironmentKey}>{hasSavedKey || hasEnvironmentKey ? "Configured" : "Not configured"}</span></div>
          <p>{hasSavedKey ? "Your saved key is stored separately from app preferences. Its value is never shown here." : hasEnvironmentKey ? "An API key is supplied by your local environment. Save a key here to use it instead." : "Add your account's API key to enable requests through this provider."}</p>
          {secrets?.isPersistent === false ? <p role="status">Secure persistent storage is unavailable. Keys will only last for this app session.</p> : null}
          {secretError ? <p role="alert">Key storage unavailable: {secretError}</p> : null}
          <label className="praxa-provider-settings__field" htmlFor={`${fieldId}-key`}><span>{hasSavedKey ? "Replace API key" : "API key"}</span><input id={`${fieldId}-key`} type="password" autoComplete="new-password" spellCheck={false} value={keyDraft} onChange={event => setKeyDraft(event.target.value)} placeholder={hasSavedKey ? "Enter a replacement key" : "Paste your API key"} disabled={busy || secrets == null} /></label>
          <div className="praxa-provider-settings__actions"><SandButton size="sm" variant="primary" disabled={busy || secrets == null || keyDraft.trim().length === 0} onClick={() => void mutateKey(false)}>Save</SandButton>{hasSavedKey ? <SandButton size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmRemove(true)}>Remove</SandButton> : null}<SandButton size="sm" variant="secondary" onClick={() => void bridge.openExternal(apiProvider === "openai" ? "https://platform.openai.com/api-keys" : "https://openrouter.ai/settings/keys").catch(reason => setError(errorText(reason)))}>Manage</SandButton></div>
          {confirmRemove ? <div className="praxa-provider-settings__confirm" role="alert"><span>Remove this saved key? {hasEnvironmentKey ? "The environment key will be used instead." : "Requests will need another configured key."}</span><SandButton size="sm" variant="secondary" disabled={busy} onClick={() => void mutateKey(true)}>Remove</SandButton><SandButton size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmRemove(false)}>Cancel</SandButton></div> : null}
        </> : provider === "cursor" ? <><div className="praxa-provider-settings__connection"><strong>Praxa account</strong><span className="praxa-provider-settings__badge" data-ready={cursorSignedIn === true}>{cursorSignedIn == null ? "Status unavailable" : cursorSignedIn ? "Signed in" : "Signed out"}</span></div><p>Manage Cursor sign-in from Profile settings.</p></> : <><div className="praxa-provider-settings__connection"><strong>{provider === "codex" ? "Local Codex sign-in" : "Local Claude Code"}</strong><span className="praxa-provider-settings__badge" data-ready={cli?.authenticated === true}>{cli == null ? "Status unavailable" : cli.authenticated ? "Sign-in detected" : "Sign-in required"}</span></div><p>{provider === "codex" ? "Praxa uses your existing ChatGPT sign-in through its own request transport. To sign in, run codex login in your terminal, then refresh." : "Praxa uses your installed Claude Code and its account. Install and sign in to Claude Code, then refresh."}</p>{cli?.executablePath ? <p className="praxa-provider-settings__path">{cli.executablePath}</p> : provider === "claude-code" ? <p>Claude Code executable not found.</p> : null}</>}
          <SandButton size="sm" variant="secondary" disabled={busy || loading || dirty} onClick={() => void refresh()}>{loading ? "Refreshing…" : "Refresh"}</SandButton>
      </div>
    </section>
    <section>
      <h3>Model</h3>
      <div className="praxa-provider-settings__card">
        {provider === "openai" ? <>
          <div className="praxa-provider-settings__connection"><strong>{OPENAI_MODEL_ID}</strong><span className="praxa-provider-settings__badge">Managed by app</span></div>
          <p>All OpenAI requests use {OPENAI_MODEL_ID}. This model is fixed by the app.</p>
        </> : <>
        <label className="praxa-provider-settings__field" htmlFor={`${fieldId}-model`}><span>{provider === "cursor" ? "Default model for new agents" : "Model override"}</span><input id={`${fieldId}-model`} type="text" autoComplete="off" spellCheck={false} maxLength={200} value={model} onChange={event => setModel(event.target.value)} placeholder={effectiveModel?.model ?? "Provider default"} disabled={busy} /></label>
        <p>{provider === "cursor" ? "Use a model ID available to your Praxa account. Existing agents keep their own model selection." : "Leave empty to follow the provider's default or local configuration. An override changes only Praxa requests."}</p>
        {effectiveModel ? <p>Active: <strong>{effectiveModel.model ?? "Provider default"}</strong> · {({ settings: "Praxa setting", environment: "Environment", "local-config": "Local Codex configuration", default: "Provider default" } as Record<string, string>)[effectiveModel.source] ?? effectiveModel.source}</p> : null}
        <div className="praxa-provider-settings__actions"><SandButton size="sm" variant="primary" disabled={busy || model.trim() === savedModel} onClick={() => void saveModel()}>Save</SandButton>{provider !== "cursor" && model !== "" ? <SandButton size="sm" variant="secondary" disabled={busy} onClick={() => setModel("")}>Reset</SandButton> : null}</div>
        </>}
      </div>
    </section>
    {usage && provider !== "cursor" ? <section><h3>Recorded usage</h3><div className="praxa-provider-settings__usage"><div><strong>{usage.requests.toLocaleString()}</strong><span>Requests</span></div><div><strong>{usage.inputTokens.toLocaleString()}</strong><span>Input tokens</span></div><div><strong>{usage.outputTokens.toLocaleString()}</strong><span>Output tokens</span></div></div><p className="praxa-provider-settings__hint">Local counters include requests recorded by this app. Your provider account is the source for billing.</p></section> : null}
    {error ? <p className="praxa-provider-settings__error" role="alert">{error}</p> : null}
    {notice ? <p className="praxa-provider-settings__notice" role="status">{notice}</p> : null}
    {dirty ? <div className="praxa-provider-settings__actions"><p>Save or discard your changes before switching providers.</p><SandButton size="sm" variant="secondary" disabled={busy} onClick={() => { setModel(savedModel); setKeyDraft(""); setError(null); }}>Discard</SandButton></div> : null}
  </div>;
}
