import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { SandBoxRuntime } from "../../../../source/shared/box-runtime";
import { isInferenceModelId, OPENAI_MODEL_ID } from "../../../../source/shared/inference-provider-models";
import type { AgentModelSelection, DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import { loadInferenceRouter, saveInferenceRouter, type InferenceRouterSnapshot } from "../../recovered/features/settings/overlay/provider-settings-model";
import { routerProviderById } from "../../recovered/features/settings/overlay/router";
import { SandPopover } from "../../recovered/ui/sand-floating-primitives";
import { SandButton } from "../../recovered/ui/sand-kit-primitives";
import { CursorIcon } from "./CursorIcon";
import "./composer-model-control.css";

export interface ComposerModelControlProps {
  bridge: DesktopBridge;
  runtime: SandBoxRuntime | null;
  disabled?: boolean;
  scopeKey?: string;
  newConversation?: boolean;
  onOpenSettings(): void;
}

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Uses the same provider settings as requests; cloud routing remains managed. */
export function ComposerModelControl({ bridge, runtime, disabled, scopeKey, newConversation = true, onOpenSettings }: ComposerModelControlProps) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<InferenceRouterSnapshot | null>(null);
  const [cursorModel, setCursorModel] = useState<AgentModelSelection | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestRef = useRef(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const fieldId = useId();
  const cloud = runtime === "e2b";

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    setSnapshot(null);
    setCursorModel(null);
    setDraft("");
    setError(null);
    setNotice(null);
    if (runtime == null || runtime === "e2b") { setLoading(false); return; }
    setLoading(true);
    try {
      const next = await loadInferenceRouter(bridge);
      const model = next.provider === "cursor" && newConversation ? await bridge.agent.getDefaultModel() : null;
      if (request !== requestRef.current) return;
      setSnapshot(next);
      setCursorModel(model);
      setDraft(next.provider === "cursor" ? model?.modelId ?? "" : next.models[next.provider] ?? "");
    } catch (reason) {
      if (request === requestRef.current) setError(errorText(reason));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [bridge, runtime, scopeKey, newConversation]);

  useEffect(() => {
    setOpen(false);
    setBusy(false);
    void refresh();
    return () => { requestRef.current += 1; };
  }, [refresh]);

  useEffect(() => {
    if (open && !loading) contentRef.current?.querySelector<HTMLInputElement | HTMLButtonElement>("input:not(:disabled), button:not(:disabled)")?.focus({ preventScroll: true });
  }, [open, loading]);

  const provider = snapshot?.provider;
  const savedModel = provider === "cursor" ? cursorModel?.modelId ?? "" : provider == null ? "" : snapshot?.models[provider] ?? "";
  const activeModel = provider === "openai" ? OPENAI_MODEL_ID
    : provider === "cursor" ? newConversation ? cursorModel?.modelId ?? "Praxa default" : "Agent model"
      : provider == null ? "Model" : snapshot?.effectiveModels[provider]?.model ?? snapshot?.models[provider] ?? "Provider default";
  const label = cloud ? "Praxa cloud" : runtime == null ? "Model" : loading ? "Loading model…" : activeModel;
  const editable = snapshot != null && !cloud && provider !== "openai" && (provider !== "cursor" || newConversation);

  const saveModel = async () => {
    if (snapshot == null || !editable || busy || loading || disabled) return;
    const value = draft.trim();
    if (value !== "" && !isInferenceModelId(value)) { setError("Enter a model ID with no spaces, up to 200 characters."); return; }
    if (snapshot.provider === "cursor" && value === "") { setError("Enter the default model ID for new agents."); return; }
    const request = requestRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (snapshot.provider === "cursor") {
        const saved = await bridge.agent.setDefaultModel({ modelId: value, maxMode: cursorModel?.maxMode ?? true, parameters: cursorModel?.parameters ?? [] });
        if (saved == null || saved.modelId !== value) throw new Error("The default model was not saved by the computer.");
        if (request !== requestRef.current) return;
        setCursorModel(saved);
        setDraft(saved.modelId);
        setNotice("Default saved for new agents.");
      } else {
        const next = await saveInferenceRouter(bridge, snapshot.provider, value || null);
        if (request !== requestRef.current) return;
        setSnapshot(next);
        setDraft(next.provider === "cursor" ? "" : next.models[next.provider] ?? "");
        setNotice(next.synced === false ? "Saved locally. Your computer will sync when it reconnects." : "Saved for your next messages in local chats.");
      }
    } catch (reason) {
      if (request === requestRef.current) setError(errorText(reason));
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  };

  const content = <div ref={contentRef} className="cw-composer-model__body">
    <div className="cw-composer-model__heading"><strong>{cloud ? "Cloud model" : "Model"}</strong>{provider != null ? <span>{routerProviderById(provider).label}</span> : null}</div>
    {cloud ? <><strong>Managed by Praxa</strong><p>Your cloud agent service selects the model. Local model overrides do not change cloud chats.</p></>
      : runtime == null ? <p role="status">Model settings are available when the agent service connects.</p>
        : loading ? <p role="status">Loading the current model…</p>
          : snapshot != null ? <>
            <strong className="cw-composer-model__current">{activeModel}</strong>
            {provider === "openai" ? <p>This model is fixed by the app.</p>
              : provider === "cursor" && !newConversation ? <p>This agent keeps its own model selection. Model settings control defaults for new agents.</p>
                : <>
                  <label className="cw-composer-model__field" htmlFor={fieldId}>
                    <span>{provider === "cursor" ? "Default for new agents" : "Model override"}</span>
                    <input id={fieldId} value={draft} disabled={busy || disabled} maxLength={200} autoComplete="off" spellCheck={false} placeholder={provider === "cursor" ? "Model ID" : "Provider default"} onChange={event => { setDraft(event.currentTarget.value); setNotice(null); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void saveModel(); } }} />
                  </label>
                  <p>{provider === "cursor" ? "Use a model available to your account. Existing agents retain their current model." : "Applies to your local chats. Leave empty to follow the provider’s configured default."}</p>
                  <SandButton size="sm" variant="secondary" disabled={busy || disabled || draft.trim() === savedModel} onClick={() => void saveModel()}>{busy ? "Saving…" : "Save model"}</SandButton>
                </>}
          </> : null}
    {error ? <div className="cw-composer-model__error"><p role="alert">{error}</p>{snapshot == null && !loading ? <SandButton size="sm" variant="secondary" onClick={() => void refresh()} disabled={disabled}>Retry</SandButton> : null}</div> : null}
    {notice ? <p role="status">{notice}</p> : null}
    <div className="cw-composer-model__separator" />
    <button type="button" className="ui-menu__row cw-composer-model__settings" disabled={busy || disabled} onClick={() => { setOpen(false); onOpenSettings(); }}><CursorIcon name="settings" /><span>Model settings</span><CursorIcon name="chevron-right" /></button>
  </div>;

  return <SandPopover open={open} onOpenChange={next => { setOpen(next); if (next && !busy) void refresh(); }} placement="top-end" offset={8} ariaLabel="Composer model" contentClassName="cw-composer-model__popover" content={content}>
    <button type="button" className="cw-composer-model__trigger" disabled={disabled} aria-label={`Model: ${label}`} title={label}><span>{label}</span><CursorIcon name="chevron-down" size={12} /></button>
  </SandPopover>;
}
