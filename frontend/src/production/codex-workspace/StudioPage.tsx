import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ContentStudioBridge, StudioAction, StudioActionArgs, StudioActionResults, StudioAsset, StudioDraft, StudioGenerationSettings, StudioJob, StudioModel, StudioProject, StudioSnapshot } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandFloatingPortalContext, SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { CodexIcon } from "./CodexIcon";
import { PageInsights } from "./PageInsights";
import { StudioCreator, type StudioReferenceRole } from "./StudioCreator";
import { StudioCampaignOverview } from "./StudioCampaign";
import { StudioExplore } from "./StudioExplore";
import { StudioCreationCanvas } from "./StudioCreationCanvas";
import { StudioAssetBrowser } from "./StudioAssetBrowser";
import { StudioAssetInspector } from "./StudioAssetInspector";
import { useStudioWorkingCopy } from "./useStudioWorkingCopy";
import { StudioCreativeDrafts } from "./StudioCreativeDrafts";
import { creationFingerprint, creativeDraftStorageKey, readCreativeDrafts, restoreCreativeDraft, type StudioCreation, type StudioCreativeDraft } from "./studio-creative-drafts";
import type { StudioExample } from "./studio-examples";
import { StudioCalendar } from "./StudioCalendar";
import { StudioPostPreview } from "./StudioPostPreview";
import { StudioAssetPreview as AssetPreview, studioPublicUrl as publicUrl } from "./StudioMedia";
import "./data-pages.css";
import "./studio.css";
import "./studio-examples.css";
import "./studio-workspace.css";

export interface StudioPageProps {
  bridge?: ContentStudioBridge;
  accountKey: string;
  agents: readonly { id: string; name: string }[];
  sidebarContainer?: HTMLElement | null;
  onAutomate(project: StudioProject, prompt: string, schedule: string): Promise<void>;
  onOpenAgent(agentId: string, prompt: string): void;
  onOpenConnections(): void;
  onOpenExternal(url: string): Promise<void>;
}

type Tab = "explore" | "overview" | "create" | "library" | "calendar" | "posts" | "automate";
type ProjectForm = StudioActionArgs["saveProject"];
type Send = ContentStudioBridge["dispatch"];
const DRAFT_LABELS: Record<StudioDraft["status"], string> = { draft: "Draft", approved: "Approved", scheduled: "Scheduled", publishing: "Publishing", published: "Published", failed: "Failed", outcome_unknown: "Needs attention" };
const JOB_LABELS: Record<StudioJob["status"], string> = { submitting: "Submitting", queued: "Queued", processing: "Processing", completed: "Completed", failed: "Failed", outcome_unknown: "Outcome unknown" };
const freshProject = (): ProjectForm => ({ name: "", brandBrief: "", referenceAssetIds: [], agentId: null, automationEnabled: false, dailyGenerationLimit: 3, objective: "", status: "planning", startsAt: null, endsAt: null });
const dateLabel = (value: number) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function localDateTime(value: number): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
function messageFor(error: unknown): string { return error instanceof Error ? error.message : "The request could not be completed. Refresh the Studio to check its status."; }
function recipeFor(project: StudioProject): string {
  return `For Studio project "${project.name}" (project ID: ${project.id}), use the saved brand brief and references to create one original social image, then prepare one social post draft with a useful caption for an available connected account. Stay within the project's daily generation allowance. Leave new posts as drafts for my review. Publish only an exact saved revision I have approved, and never repeat a publication whose outcome is unknown.`;
}
function fileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result.slice(reader.result.indexOf(",") + 1)) : reject(new Error("Could not read the selected media."));
    reader.onerror = () => reject(new Error("Could not read the selected media."));
    reader.onabort = () => reject(new Error("Media upload was cancelled."));
    reader.readAsDataURL(file);
  });
}

function EmptyState({ icon, title, children, action }: { icon: CursorIconName; title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="cw-studio-empty"><CursorIcon name={icon} size={28} /><h2>{title}</h2><p>{children}</p>{action}</div>;
}

// Media panels keep stable event handlers while actions use the latest committed
// campaign and submission state. Never omit callbacks from a memo comparison.
function useCurrentAction<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  const current = useRef(action);
  useLayoutEffect(() => { current.current = action; });
  return useCallback((...args: Args) => current.current(...args), []);
}

function StudioDialog({ title, busy, children, className, onClose }: { title: string; busy: boolean; children: ReactNode; className?: string; onClose(): void }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Keep the form's autofocus; otherwise prefer its first editable field.
    if (!panel.current?.contains(document.activeElement)) (panel.current?.querySelector<HTMLElement>("input:not(:disabled), textarea:not(:disabled), select:not(:disabled)") ?? panel.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<div className="cw-studio-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className={`cw-studio-dialog${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel} onKeyDown={event => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); }
      if (event.key !== "Tab") return;
      const fields = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]")];
      const first = fields[0], last = fields.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
      <header><h2 id={titleId}>{title}</h2><button type="button" className="cw-data-icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><CursorIcon name="close" /></button></header>
      <SandFloatingPortalContext.Provider value={panel}>{children}</SandFloatingPortalContext.Provider>
    </div>
  </div>, document.querySelector(".cw-shell") ?? document.body);
}

/** Remount local drafts and password fields before rendering a different account. */
export function StudioPage(props: StudioPageProps) { return <StudioWorkspace key={props.accountKey} {...props} />; }

function StudioWorkspace({ bridge, accountKey, agents, sidebarContainer, onAutomate, onOpenAgent, onOpenConnections, onOpenExternal }: StudioPageProps) {
  const [loaded, setLoaded] = useState<{ bridge: ContentStudioBridge; value: StudioSnapshot } | null>(null);
  const [loading, setLoading] = useState(Boolean(bridge));
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("explore");
  const [newCampaignFamily, setNewCampaignFamily] = useState<StudioModel["family"] | null>(null);
  const unassignedCreation = useRef<StudioCreation | null>(null);
  const pendingProjectCreation = useRef<{ projectId: string; creation: StudioCreation } | null>(null);
  const [creativeStore, setCreativeStore] = useState(() => readCreativeDrafts(accountKey));
  const [creativeLoadFailed, setCreativeLoadFailed] = useState(Boolean(creativeStore.error));
  const [activeCreativeId, setActiveCreativeId] = useState<string | null>(null);
  const [creativeSaveForm, setCreativeSaveForm] = useState<{ draft: StudioCreativeDraft; name: string; activate: boolean } | null>(null);
  const [removedCreative, setRemovedCreative] = useState<StudioCreativeDraft | null>(null);
  const [creationOutput, setCreationOutput] = useState<"results" | "drafts">("results");
  const [projectForm, setProjectForm] = useState<ProjectForm | null>(null);
  const [providerDialog, setProviderDialog] = useState(false);
  const [keyEntered, setKeyEntered] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const [modelId, setModelId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("");
  const [duration, setDuration] = useState<number | null>(null);
  const [references, setReferences] = useState<string[]>([]);
  const [settings, setSettings] = useState<StudioGenerationSettings>({});
  const [presetMode, setPresetMode] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [selectedExample, setSelectedExample] = useState<StudioExample | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [draftAssetIds, setDraftAssetIds] = useState<string[]>([]);
  const [scheduledAt, setScheduledAt] = useState(() => localDateTime(Date.now() + 60 * 60_000));
  const [automationPrompt, setAutomationPrompt] = useState("");
  const [automationTime, setAutomationTime] = useState("09:00");
  const [uncertainRequest, setUncertainRequest] = useState(false);
  const pendingGeneration = useRef<{ fingerprint: string; requestKey: string } | null>(null);
  const busyRef = useRef(false);
  const pollRef = useRef(false);
  const active = useRef({ bridge, mounted: true, generation: 0 });
  active.current.bridge = bridge;
  const refreshSequence = useRef(0);
  const snapshot = loaded != null && loaded.bridge === bridge ? loaded.value : null;
  const project = snapshot?.projects.find(item => item.id === projectId) ?? snapshot?.projects[0] ?? null;
  const model = snapshot?.models.find(item => item.id === modelId) ?? snapshot?.models[0] ?? null;
  const assets = useMemo(() => snapshot?.assets.filter(item => item.projectId === project?.id) ?? [], [snapshot?.assets, project?.id]);
  const jobs = useMemo(() => snapshot?.jobs.filter(item => item.projectId === project?.id) ?? [], [snapshot?.jobs, project?.id]);
  const drafts = useMemo(() => snapshot?.drafts.filter(item => item.projectId === project?.id) ?? [], [snapshot?.drafts, project?.id]);
  const savedDraft = drafts.find(item => item.id === draftId) ?? null;
  const selectedConnection = snapshot?.connections.find(item => item.id === connectionId) ?? null;
  const providerReady = snapshot?.providers.some(item => item.id === model?.provider && item.configured) === true;
  const savedDraftDirty = savedDraft == null || savedDraft.caption !== caption.trim() || savedDraft.connectionId !== connectionId || JSON.stringify(savedDraft.assetIds) !== JSON.stringify(draftAssetIds);
  const draftLocked = savedDraft != null && ["approved", "scheduled", "publishing", "published", "outcome_unknown"].includes(savedDraft.status);
  const postAssets = useMemo(() => draftAssetIds.map(id => assets.find(asset => asset.id === id)).filter((asset): asset is StudioAsset => asset != null), [draftAssetIds, assets]);
  const instagram = selectedConnection?.platform === "instagram";
  const captionLimit = selectedConnection ? instagram ? 2200 : 280 : 4000;
  const captionLength = Array.from(caption).length;
  const mediaLimit = instagram ? 1 : 4;
  const invalidPostMedia = instagram ? postAssets.length !== 1 : postAssets.length > 4 || postAssets.some(asset => asset.kind === "video") && postAssets.length > 1;
  const unsupportedImages = postAssets.some(asset => asset.kind === "image") && selectedConnection?.supportsImages !== true;
  const unsupportedVideo = postAssets.some(asset => asset.kind === "video") && selectedConnection?.supportsVideo !== true;
  const blockedMedia = invalidPostMedia || unsupportedImages || unsupportedVideo || postAssets.some(asset => asset.kind === "audio") || postAssets.length !== draftAssetIds.length;
  const previewAsset = assets.find(item => item.id === previewId) ?? null;
  const readOnly = !bridge || !snapshot || busy != null;
  const creativeDrafts = useMemo(() => creativeStore.drafts.filter(draft => draft.projectId === project?.id), [creativeStore.drafts, project?.id]);
  const activeCreative = creativeDrafts.find(draft => draft.id === activeCreativeId) ?? null;
  const currentCreation = useMemo<StudioCreation>(() => ({ modelId: model?.id ?? "", prompt, aspectRatio, duration, references, settings, presetMode }), [model?.id, prompt, aspectRatio, duration, references, settings, presetMode]);
  const creativeDirty = useMemo(() => !activeCreative || creationFingerprint(activeCreative) !== creationFingerprint(currentCreation), [activeCreative, currentCreation]);

  const refreshSnapshot = useCallback(async () => {
    const target = active.current.bridge;
    if (!target || !active.current.mounted) return;
    const generation = active.current.generation, sequence = ++refreshSequence.current;
    const current = () => active.current.mounted && active.current.bridge === target && active.current.generation === generation && refreshSequence.current === sequence;
    setRefreshing(true);
    try {
      const value = await target.dispatch("snapshot", undefined);
      if (current()) { setLoaded({ bridge: target, value }); setLoading(false); }
    } catch (cause) {
      if (current()) { setError(messageFor(cause)); setLoading(false); }
    } finally { if (current()) setRefreshing(false); }
  }, []);

  useEffect(() => {
    active.current.mounted = true;
    active.current.generation++;
    setLoaded(null); setError(null); setNotice(null); setLoading(Boolean(bridge)); setRefreshing(false); setBusy(null); busyRef.current = false;
    setProviderDialog(false); setKeyEntered(false);
    void refreshSnapshot();
    return () => { active.current.mounted = false; active.current.generation++; refreshSequence.current++; };
  }, [bridge, refreshSnapshot]);

  const updateSnapshot = (update: (value: StudioSnapshot) => StudioSnapshot) => {
    setLoaded(previous => previous && previous.bridge === active.current.bridge ? { ...previous, value: update(previous.value) } : previous);
  };
  const mergeAsset = (asset: StudioAsset) => updateSnapshot(value => ({ ...value, assets: [asset, ...value.assets.filter(item => item.id !== asset.id)] }));
  const mergeJob = (job: StudioJob) => updateSnapshot(value => ({ ...value, jobs: [job, ...value.jobs.filter(item => item.id !== job.id)] }));
  const mergeDraft = (draft: StudioDraft) => updateSnapshot(value => ({ ...value, drafts: [draft, ...value.drafts.filter(item => item.id !== draft.id)] }));

  const perform = async (label: string, work: (send: Send) => Promise<void>) => {
    const target = active.current.bridge;
    if (!target || busyRef.current || !active.current.mounted) return;
    const generation = active.current.generation;
    const current = () => active.current.mounted && active.current.bridge === target && active.current.generation === generation;
    const send = async <Action extends StudioAction,>(action: Action, args: StudioActionArgs[Action]): Promise<StudioActionResults[Action]> => {
      if (!current()) throw new Error("The Studio connection changed.");
      const result = await target.dispatch(action, args);
      if (!current()) throw new Error("The Studio connection changed.");
      return result;
    };
    refreshSequence.current++;
    busyRef.current = true; setBusy(label); setRefreshing(false); setError(null); setNotice(null);
    try { await work(send); if (current()) await refreshSnapshot(); }
    catch (cause) { if (current()) setError(messageFor(cause)); }
    finally { if (current()) { busyRef.current = false; setBusy(null); } }
  };

  useEffect(() => {
    if (!project) return;
    if (!pendingProjectCreation.current) setSelectedExample(null);
    setActiveCreativeId(null); setCreationOutput("results"); setRemovedCreative(null);
    setReferences(model?.reference === "none" ? [] : project.referenceAssetIds.slice(0, model?.maxReferences ?? 1)); setPrompt(""); setPreviewId(null);
    setDraftId(null); setCaption(""); setDraftAssetIds([]); setAutomationPrompt(recipeFor(project));
    setSettings(previous => { const { productAssetId: _product, modelAssetId: _model, identityAssetId: _identity, sourceVideoAssetId: _source, presetId: _preset, ...rest } = previous; return rest; }); setPresetMode(false);
    pendingGeneration.current = null; setUncertainRequest(false);
  }, [project?.id]);

  const chooseModel = (next: StudioModel) => {
    if (uncertainRequest) { setError("Check the pending submission before changing this creation."); return; }
    setSelectedExample(null);
    setModelId(next.id); setAspectRatio(next.aspectRatios[0] ?? ""); setDuration(next.durations[0] ?? null);
    setSettings({ ...(next.resolutions.length ? { resolution: next.resolutions[0] } : {}), ...(next.supportsSound ? { sound: true } : {}), ...(next.family === "influencer" ? { influencer: { tier: "normal" } } : {}) });
    setPresetMode(false); setReferences(next.reference === "none" ? [] : (project?.referenceAssetIds ?? []).slice(0, next.maxReferences));
    pendingGeneration.current = null; setUncertainRequest(false);
  };
  useEffect(() => {
    if (!modelId && snapshot?.models.length) chooseModel(snapshot.models.find(item => item.family === "image") ?? snapshot.models[0]!);
  }, [modelId, snapshot?.models]);
  useEffect(() => {
    const pending = pendingProjectCreation.current;
    if (!pending || !project || pending.projectId !== project.id || !snapshot) return;
    pendingProjectCreation.current = null;
    const restored = restoreCreativeDraft({ ...pending.creation, id: "prepared-creation", projectId: pending.projectId, name: "Prepared creation", updatedAt: Date.now() }, pending.projectId, snapshot.models, snapshot.assets);
    if ("error" in restored) { setError(restored.error); return; }
    const value = restored.creation;
    setModelId(value.modelId); setPrompt(value.prompt); setAspectRatio(value.aspectRatio); setDuration(value.duration);
    setReferences(value.references); setSettings(value.settings); setPresetMode(value.presetMode);
    const draft: StudioCreativeDraft = { ...structuredClone(value), id: crypto.randomUUID(), projectId: pending.projectId, name: project.name, updatedAt: Date.now() };
    const saved = persistCreativeDrafts([draft, ...creativeStore.drafts]);
    setActiveCreativeId(saved ? draft.id : null); setCreationOutput("results"); setTab("create");
    if (restored.notices.length) setNotice(restored.notices.join(" "));
  }, [project?.id]);
  const workingCopy = useStudioWorkingCopy({
    accountKey, campaignId: project?.id ?? "unassigned", creation: currentCreation,
    models: snapshot?.models ?? [], assets: snapshot?.assets ?? [],
    ready: Boolean(snapshot && model && !pendingProjectCreation.current),
    onRestore: (value, notices) => {
      setModelId(value.modelId); setPrompt(value.prompt); setAspectRatio(value.aspectRatio); setDuration(value.duration);
      setReferences(value.references); setSettings(value.settings); setPresetMode(value.presetMode);
      setActiveCreativeId(creativeDrafts.find(draft => creationFingerprint(draft) === creationFingerprint(value))?.id ?? null);
      setSelectedExample(null);
      if (notices.length) setNotice(notices.join(" "));
    },
  });
  const openCreator = (family: StudioModel["family"]) => {
    if (uncertainRequest) { setError("Check the pending submission before opening another creation."); setTab("create"); return; }
    const target = snapshot?.models.find(item => item.family === family);
    if (target) chooseModel(target);
    setActiveCreativeId(null); setCreationOutput("results");
    setSelectedExample(null);
    setTab("create");
  };
  const reuseJob = useCurrentAction((job: StudioJob) => {
    if (uncertainRequest) { setError("Check the pending submission before reusing another creation."); return; }
    if (!project || !snapshot || job.projectId !== project.id || readOnly) return;
    const target = snapshot?.models.find(item => item.id === job.modelId);
    if (!target) { setError("This model is no longer available for new generations. Choose a current model in Create."); return; }
    const restored = restoreCreativeDraft({ id: job.id, projectId: job.projectId, name: "Recreated direction", updatedAt: Date.now(), modelId: job.modelId, prompt: job.prompt, references: job.referenceAssetIds, aspectRatio: job.aspectRatio, duration: job.duration, settings: job.settings ?? {}, presetMode: target.family === "image" && Boolean(job.settings?.presetId) }, project.id, snapshot.models, snapshot.assets);
    if ("error" in restored) { setError(restored.error); return; }
    const value = restored.creation;
    chooseModel(target); setPrompt(value.prompt); setReferences(value.references); setAspectRatio(value.aspectRatio); setDuration(value.duration); setSettings(value.settings); setPresetMode(value.presetMode);
    setActiveCreativeId(null); setPreviewId(null); setCreationOutput("results"); setTab("create");
    setNotice(restored.notices.length ? restored.notices.join(" ") : "Settings loaded. Review your direction before generating.");
  });
  const editAsset = useCurrentAction((asset: StudioAsset, family: "image" | "video" | "video-edit") => {
    if (uncertainRequest) { setError("Check the pending submission before editing another asset."); return; }
    const target = snapshot?.models.find(item => item.family === family && (family !== "video" || item.reference === "required"));
    if (!target) return;
    chooseModel(target); setPrompt("");
    if (family === "video-edit") setSettings(previous => ({ ...previous, sourceVideoAssetId: asset.id }));
    else setReferences([asset.id]);
    setPreviewId(null); setActiveCreativeId(null); setCreationOutput("results"); setTab("create");
  });
  const changePresetMode = (enabled: boolean) => {
    if (uncertainRequest) return;
    setPresetMode(enabled); setSettings(previous => { const { presetId: _preset, productAssetId: _product, modelAssetId: _model, ...rest } = previous; return rest; });
  };
  const useIdentity = (asset: StudioAsset) => {
    if (readOnly || uncertainRequest || !project || asset.projectId !== project.id || asset.kind !== "image") return;
    const target = snapshot?.models.find(item => item.family === "influencer");
    if (!target) return;
    chooseModel(target); setPrompt(""); setReferences([]);
    setSettings({ resolution: target.resolutions[0], identityAssetId: asset.id, influencer: { tier: "normal" } });
    setPreviewId(null); setActiveCreativeId(null); setCreationOutput("results"); setTab("create");
    setNotice("Identity reference added. Describe the character you want to create.");
  };

  const persistCreativeDrafts = (next: StudioCreativeDraft[]) => {
    if (creativeLoadFailed) { setCreativeStore(previous => ({ ...previous, error: "Reload your saved drafts before saving changes, so existing work is preserved." })); return false; }
    if (next.length > 100) { setCreativeStore(previous => ({ ...previous, error: "This device has 100 creative drafts. Remove a draft you no longer need before saving another." })); return false; }
    try {
      localStorage.setItem(creativeDraftStorageKey(accountKey), JSON.stringify({ version: 1, drafts: next }));
      setCreativeStore({ drafts: next, error: null }); return true;
    } catch { setCreativeStore(previous => ({ ...previous, error: "This device could not save the draft changes. Your current work is still in the creator; try saving again." })); return false; }
  };
  const saveCurrentCreation = () => {
    if (!project || !model || readOnly) return;
    const name = activeCreative?.name ?? prompt.trim().split(/[.!?\n]/)[0]?.slice(0, 70) ?? "";
    setCreativeSaveForm({ draft: { ...structuredClone(currentCreation), id: activeCreative?.id ?? crypto.randomUUID(), projectId: project.id, name: name || "Untitled direction", updatedAt: Date.now() }, name: name || "Untitled direction", activate: true });
  };
  const saveCreativeForm = () => {
    if (!creativeSaveForm || !creativeSaveForm.name.trim() || creativeSaveForm.draft.projectId !== project?.id) return;
    const draft = { ...creativeSaveForm.draft, name: creativeSaveForm.name.trim().slice(0, 100), updatedAt: Date.now() };
    if (!persistCreativeDrafts([draft, ...creativeStore.drafts.filter(item => item.id !== draft.id)])) return;
    if (creativeSaveForm.activate) setActiveCreativeId(draft.id);
    setCreativeSaveForm(null); setCreationOutput("drafts");
  };
  const openCreativeDraft = (draft: StudioCreativeDraft) => {
    if (!project || !snapshot || readOnly) return;
    if (uncertainRequest) { setError("Check the pending submission before replacing this creation."); return; }
    const restored = restoreCreativeDraft(draft, project.id, snapshot.models, snapshot.assets);
    if ("error" in restored) { setError(restored.error); return; }
    const value = restored.creation;
    setModelId(value.modelId); setPrompt(value.prompt); setAspectRatio(value.aspectRatio); setDuration(value.duration); setReferences(value.references); setSettings(value.settings); setPresetMode(value.presetMode);
    setSelectedExample(null);
    pendingGeneration.current = null; setUncertainRequest(false); setActiveCreativeId(draft.id); setError(null);
    setNotice(restored.notices.length ? restored.notices.join(" ") : `“${draft.name}” is open in the creator. Review it before generating.`);
  };
  const removeCreativeDraft = (draft: StudioCreativeDraft) => {
    if (!persistCreativeDrafts(creativeStore.drafts.filter(item => item.id !== draft.id))) return;
    setRemovedCreative(draft);
    if (activeCreativeId === draft.id) setActiveCreativeId(null);
  };
  const planCreativeDraft = (draft: StudioCreativeDraft) => {
    if (!project?.agentId || draft.projectId !== project.id) return;
    onOpenAgent(project.agentId, `Help me develop the creative draft "${draft.name}" for Studio campaign "${project.name}" (project ID: ${project.id}). Read its saved brief and reference assets.\n\nCreative direction:\n${draft.prompt || "Use the saved character or visual style settings."}\n\nCreation settings:\n${JSON.stringify({ modelId: draft.modelId, aspectRatio: draft.aspectRatio, duration: draft.duration, referenceAssetIds: draft.references, settings: draft.settings }, null, 2)}\n\nPropose a focused creative plan with variations or shots, plus supporting social captions. These settings are draft inputs, not generated results. Do not generate paid media, schedule or publish posts until I ask.`);
  };

  const hasPending = snapshot?.jobs.some(item => ["submitting", "queued", "processing"].includes(item.status)) || snapshot?.drafts.some(item => ["scheduled", "publishing"].includes(item.status));
  useEffect(() => {
    if (!bridge || !hasPending) return;
    let disposed = false;
    const timer = window.setInterval(() => {
      if (disposed || pollRef.current || busyRef.current || document.visibilityState === "hidden") return;
      pollRef.current = true;
      // The native service owns the queue. Polling only projects its durable state.
      void refreshSnapshot().finally(() => { pollRef.current = false; });
    }, 5_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [bridge, hasPending, refreshSnapshot]);

  const editProject = () => {
    if (!project) return;
    unassignedCreation.current = null;
    setProjectForm({ id: project.id, name: project.name, brandBrief: project.brandBrief, referenceAssetIds: project.referenceAssetIds, agentId: project.agentId, automationEnabled: project.automationEnabled, dailyGenerationLimit: project.dailyGenerationLimit, objective: project.objective ?? "", status: project.status ?? "planning", startsAt: project.startsAt ?? null, endsAt: project.endsAt ?? null });
    setError(null);
  };
  const newProject = (family: StudioModel["family"] | null = null) => {
    if (uncertainRequest) { setError("Check the pending submission before switching campaigns."); return; }
    unassignedCreation.current = null; setNewCampaignFamily(family); setProjectForm(freshProject()); setError(null);
  };
  const attachCreationToCampaign = () => {
    if (readOnly || !model || uncertainRequest) return;
    unassignedCreation.current = structuredClone(currentCreation);
    setNewCampaignFamily(model.family);
    setProjectForm({ ...freshProject(), name: selectedExample?.title ?? "", brandBrief: "" }); setError(null);
  };
  const openExample = useCurrentAction((example: StudioExample) => {
    const target = snapshot?.models.find(item => item.id === example.modelId);
    if (!target || readOnly) return;
    if (uncertainRequest) { setError("Check the pending submission before preparing another direction."); setTab("create"); return; }
    chooseModel(target);
    setPrompt(example.prompt ?? ""); setSelectedExample(example);
    setActiveCreativeId(null); setCreationOutput("results"); setTab("create");
    setError(null); setNotice(null);
  });
  const openExampleSource = useCurrentAction(async (example: StudioExample) => {
    const url = publicUrl(example.sourceUrl);
    if (!url) { setError("The original example link is unavailable."); return; }
    try { await onOpenExternal(url); }
    catch { setError("Could not open Higgsfield in your browser. Try again."); }
  });
  const saveProject = () => {
    if (!projectForm || !projectForm.name.trim()) return;
    if (projectForm.startsAt && projectForm.endsAt && projectForm.endsAt < projectForm.startsAt) { setError("Choose an end date on or after the start date."); return; }
    const form = { ...projectForm, name: projectForm.name.trim(), brandBrief: projectForm.brandBrief.trim(), automationEnabled: projectForm.agentId != null && projectForm.automationEnabled };
    void perform("Saving campaign", async send => {
      const result = await send("saveProject", form);
      const preserved = !form.id ? unassignedCreation.current : null;
      if (preserved) pendingProjectCreation.current = { projectId: result.id, creation: preserved };
      unassignedCreation.current = null;
      updateSnapshot(value => ({ ...value, projects: [result, ...value.projects.filter(item => item.id !== result.id)] }));
      setReferences(model?.reference === "none" ? [] : result.referenceAssetIds.slice(0, model?.maxReferences ?? 1));
      setProjectId(result.id); setProjectForm(null); setNotice("Campaign saved.");
      if (!form.id) { if (preserved) setTab("create"); else if (newCampaignFamily) openCreator(newCampaignFamily); else setTab("overview"); }
      setNewCampaignFamily(null);
    });
  };
  const openProvider = () => { setKeyEntered(false); setProviderDialog(true); setError(null); };
  const connectInstagram = () => {
    if (!snapshot?.providers.some(provider => provider.id === "muapi" && provider.configured)) {
      setProviderDialog(true); setError(null); return;
    }
    const scope = active.current.generation;
    void perform("Connecting Instagram", async send => {
      const response = await send("connectSocial", { platform: "instagram" });
      const url = publicUrl(response.url);
      if (!url) throw new Error("Instagram did not return a secure connection link.");
      await onOpenExternal(url);
      if (active.current.mounted && active.current.generation === scope) setNotice("Finish connecting Instagram in your browser, then refresh the Studio to load the account.");
    });
  };
  const saveProviderKey = () => {
    const key = keyInput.current?.value.trim() ?? "";
    if (keyInput.current) keyInput.current.value = "";
    setKeyEntered(false);
    if (!key || busyRef.current) return;
    void perform("Saving provider", async send => {
      const result = await send("setProviderKey", { provider: "muapi", key });
      if (!result.configured) throw new Error("The provider key was not saved. Try again.");
      setProviderDialog(false); setNotice("MuAPI publishing key saved. Connect Instagram to choose your account.");
    });
  };
  const addReference = (file: File | undefined, url: string, role: StudioReferenceRole) => {
    if (!project || !model || uncertainRequest) return;
    const targetProject = project.id, targetModel = model;
    const isVideo = role === "sourceVideo";
    if (!file && !publicUrl(url.trim())) { setError("Enter a public HTTPS media URL without embedded credentials."); return; }
    if (file && (isVideo ? file.type !== "video/mp4" || file.size > 200 * 1024 * 1024 : !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024)) { setError(isVideo ? "Choose an MP4 video up to 200 MB." : "Choose a PNG, JPEG or WebP image up to 10 MB."); return; }
    void perform(file ? "Uploading reference" : "Adding reference", async send => {
      const asset = file
        ? await send("uploadReference", { projectId: targetProject, name: file.name, mimeType: file.type, base64: await fileBase64(file), provider: targetModel.provider })
        : await send("addReference", { projectId: targetProject, name: isVideo ? "Source video" : "Reference image", url: url.trim(), kind: isVideo ? "video" : "image" });
      mergeAsset(asset);
      if (role === "startFrame") setReferences(previous => [asset.id, ...previous.slice(1, targetModel.maxReferences)]);
      else if (role === "endFrame") setReferences(previous => previous[0] ? [previous[0], asset.id] : [asset.id]);
      else if (role === "reference") setReferences(previous => previous.length < targetModel.maxReferences ? [...previous, asset.id] : previous);
      else {
        const key = { product: "productAssetId", model: "modelAssetId", identity: "identityAssetId", sourceVideo: "sourceVideoAssetId" }[role];
        setSettings(previous => ({ ...previous, [key]: asset.id }));
      }
      setNotice("Reference added to this campaign’s library.");
    });
  };
  const generate = () => {
    if (!project || !model || !model.promptOptional && !prompt.trim()) return;
    const refs = model.reference === "none" || model.family === "image" && presetMode ? [] : references.slice(0, model.maxReferences);
    if (model.reference === "required" && !refs.length) { setError("Choose a reference image for this model."); return; }
    const input = { projectId: project.id, modelId: model.id, prompt: prompt.trim(), referenceAssetIds: refs, ...(aspectRatio ? { aspectRatio } : {}), ...(duration == null ? {} : { duration }), settings };
    const fingerprint = JSON.stringify(input);
    if (pendingGeneration.current?.fingerprint !== fingerprint) pendingGeneration.current = { fingerprint, requestKey: crypto.randomUUID() };
    const requestKey = pendingGeneration.current.requestKey;
    const scope = active.current.generation;
    void perform("Submitting generation", async send => {
      try {
        const job = await send("generate", { ...input, requestKey });
        mergeJob(job); pendingGeneration.current = null; setUncertainRequest(false);
        setNotice(job.status === "outcome_unknown" ? "This generation needs attention. Check its status before starting it again." : job.status === "failed" ? "Generation failed. Review its details in Generations." : job.status === "completed" ? "Your media is ready in the library." : "Generation saved. You can keep working while your media is created.");
      } catch (cause) { if (active.current.mounted && active.current.generation === scope) setUncertainRequest(true); throw cause; }
    });
  };
  const loadDraft = (draft: StudioDraft, preserveSchedule = false) => {
    setTab("posts"); setDraftId(draft.id); setCaption(draft.caption); setConnectionId(draft.connectionId); setDraftAssetIds(draft.assetIds);
    if (!preserveSchedule || draft.scheduledAt != null) setScheduledAt(localDateTime(draft.scheduledAt ?? Date.now() + 60 * 60_000));
    setError(null); setNotice(null);
  };
  const newDraft = useCurrentAction((asset?: StudioAsset, date?: Date) => { setScheduledAt(localDateTime(date?.getTime() ?? Date.now() + 60 * 60_000)); setDraftId(null); setCaption(""); setDraftAssetIds(asset && asset.kind !== "audio" ? [asset.id] : []); setTab("posts"); setPreviewId(null); setError(null); setNotice(null); });
  const showCanvasDrafts = useCallback((open: boolean) => setCreationOutput(open ? "drafts" : "results"), []);
  const previewCanvasAsset = useCallback((asset: StudioAsset) => setPreviewId(asset.id), []);
  const exploreCanvas = useCallback(() => setTab("explore"), []);
  const checkCanvasJob = useCurrentAction((job: StudioJob) => { void perform("Checking generation", async send => { mergeJob(await send("refreshJob", { jobId: job.id })); }); });
  const saveDraft = () => {
    if (!project || (!caption.trim() && !draftAssetIds.length) || draftLocked || caption.length > 4000) return;
    void perform("Saving draft", async send => {
      const draft = await send("saveDraft", { ...(draftId ? { id: draftId } : {}), projectId: project.id, caption: caption.trim(), assetIds: draftAssetIds, connectionId });
      mergeDraft(draft); loadDraft(draft, true); setNotice("Draft saved. Review the caption, media and connected account before approving.");
    });
  };
  const approveDraft = (schedule: boolean) => {
    if (!savedDraft || savedDraft.status === "failed" || savedDraftDirty || blockedMedia || !selectedConnection || captionLength > captionLimit) return;
    const timestamp = new Date(scheduledAt).getTime();
    if (schedule && (!Number.isFinite(timestamp) || timestamp <= Date.now())) { setError("Choose a future date and time for this post."); return; }
    const draft = savedDraft;
    void perform(schedule ? "Scheduling post" : "Publishing post", async send => {
      const approved = await send("approveDraft", { draftId: draft.id, revision: draft.revision, ...(schedule ? { scheduledAt: timestamp } : {}) });
      mergeDraft(approved);
      if (schedule) { setNotice(`This exact draft is approved for ${dateLabel(timestamp)}.`); return; }
      const published = await send("publishDraft", { draftId: approved.id, revision: approved.revision });
      mergeDraft(published);
      setNotice(published.status === "published" ? "Your post was published." : "Publication status updated. Check the saved post below for its outcome.");
    });
  };
  const captionHelp = () => {
    if (!project?.agentId) { editProject(); return; }
    onOpenAgent(project.agentId, `Help me write a ${instagram ? "Instagram" : selectedConnection ? "X" : "social"} caption for Studio project "${project.name}" (project ID: ${project.id}), within ${captionLimit} characters. Read its saved brand brief and assets. Brand brief: ${project.brandBrief || "Not set yet."}\nSelected asset IDs: ${draftAssetIds.join(", ") || "None; text-only post."}\nCurrent draft: ${caption || "No caption yet."}\nSuggest a polished caption and save a draft if requested. Do not publish or schedule it without my approval.`);
  };
  const automate = () => {
    if (!project?.agentId || !project.automationEnabled || !automationPrompt.trim()) return;
    const match = /^(\d{2}):(\d{2})$/.exec(automationTime);
    if (!match) { setError("Choose a daily time for this routine."); return; }
    const scope = active.current.generation;
    void perform("Creating routine", async () => {
      await onAutomate(project, automationPrompt.trim(), `${Number(match[2])} ${Number(match[1])} * * *`);
      if (active.current.mounted && active.current.generation === scope) setNotice("Routine saved. Manage its schedule and run history in Scheduled.");
    });
  };

  const assignedAgent = agents.find(agent => agent.id === project?.agentId) ?? null;
  const insightDraft = tab === "posts" ? savedDraft : null;
  const insightAssetJob = previewAsset ? jobs.find(job => job.id === previewAsset.jobId) ?? null : null;
  const insightDraftConnection = snapshot?.connections.find(connection => connection.id === insightDraft?.connectionId) ?? null;
  const pendingJobs = useMemo(() => jobs.filter(job => job.status === "submitting" || job.status === "queued" || job.status === "processing"), [jobs]);
  const insightJobs = useMemo(() => jobs.filter(job => job.status !== "completed").sort((a, b) => Number(b.status === "outcome_unknown") - Number(a.status === "outcome_unknown") || b.updatedAt - a.updatedAt), [jobs]);
  const reviewDrafts = useMemo(() => drafts.filter(draft => draft.status === "draft" || draft.status === "failed"), [drafts]);
  const insightPosts = useMemo(() => drafts.filter(draft => draft.status === "draft" || draft.status === "failed" || draft.status === "outcome_unknown").sort((a, b) => Number(b.status === "outcome_unknown") - Number(a.status === "outcome_unknown") || b.updatedAt - a.updatedAt), [drafts]);
  const higgsfield = snapshot?.providers.find(provider => provider.id === "higgsfield");
  const insightsError = !bridge ? "Connect to the desktop to load your Studio campaigns, media and posts." : error ?? (!loading && !snapshot ? "Studio data is unavailable. Refresh to try again." : undefined);
  const insightsStatus = insightsError ? "error" : loading || refreshing ? "loading" : "ready";
  const openCampaignPlan = () => {
    if (readOnly || uncertainRequest || !project?.agentId || !assignedAgent) return;
    onOpenAgent(project.agentId, `Help me plan the next steps for saved Studio campaign "${project.name}" (project ID: ${project.id}).\n\nSaved objective: ${project.objective?.trim() || "Not set."}\nSaved brand brief: ${project.brandBrief.trim() || "Not set."}\nSaved reference asset IDs: ${project.referenceAssetIds.join(", ") || "None."}\nBot generation permission: ${project.automationEnabled ? `Allowed, with a saved maximum of ${project.dailyGenerationLimit} generations per day.` : "Not enabled."}\n\nReview the saved campaign context and propose a focused creative direction and posts for my review. Ask about missing context. Only prepare a plan; do not generate paid media, change the campaign, save or approve posts, schedule or publish anything.`);
  };

  const creationControls = bridge && snapshot ? <StudioCreator workspaceKey={JSON.stringify([accountKey, project?.id ?? "unassigned"])} campaignBrief={project?.brandBrief} bridge={bridge} model={model} models={snapshot.models} assets={assets} prompt={prompt} aspectRatio={aspectRatio} duration={duration} references={references} settings={settings} presetMode={presetMode} disabled={readOnly} providerReady={providerReady} campaignReady={Boolean(project)} onCampaign={attachCreationToCampaign} submitting={busy === "Submitting generation"} uncertain={uncertainRequest} onModel={chooseModel} onPrompt={setPrompt} onAspectRatio={setAspectRatio} onDuration={setDuration} onReferences={setReferences} onSettings={setSettings} onPresetMode={changePresetMode} onUpload={(file, role) => addReference(file, "", role)} onAddUrl={(url, role) => addReference(undefined, url, role)} onProvider={openProvider} onGenerate={generate} /> : null;

  const creationWorkspace = bridge && snapshot ? <div className="cw-studio-workbench">
    <div className="cw-studio-creation-bar">
      <div className="cw-studio-direction-title"><CursorIcon name={model?.family === "video" ? "play" : model?.family === "influencer" ? "agent" : model?.family === "video-edit" ? "edit" : "image"} size={15} /><strong>{activeCreative?.name ?? selectedExample?.title ?? "Untitled creation"}</strong>{activeCreative && <span className="cw-studio-draft-indicator" title={creativeDirty ? "Unsaved changes" : "Saved on this device"}>{creativeDirty ? "Edited" : "Saved"}</span>}</div>
      <div className="cw-studio-inline-actions"><span className="cw-studio-autosave" role="status" title={workingCopy.savedAt ? `Working copy saved on this device at ${new Date(workingCopy.savedAt).toLocaleTimeString()}` : "Your working copy is saved separately from named drafts"}><CursorIcon name={workingCopy.status === "saved" ? "check" : workingCopy.status === "blocked" || workingCopy.status === "error" ? "info" : "clock"} size={12} />{workingCopy.status === "saved" ? "Saved on this device" : workingCopy.status === "saving" ? "Saving…" : workingCopy.status === "loading" ? "Restoring…" : workingCopy.status === "empty" ? "Working copy" : "Save needs attention"}</span><button type="button" className="cw-studio-text-button" disabled={readOnly || uncertainRequest || !model} onClick={() => { if (model) chooseModel(model); setPrompt(""); setActiveCreativeId(null); setSelectedExample(null); setNotice(null); }}>New</button><button type="button" className="cw-data-button" disabled={readOnly || !model || creativeLoadFailed} onClick={project ? saveCurrentCreation : attachCreationToCampaign}><CursorIcon name="folder" size={13} />{project ? "Save" : "Save"}</button></div>
    </div>
    <div className="cw-studio-create-layout">
      <div className="cw-studio-create-output">
        {workingCopy.message && <div className="cw-studio-working-recovery" role="alert"><div><CursorIcon name="info" size={14} /><span>{workingCopy.message}</span></div><div className="cw-studio-inline-actions"><button type="button" className="cw-studio-text-button" onClick={workingCopy.retry}>Retry</button><button type="button" className="cw-studio-text-button" onClick={workingCopy.discard}>Keep</button></div>{workingCopy.recoverablePrompt && <details><summary>View saved prompt</summary><textarea readOnly aria-label="Recoverable saved prompt" value={workingCopy.recoverablePrompt} /></details>}</div>}
        {creativeStore.error && <div className="cw-studio-creative-notice" role="alert"><span>{creativeStore.error}</span>{creativeLoadFailed && <button type="button" className="cw-studio-text-button" onClick={() => { const value = readCreativeDrafts(accountKey); setCreativeStore(value); setCreativeLoadFailed(Boolean(value.error)); }}>Reload</button>}</div>}
        {removedCreative && <div className="cw-studio-creative-notice" role="status"><span>“{removedCreative.name}” removed.</span><button type="button" className="cw-studio-text-button" onClick={() => { if (persistCreativeDrafts([removedCreative, ...creativeStore.drafts.filter(item => item.id !== removedCreative.id)])) setRemovedCreative(null); }}>Undo</button><button type="button" className="cw-data-icon-button" aria-label="Dismiss removed creative draft" onClick={() => setRemovedCreative(null)}><CursorIcon name="close" size={12} /></button></div>}
        <StudioCreationCanvas key={project?.id ?? "unassigned"} model={model} models={snapshot.models} assets={assets} jobs={jobs} disabled={readOnly} mutationsLocked={uncertainRequest} example={selectedExample} draftsOpen={creationOutput === "drafts"} draftsCount={creativeDrafts.length} onDraftsOpen={showCanvasDrafts} onPreview={previewCanvasAsset} onEdit={editAsset} onPost={newDraft} onCheckJob={checkCanvasJob} onReuseJob={reuseJob} onExample={openExample} onExplore={exploreCanvas} onExampleSource={openExampleSource}>
          {creationOutput !== "drafts" ? null : project ? <StudioCreativeDrafts drafts={creativeDrafts} models={snapshot.models} assets={assets} activeId={activeCreativeId} disabled={readOnly || creativeLoadFailed} canPlan={Boolean(project.agentId && agents.some(agent => agent.id === project.agentId))} onSave={saveCurrentCreation} onOpen={openCreativeDraft} onCopy={draft => setCreativeSaveForm({ draft: { ...draft, id: crypto.randomUUID() }, name: `${draft.name} copy`.slice(0, 100), activate: false })} onRename={draft => setCreativeSaveForm({ draft, name: draft.name, activate: false })} onRemove={removeCreativeDraft} onPlan={planCreativeDraft} /> : <EmptyState icon="folder" title="A home for your creative work" action={<button type="button" className="cw-data-button" disabled={readOnly} onClick={attachCreationToCampaign}>Save</button>}>Save this direction to a campaign to keep its drafts, references and finished media together.</EmptyState>}
        </StudioCreationCanvas>
      </div>
    </div>
  </div> : null;

  const sidebar = tab === "create" && creationControls
    ? <div className="cw-studio-sidebar cw-studio-sidebar--creator">{creationControls}</div>
    : <div className="cw-studio-sidebar">
    <button type="button" className="cw-studio-project cw-studio-explore-nav" aria-current={tab === "explore" ? "page" : undefined} onClick={() => setTab("explore")}><CursorIcon name="grid" size={15} /><span>Explore</span></button>
    <button type="button" className="cw-studio-project cw-studio-explore-nav" aria-current={tab === "create" ? "page" : undefined} onClick={() => setTab("create")}><CursorIcon name="skills" size={15} /><span>Create</span></button>
    <div className="cw-studio-sidebar-heading"><span>Campaigns</span><button type="button" className="cw-data-icon-button" aria-label="New campaign" disabled={readOnly} onClick={() => newProject()}><CursorIcon name="plus" size={14} /></button></div>
    <div className="cw-studio-project-list">{snapshot?.projects.map(item => <button type="button" key={item.id} className="cw-studio-project" aria-current={tab !== "explore" && project?.id === item.id ? "true" : undefined} disabled={busy != null || uncertainRequest} onClick={() => { setProjectId(item.id); setTab("overview"); setError(null); setNotice(null); }}>
      <CursorIcon name="folder" size={15} /><span><strong>{item.name}</strong><small>{item.agentId ? agents.find(agent => agent.id === item.agentId)?.name ?? "Assigned bot unavailable" : "Manual creation"}</small></span>
    </button>)}</div>
    {!snapshot?.projects.length && <p className="cw-studio-sidebar-empty">Keep every campaign’s brief, media and posts together.</p>}
    <div className="cw-studio-sidebar-footer"><button type="button" disabled={readOnly} onClick={openProvider}><CodexIcon name="settings" size={14} /><span>Connections</span></button><button type="button" onClick={onOpenConnections}><CodexIcon name="plugins" size={14} /><span>X</span></button></div>
  </div>;

  return <>
    <PageInsights pageId="studio" title="Studio" subtitle={project?.name ?? "Campaigns, media and posts"} status={insightsStatus} error={insightsError} actions={<>
      <button type="button" disabled={!bridge || refreshing || busy != null} onClick={() => { setError(null); void refreshSnapshot(); }}><CursorIcon name="refresh" size={13} />{refreshing ? "Refreshing…" : "Refresh"}</button>
      {project && <button type="button" disabled={readOnly || uncertainRequest} onClick={editProject}>Campaign settings</button>}
    </>}>
      {snapshot ? <>
        {(refreshing || error) && <p className="cw-page-insights__caption">{refreshing ? "Showing the last available Studio data while refreshing." : "Showing retained Studio data. Refresh to check its current state."}</p>}
        {busy && <p className="cw-page-insights__caption" role="status">{busy}…</p>}

        {previewAsset ? <section className="cw-page-insights__section" aria-label="Selected media details">
          <h3 className="cw-page-insights__heading">Selected media</h3>
          <div className="cw-page-insights__row"><strong className="cw-page-insights__row-title">{previewAsset.name}</strong><span className="cw-page-insights__row-detail">{previewAsset.kind} · {previewAsset.jobId ? "Generated media" : "Campaign reference"} · {dateLabel(previewAsset.createdAt)}</span></div>
          {insightAssetJob ? <>
            <div className="cw-page-insights__row"><span className="cw-page-insights__row-title">Creation</span><span className="cw-page-insights__row-detail">{snapshot.models.find(item => item.id === insightAssetJob.modelId)?.label ?? insightAssetJob.modelId} · {JOB_LABELS[insightAssetJob.status]}{insightAssetJob.aspectRatio ? ` · ${insightAssetJob.aspectRatio}` : ""}{insightAssetJob.duration != null ? ` · ${insightAssetJob.duration} seconds` : ""}</span></div>
            {insightAssetJob.prompt && <p className="cw-page-insights__notes">{insightAssetJob.prompt}</p>}
          </> : previewAsset.jobId ? <p className="cw-page-insights__caption">The original generation details are unavailable.</p> : null}
          <div className="cw-page-insights__actions"><button type="button" onClick={() => { setPreviewId(null); setTab("library"); }}>View library</button></div>
        </section> : insightDraft ? <section className="cw-page-insights__section" aria-label="Selected saved post details">
          <h3 className="cw-page-insights__heading">Saved post</h3>
          <div className="cw-page-insights__row"><strong className="cw-page-insights__row-title">{DRAFT_LABELS[insightDraft.status]} · Revision {insightDraft.revision}</strong><span className="cw-page-insights__row-detail">{insightDraftConnection?.label ?? (insightDraft.connectionId ? "Connection unavailable" : "Account not selected")} · Updated {dateLabel(insightDraft.updatedAt)}</span></div>
          <p className="cw-page-insights__notes">{insightDraft.caption || "Media post without a caption."}</p>
          {insightDraft.assetIds.length > 0 && <p className="cw-page-insights__caption">{insightDraft.assetIds.length} saved attachment{insightDraft.assetIds.length === 1 ? "" : "s"}</p>}
          {insightDraft.assetIds.length > 0 && <div className="cw-page-insights__list">{insightDraft.assetIds.slice(0, 4).map(id => {
            const asset = assets.find(item => item.id === id);
            return <button type="button" className="cw-page-insights__row" key={id} disabled={!asset} onClick={() => asset && previewCanvasAsset(asset)}><span className="cw-page-insights__row-title">{asset?.name ?? "Attachment unavailable"}</span><span className="cw-page-insights__row-detail">{asset?.kind ?? id}</span></button>;
          })}</div>}
          {insightDraft.assetIds.length > 4 && <p className="cw-page-insights__caption">Showing 4 of {insightDraft.assetIds.length} saved attachments. All attachments are available in the post editor.</p>}
          {insightDraft.approvedRevision != null && <p className="cw-page-insights__caption">Approved revision: {insightDraft.approvedRevision}</p>}
          {insightDraft.scheduledAt != null && <p className="cw-page-insights__caption">Scheduled for {dateLabel(insightDraft.scheduledAt)}.</p>}
          {insightDraft.publication && <p className="cw-page-insights__caption">Published {dateLabel(insightDraft.publication.publishedAt)}.</p>}
          {savedDraftDirty && <p className="cw-page-insights__caption">The post editor has unsaved changes. These details describe the saved revision.</p>}
          {insightDraft.error && <p className="cw-page-insights__error">{insightDraft.error}</p>}
          {insightDraft.status === "outcome_unknown" && <p className="cw-page-insights__notes">Check the connected social account before taking another action. The publication outcome has not been confirmed.</p>}
          <div className="cw-page-insights__actions"><button type="button" onClick={() => setTab("posts")}>Review in editor</button><button type="button" onClick={() => setTab("calendar")}>Calendar</button></div>
        </section> : tab === "create" && activeCreative ? <section className="cw-page-insights__section" aria-label="Selected creative draft details">
          <h3 className="cw-page-insights__heading">Creative draft</h3>
          <div className="cw-page-insights__row"><strong className="cw-page-insights__row-title">{activeCreative.name}</strong><span className="cw-page-insights__row-detail">Saved on this device · {snapshot.models.find(item => item.id === activeCreative.modelId)?.label ?? activeCreative.modelId}</span></div>
          <p className="cw-page-insights__notes">{activeCreative.prompt || "Saved reference and character settings without a written direction."}</p>
          {creativeDirty && <p className="cw-page-insights__caption">The creation editor has unsaved changes.</p>}
          <div className="cw-page-insights__actions"><button type="button" disabled={readOnly || uncertainRequest || !assignedAgent} onClick={() => planCreativeDraft(activeCreative)}>Plan with bot</button></div>
        </section> : null}

        {project ? <section className="cw-page-insights__section" aria-label="Saved campaign details">
          <h3 className="cw-page-insights__heading">Campaign</h3>
          <div className="cw-page-insights__row"><strong className="cw-page-insights__row-title">{project.name}</strong><span className="cw-page-insights__row-detail">{project.status === "active" ? "Active" : project.status === "completed" ? "Completed" : "Planning"}{project.startsAt != null ? ` · Starts ${dateLabel(project.startsAt)}` : ""}{project.endsAt != null ? ` · Ends ${dateLabel(project.endsAt)}` : ""}</span></div>
          <div className="cw-page-insights__row"><span className="cw-page-insights__row-title">Objective</span><span className="cw-page-insights__row-detail">{project.objective?.trim() || "No objective saved."}</span></div>
          <div className="cw-page-insights__row"><span className="cw-page-insights__row-title">Brief</span><p className="cw-page-insights__notes">{project.brandBrief.trim() || "No campaign brief saved."}</p></div>
          <div className="cw-page-insights__row"><span className="cw-page-insights__row-title">Content bot</span><span className="cw-page-insights__row-detail">{assignedAgent?.name ?? (project.agentId ? "Assigned bot unavailable" : "No bot assigned")}</span></div>
          <div className="cw-page-insights__row"><span className="cw-page-insights__row-title">Bot generation allowance</span><span className="cw-page-insights__row-detail">{project.automationEnabled ? `Up to ${project.dailyGenerationLimit} generations per day` : "Bot generation is not enabled."}</span></div>
          {project.automationEnabled && <p className="cw-page-insights__caption">This is the saved daily limit. Remaining usage is unavailable.</p>}
          <div className="cw-page-insights__stats"><div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{assets.length}</strong><span className="cw-page-insights__stat-label">Media</span></div><div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{pendingJobs.length}</strong><span className="cw-page-insights__stat-label">In progress</span></div><div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{reviewDrafts.length}</strong><span className="cw-page-insights__stat-label">Drafts to review</span></div></div>
          <div className="cw-page-insights__actions"><button type="button" onClick={() => setTab("overview")}>View campaign</button>{(!project.brandBrief.trim() || !project.objective?.trim() || !assignedAgent) && <button type="button" disabled={readOnly || uncertainRequest} onClick={editProject}>{!assignedAgent ? "Choose a bot" : "Complete campaign brief"}</button>}{assignedAgent && <button type="button" disabled={readOnly || uncertainRequest} onClick={openCampaignPlan}>Plan with {assignedAgent.name}</button>}</div>
        </section> : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Start a campaign</h3><p className="cw-page-insights__empty">Save a campaign to keep its brief, reference media, bot and posts together.</p><div className="cw-page-insights__actions"><button type="button" disabled={readOnly || uncertainRequest} onClick={() => tab === "create" ? attachCreationToCampaign() : newProject()}>{tab === "create" ? "Save to campaign" : "New campaign"}</button></div></section>}

        {uncertainRequest && <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Submission needs attention</h3><p className="cw-page-insights__notes">The last generation submission has an unknown outcome. Return to its creation to check that submission before starting another.</p><div className="cw-page-insights__actions"><button type="button" onClick={() => setTab("create")}>Review submission</button></div></section>}
        {project && <section className="cw-page-insights__section" aria-label="Campaign generations">
          <h3 className="cw-page-insights__heading">Generations {insightJobs.length > 0 && <span>({insightJobs.length})</span>}</h3>
          {insightJobs.length ? <div className="cw-page-insights__list">{insightJobs.slice(0, 5).map(job => <div className="cw-page-insights__row" key={job.id}>
            <strong className="cw-page-insights__row-title">{snapshot.models.find(item => item.id === job.modelId)?.label ?? job.modelId}</strong><span className="cw-page-insights__row-detail">{JOB_LABELS[job.status]} · {dateLabel(job.updatedAt)}</span>
            {job.prompt && <span className="cw-page-insights__row-detail">{job.prompt}</span>}
            {job.error && <p className="cw-page-insights__error">{job.error}</p>}
            {job.status === "outcome_unknown" && <p className="cw-page-insights__caption">Check the existing request before starting it again.</p>}
            <div className="cw-page-insights__actions">{job.status === "failed" ? <button type="button" onClick={() => setTab("library")}>View library</button> : <button type="button" disabled={readOnly} onClick={() => checkCanvasJob(job)}>Check status</button>}</div>
          </div>)}</div> : <p className="cw-page-insights__empty">No generations are in progress or need attention.</p>}
          {insightJobs.length > 5 && <p className="cw-page-insights__caption">Showing 5 of {insightJobs.length} requests. All generations are available in the library.</p>}
          <div className="cw-page-insights__actions"><button type="button" onClick={() => setTab("library")}>View library</button></div>
        </section>}
        {project && <section className="cw-page-insights__section" aria-label="Saved posts needing review">
          <h3 className="cw-page-insights__heading">Posts needing review {insightPosts.length > 0 && <span>({insightPosts.length})</span>}</h3>
          {insightPosts.length ? <div className="cw-page-insights__list">{insightPosts.slice(0, 4).map(draft => <button type="button" className="cw-page-insights__row" key={draft.id} aria-pressed={draft.id === draftId} data-selected={draft.id === draftId} disabled={readOnly} onClick={() => draft.id === draftId ? setTab("posts") : loadDraft(draft)}>
            <span className="cw-page-insights__row-title">{draft.caption || "Media post"}</span><span className="cw-page-insights__row-detail">{DRAFT_LABELS[draft.status]} · Revision {draft.revision} · {snapshot.connections.find(connection => connection.id === draft.connectionId)?.label ?? (draft.connectionId ? "Connection unavailable" : "Account not selected")}</span>
            {draft.error && <span className="cw-page-insights__row-detail">{draft.error}</span>}{draft.status === "outcome_unknown" && <span className="cw-page-insights__row-detail">Check the social account; the publication outcome is unconfirmed.</span>}
          </button>)}</div> : <p className="cw-page-insights__empty">No saved posts need review.</p>}
          {insightPosts.length > 4 && <p className="cw-page-insights__caption">Showing 4 of {insightPosts.length} posts. Open the calendar to review all saved posts.</p>}
          <div className="cw-page-insights__actions"><button type="button" onClick={() => setTab("calendar")}>View calendar</button></div>
        </section>}

        <section className="cw-page-insights__section" aria-label="Studio provider and account setup">
          <h3 className="cw-page-insights__heading">Connections</h3>
          {(["higgsfield", "muapi"] as const).map(id => {
            const provider = snapshot.providers.find(item => item.id === id);
            return <div className="cw-page-insights__row" key={id}><strong className="cw-page-insights__row-title">{id === "higgsfield" ? "Higgsfield" : "MuAPI"} · {provider ? provider.configured ? "Configured locally" : "Setup needed" : "Status unavailable"}</strong><span className="cw-page-insights__row-detail">{id === "higgsfield" ? "Image, video and character generation" : "Instagram publishing"}</span></div>;
          })}
          {higgsfield?.configured === false && <p className="cw-page-insights__notes">Set up Higgsfield before generating campaign media.</p>}
          {snapshot.connectionError && <p className="cw-page-insights__error">{snapshot.connectionError}</p>}
          {snapshot.connections.length > 0 && <p className="cw-page-insights__caption">{snapshot.connections.length} connected account{snapshot.connections.length === 1 ? "" : "s"}</p>}
          {snapshot.connections.length ? <div className="cw-page-insights__list">{snapshot.connections.slice(0, 5).map(connection => <div className="cw-page-insights__row" key={connection.id}><span className="cw-page-insights__row-title">{connection.label}</span><span className="cw-page-insights__row-detail">{connection.platform === "instagram" ? "Instagram" : "X"}{connection.supportsImages ? " · Images" : ""}{connection.supportsVideo ? " · Video" : ""}</span></div>)}</div> : <p className="cw-page-insights__empty">{snapshot.connectionError ? "Connected accounts are unavailable." : "No social accounts connected. Connect an account before publishing a saved post."}</p>}
          {snapshot.connections.length > 5 && <p className="cw-page-insights__caption">Showing 5 of {snapshot.connections.length} connected accounts.{project ? " The post editor lists all available accounts." : ""}</p>}
          <div className="cw-page-insights__actions"><button type="button" disabled={readOnly} onClick={openProvider}>Studio connections</button><button type="button" onClick={onOpenConnections}>Connection settings</button>{project && snapshot.connections.length > 5 && <button type="button" onClick={() => setTab("posts")}>View post accounts</button>}</div>
        </section>
      </> : <section className="cw-page-insights__section"><p className="cw-page-insights__empty">{bridge ? loading ? "Loading your campaigns, media and saved posts…" : "Your Studio details will appear when its data is available." : "Studio requires a connected desktop session."}</p><div className="cw-page-insights__actions"><button type="button" onClick={onOpenConnections}>Connection settings</button></div></section>}
    </PageInsights>
    {sidebarContainer ? createPortal(sidebar, sidebarContainer) : null}
    <main className={`cw-data-page cw-studio${tab === "create" ? " cw-studio--creating" : ""}`} aria-label="Content Studio">
      <header className="cw-studio-header"><div className="cw-studio-location"><span className="cw-studio-eyebrow">Studio</span><h1>{tab === "create" ? "Create" : tab === "explore" || !project ? "Explore" : project.name}</h1></div><div className="cw-studio-header-actions">
        {tab === "create" && <label className="cw-studio-campaign-switch"><CursorIcon name="folder" size={13} /><SandSelect ariaLabel="Working campaign" value={project?.id ?? ""} disabled={readOnly || uncertainRequest} onValueChange={value => { if (value === "__new") attachCreationToCampaign(); else setProjectId(value); }} options={[{ value: "", label: "Unsaved workspace", disabled: true }, ...(snapshot?.projects.map(item => ({ value: item.id, label: item.name })) ?? []), { value: "__new", label: "New campaign…" }]} /></label>}
        {tab === "explore" || !project ? <button type="button" className="cw-data-button" disabled={readOnly || uncertainRequest} onClick={() => tab === "create" ? attachCreationToCampaign() : newProject()}><CursorIcon name="plus" size={14} /><span>New</span></button> : <button type="button" className="cw-data-button" disabled={readOnly || uncertainRequest} onClick={editProject}><CursorIcon name="edit" size={14} /><span>Settings</span></button>}
        <button type="button" className="cw-data-icon-button" disabled={!bridge || refreshing || busy != null} title="Refresh Studio" aria-label="Refresh Studio" onClick={() => { setError(null); void refreshSnapshot(); }}><CursorIcon name="refresh" className={refreshing ? "cw-studio-spinning" : undefined} /></button>
      </div></header>
      <ThemeTabs className="cw-studio-tabs" aria-label="Studio sections" role="tablist" as="nav">{(["explore", "create", "library", "calendar", "overview", "automate"] as const).filter(item => project || item === "explore" || item === "create").map(item => <ThemeTab type="button" key={item} selected={tab === item || item === "calendar" && tab === "posts"} aria-current={tab === item || item === "calendar" && tab === "posts" ? "page" : undefined} onClick={() => setTab(item)}>{item === "explore" ? "Explore" : item === "overview" ? "Campaign" : item === "create" ? "Create" : item === "library" ? "Library" : item === "calendar" ? "Calendar" : "Automate"}{item === "calendar" && drafts.length > 0 ? <span>{drafts.length}</span> : null}</ThemeTab>)}</ThemeTabs>
      {error && <div className="cw-studio-message cw-studio-message--error" role="alert"><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError(null)}><CursorIcon name="close" size={13} /></button></div>}
      {notice && <div className="cw-studio-message" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)}><CursorIcon name="close" size={13} /></button></div>}
      {!bridge ? <EmptyState icon="computer" title="Connect to your desktop">Sign in and reconnect to Praxa to open your content library and generation providers.</EmptyState>
        : loading && !snapshot ? <div className="cw-data-loading" role="status">Loading your Studio…</div>
          : !snapshot ? <EmptyState icon="refresh" title="Studio is unavailable" action={<button type="button" className="cw-data-button" onClick={() => void refreshSnapshot()}>Retry</button>}>Your saved content will appear when the desktop connection is ready.</EmptyState>
            : tab === "create" ? <div className={`cw-studio-body cw-studio-body--creating${sidebarContainer ? "" : " cw-studio-body--with-sidebar"}`}>{!sidebarContainer && <aside className="cw-studio-inline-sidebar">{sidebar}</aside>}{creationWorkspace}</div>
            : tab === "explore" || !project ? <div className={`cw-studio-body${sidebarContainer ? "" : " cw-studio-body--with-sidebar"}`}>
              {!sidebarContainer && <aside className="cw-studio-inline-sidebar">{sidebar}</aside>}
              <div className="cw-studio-scroll"><StudioExplore accountKey={accountKey} models={snapshot.models} projectName={project?.name} disabled={readOnly} providerReady={snapshot.providers.some(provider => provider.id === "higgsfield" && provider.configured)} onCreate={openCreator} onProvider={openProvider} onPreview={openExample} /></div>
            </div>
              : <div className={`cw-studio-body${sidebarContainer ? "" : " cw-studio-body--with-sidebar"}`}>
                {!sidebarContainer && <aside className="cw-studio-inline-sidebar">{sidebar}</aside>}
                <div className="cw-studio-scroll">
                  {tab === "overview" && <StudioCampaignOverview project={project} assets={assets} jobs={jobs} drafts={drafts} agentName={agents.find(agent => agent.id === project.agentId)?.name ?? null} providerReady={snapshot.providers.some(provider => provider.id === "higgsfield" && provider.configured)} disabled={readOnly} onEdit={editProject} onCreate={openCreator} onLibrary={() => setTab("library")} onCalendar={() => setTab("calendar")} onAutomate={() => setTab("automate")} onPreview={asset => setPreviewId(asset.id)} onDraft={loadDraft} onProvider={openProvider} onExample={openExample} />}
                  {tab === "library" && <StudioAssetBrowser accountKey={accountKey} projectId={project.id} assets={assets} jobs={jobs} models={snapshot.models} disabled={readOnly} mutationsLocked={uncertainRequest} onPreview={asset => setPreviewId(asset.id)} onPost={newDraft} onEdit={editAsset} onCreate={() => setTab("create")} onCheckJob={job => void perform("Checking generation", async send => { mergeJob(await send("refreshJob", { jobId: job.id })); })} onReuseJob={reuseJob} />}
                  {tab === "calendar" && <StudioCalendar key={project.id} assets={assets} drafts={drafts} connections={snapshot.connections} disabled={readOnly} onOpenDraft={loadDraft} onNewDraft={date => newDraft(undefined, date)} />}

                  {tab === "posts" && <div className="cw-studio-post-layout">
                    <section className="cw-studio-post-editor" aria-label="Social post editor"><div className="cw-studio-section-heading"><div><button className="cw-studio-text-button cw-studio-back-link" type="button" onClick={() => setTab("calendar")}><CursorIcon name="arrow-left" size={13} />Calendar</button><h2>{savedDraft ? "Review your post" : "Draft a social post"}</h2></div><button type="button" className="cw-studio-text-button" disabled={busy != null} onClick={() => newDraft()}>New</button></div>
                      <label className="cw-studio-field"><span>Connected account</span><SandSelect ariaLabel="Connected account" value={connectionId} disabled={readOnly || draftLocked} onValueChange={setConnectionId} options={[{ value: "", label: "Choose before publishing" }, ...(connectionId && !selectedConnection ? [{ value: connectionId, label: "Saved connection unavailable" }] : []), ...snapshot.connections.map(connection => ({ value: connection.id, label: `${connection.label} · ${connection.platform === "instagram" ? "Instagram" : "X"}` }))]} /><small>You can save your draft before connecting an account.</small></label>
                      <div className="cw-studio-inline-actions"><button type="button" className="cw-data-button" disabled={readOnly} onClick={connectInstagram}><CursorIcon name="plus" size={13} />{busy === "Connecting Instagram" ? "Connecting…" : "Connect"}</button><button type="button" className="cw-studio-text-button" disabled={busy != null} onClick={onOpenConnections}>Connections</button></div>
                      {!snapshot.providers.some(provider => provider.id === "muapi" && provider.configured) && <p className="cw-studio-help">Instagram connects through MuAPI. Add your MuAPI key to begin.</p>}
                      {snapshot.connectionError && <p className="cw-studio-error-text">{snapshot.connectionError}</p>}
                      <label className="cw-studio-field"><span>Caption<button type="button" className="cw-studio-text-button" disabled={readOnly || draftLocked} onClick={captionHelp}><CursorIcon name="agent" size={13} />{project.agentId ? "Ask" : "Assign"}</button></span><textarea rows={7} value={caption} onChange={event => setCaption(event.target.value)} disabled={readOnly || draftLocked} maxLength={4000} placeholder="What do you want to share?" /><small className={captionLength > captionLimit ? "cw-studio-error-text" : undefined}>{captionLength} / {captionLimit} {selectedConnection ? `for ${instagram ? "Instagram" : "X"}` : "draft characters"}{captionLength > captionLimit ? " · Shorten before publishing" : ""}</small></label>
                      <div className="cw-studio-reference-section"><div className="cw-studio-subheading"><span>Media</span><small>{draftAssetIds.length}/{mediaLimit}</small></div><div className="cw-studio-reference-grid">{assets.filter(asset => asset.kind !== "audio").map(asset => <button type="button" key={asset.id} className="cw-studio-reference" aria-label={`${draftAssetIds.includes(asset.id) ? "Remove" : "Add"} ${asset.name} ${draftAssetIds.includes(asset.id) ? "from" : "to"} post`} aria-pressed={draftAssetIds.includes(asset.id)} title={`${asset.name}${asset.kind === "video" ? " · Video" : ""}`} disabled={readOnly || draftLocked || !draftAssetIds.includes(asset.id) && (draftAssetIds.length >= mediaLimit || draftAssetIds.length > 0 && (asset.kind === "video" || postAssets.some(item => item.kind === "video")))} onClick={() => setDraftAssetIds(previous => previous.includes(asset.id) ? previous.filter(id => id !== asset.id) : [...previous, asset.id])}><AssetPreview asset={asset} />{draftAssetIds.includes(asset.id) ? <span><CursorIcon name="check" size={11} /></span> : asset.kind === "video" ? <span><CursorIcon name="play" size={11} /></span> : null}</button>)}</div><p className="cw-studio-help">{instagram ? "Choose one image or video for Instagram." : "Choose up to four images or one video. Your account’s media support is checked before publishing."}{!assets.some(asset => asset.kind !== "audio") ? " Create media in the Create tab to add it here." : ""}</p></div>
                      {selectedConnection && blockedMedia && <div className="cw-studio-setup"><span>{instagram && invalidPostMedia ? "Instagram needs exactly one image or video. You can save this draft and choose its media before publishing." : unsupportedVideo ? "This connection cannot publish video. Save this draft, or choose an Instagram account that supports video." : unsupportedImages ? "This connection cannot upload images. You can save this draft or remove its media to publish text on X." : "Review the selected media before publishing. This draft can still be saved."}</span>{!draftLocked && draftAssetIds.length > 0 && <button type="button" disabled={readOnly} onClick={() => setDraftAssetIds([])}>Clear</button>}</div>}
                      <div className="cw-studio-inline-actions"><button type="button" className="cw-data-button" disabled={readOnly || draftLocked || (!caption.trim() && !draftAssetIds.length) || (!savedDraftDirty && savedDraft?.status !== "failed")} onClick={saveDraft}>{busy === "Saving draft" ? "Saving…" : savedDraft?.status === "failed" ? "Save" : "Save"}</button>{savedDraft && <span className="cw-studio-status" data-status={savedDraft.status}>{DRAFT_LABELS[savedDraft.status]} · Revision {savedDraft.revision}{savedDraftDirty ? " · Unsaved changes" : ""}</span>}</div>
                      {savedDraft && <div className="cw-studio-publish-panel">
                        {savedDraft.error && <p className="cw-studio-error-text">{savedDraft.error}</p>}{savedDraft.status === "failed" && <p className="cw-studio-help">Review the failure, then save a new revision before approving another publication attempt.</p>}
                        {savedDraft.status === "outcome_unknown" ? <p className="cw-studio-help">The publication outcome is unknown. Check your social account before taking another action; this post will not be automatically repeated.</p>
                          : savedDraft.status === "published" ? <p className="cw-studio-help">Published{savedDraft.publication ? ` ${dateLabel(savedDraft.publication.publishedAt)}` : ""}.</p>
                            : savedDraft.status === "publishing" ? <p className="cw-studio-help" role="status">Publishing this saved revision. Keep Praxa open while the connected account finishes.</p>
                              : savedDraft.status === "approved" || savedDraft.status === "scheduled" ? <><p className="cw-studio-help">{savedDraft.scheduledAt ? `Approved for ${dateLabel(savedDraft.scheduledAt)}.` : "This revision is approved."} Revoke approval before editing.</p><button type="button" className="cw-data-button" disabled={readOnly} onClick={() => void perform("Revoking approval", async send => { const revoked = await send("revokeDraft", { draftId: savedDraft.id, revision: savedDraft.revision }); mergeDraft(revoked); loadDraft(revoked, true); setNotice("Approval revoked. This draft can be edited again."); })}>Revoke</button></>
                                : <><p className="cw-studio-help">Approve the exact saved caption, media and account. Any later edit requires a new approval.</p>{!selectedConnection && <p className="cw-studio-help">Choose a connected account and save this draft before approving it.</p>}<button type="button" className="cw-data-button cw-data-button--primary" title="Approve this saved revision and publish it now" disabled={readOnly || savedDraft.status === "failed" || savedDraftDirty || blockedMedia || !selectedConnection || captionLength > captionLimit} onClick={() => approveDraft(false)}>Publish</button><div className="cw-studio-schedule-row"><label className="cw-studio-field"><span>Or schedule in your local time</span><input type="datetime-local" value={scheduledAt} min={localDateTime(Date.now())} disabled={readOnly || savedDraftDirty} onChange={event => setScheduledAt(event.target.value)} /></label><button type="button" className="cw-data-button" title="Approve this saved revision and schedule publication" disabled={readOnly || savedDraft.status === "failed" || savedDraftDirty || blockedMedia || !selectedConnection || captionLength > captionLimit} onClick={() => approveDraft(true)}>Schedule</button></div></>}
                        {savedDraft.publication && <>{savedDraft.publication.url && publicUrl(savedDraft.publication.url) ? <a className="cw-studio-publication-link" href={publicUrl(savedDraft.publication.url)} target="_blank" rel="noreferrer">View published post<CursorIcon name="link-external" size={13} /></a> : <p className="cw-studio-help">Published post ID: <code>{savedDraft.publication.id}</code></p>}</>}
                        {savedDraft.status === "publishing" && savedDraft.publicationRequestId && <p className="cw-studio-help">Request <code>{savedDraft.publicationRequestId}</code></p>}
                      </div>}
                      <p className="cw-studio-operation-note">Keep Praxa open, awake and signed in for scheduled posts. Instagram supports one image or video; X media publishing needs a compatible connection. Your social connection may request its own approval.</p>
                    </section>
                    <aside className="cw-studio-post-review"><StudioPostPreview key={draftId ?? "new"} caption={caption} assets={postAssets} connection={selectedConnection} status={savedDraft?.status} scheduledAt={savedDraft ? draftLocked ? savedDraft.scheduledAt : scheduledAt ? new Date(scheduledAt).getTime() : null : null} /><section className="cw-studio-post-history" aria-label="Saved posts"><div className="cw-studio-section-heading"><h2>Saved posts</h2><span className="cw-studio-count">{drafts.length}</span></div>{drafts.length ? drafts.map(draft => <button type="button" key={draft.id} className="cw-studio-draft-row" aria-pressed={draft.id === draftId} disabled={busy != null} onClick={() => loadDraft(draft)}><div><span className="cw-studio-status" data-status={draft.status}>{DRAFT_LABELS[draft.status]}</span><small>{dateLabel(draft.scheduledAt ?? draft.updatedAt)}</small></div><p>{draft.caption || "Media post"}</p><small>{snapshot.connections.find(connection => connection.id === draft.connectionId)?.label ?? (draft.connectionId ? "Connection unavailable" : "Account not selected")}{draft.assetIds.length ? ` · ${draft.assetIds.length} attachment${draft.assetIds.length === 1 ? "" : "s"}` : " · Text only"}</small></button>) : <div className="cw-studio-library-empty"><CursorIcon name="edit" size={28} /><h3>From a good idea to a finished post</h3><p>Save a draft to review its exact content, approve it, or schedule it for later.</p></div>}</section></aside>
                  </div>}

                  {tab === "automate" && <section className="cw-studio-automation" aria-label="Content automation"><div className="cw-studio-section-heading"><h2>Put your content on a routine</h2><CursorIcon name="robot" size={20} /></div><p className="cw-studio-intro">Give your bot a repeatable brief. It can create media and prepare posts using this brand’s saved references and generation allowance.</p><div className="cw-studio-automation-owner"><CursorIcon name="agent" size={20} /><div><strong>{agents.find(agent => agent.id === project.agentId)?.name ?? "Choose a bot for this brand"}</strong><small>{project.automationEnabled ? `Generation allowed · up to ${project.dailyGenerationLimit} per day` : "Bot generation is not enabled"}</small></div><button type="button" className="cw-data-button" disabled={readOnly} onClick={editProject}>Manage</button></div><label className="cw-studio-field"><span>What should the bot create?</span><textarea rows={9} value={automationPrompt} disabled={readOnly} onChange={event => setAutomationPrompt(event.target.value)} maxLength={10_000} /></label><div className="cw-studio-automation-schedule"><label className="cw-studio-field"><span>Every day at</span><input type="time" value={automationTime} disabled={readOnly} onChange={event => setAutomationTime(event.target.value)} /></label><span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span></div>{(!project.agentId || !project.automationEnabled) && <p className="cw-studio-help">Assign a bot and explicitly allow its daily generation budget in Campaign settings before creating a routine.</p>}<button type="button" className="cw-data-button cw-data-button--primary" disabled={readOnly || !project.agentId || !project.automationEnabled || !automationPrompt.trim() || !automationTime} onClick={automate}><CursorIcon name="clock" size={14} />{busy === "Creating routine" ? "Creating…" : "Create"}</button><p className="cw-studio-operation-note">Save this brief and daily schedule as a routine. Manage it in Scheduled. Keep Praxa open, awake and signed in for Studio generation and publishing. New posts stay as drafts until you approve their exact revision; connected accounts may also require approval.</p></section>}
                </div>
              </div>}
    </main>

    {projectForm && <StudioDialog title={projectForm.id ? "Campaign settings" : unassignedCreation.current ? "Save to campaign" : "New campaign"} busy={busy != null} onClose={() => setProjectForm(null)}>{unassignedCreation.current && <p className="cw-studio-campaign-intro">Name this campaign to keep your direction, model and format together. You can add its brief and bot later.</p>}<form onSubmit={event => { event.preventDefault(); saveProject(); }}><div className="cw-studio-dialog-fields"><label className="cw-studio-field"><span>Campaign name</span><input autoFocus required maxLength={100} value={projectForm.name} disabled={busy != null} onChange={event => setProjectForm({ ...projectForm, name: event.target.value })} placeholder="Summer launch, brand stories…" /></label><label className="cw-studio-field"><span>Campaign brief</span><textarea rows={3} maxLength={4000} value={projectForm.brandBrief} disabled={busy != null} onChange={event => setProjectForm({ ...projectForm, brandBrief: event.target.value })} placeholder="Your audience, visual style, tone, products and things to avoid." /><small>Describe the audience, visual identity and message. This context accompanies generation requests.</small></label>
      <details className="cw-studio-campaign-details" open={Boolean(projectForm.id)}><summary>Campaign details & bot<CursorIcon name="chevron-down" size={13} /></summary><div className="cw-studio-campaign-details-fields"><label className="cw-studio-field"><span>Campaign objective</span><input maxLength={500} value={projectForm.objective ?? ""} disabled={busy != null} onChange={event => setProjectForm({ ...projectForm, objective: event.target.value })} placeholder="Introduce a product, grow an audience, tell a story…" /></label>
      <div className="cw-studio-fields-row"><label className="cw-studio-field"><span>Stage</span><SandSelect<"planning" | "active" | "completed"> ariaLabel="Campaign stage" value={projectForm.status ?? "planning"} disabled={busy != null} onValueChange={status => setProjectForm({ ...projectForm, status })} options={[{ value: "planning", label: "Planning" }, { value: "active", label: "Active" }, { value: "completed", label: "Completed" }]} /></label><label className="cw-studio-field"><span>Start date</span><input type="date" value={projectForm.startsAt ? localDateTime(projectForm.startsAt).slice(0, 10) : ""} disabled={busy != null} onChange={event => setProjectForm({ ...projectForm, startsAt: event.target.value ? new Date(`${event.target.value}T00:00:00`).getTime() : null })} /></label><label className="cw-studio-field"><span>End date</span><input type="date" value={projectForm.endsAt ? localDateTime(projectForm.endsAt).slice(0, 10) : ""} min={projectForm.startsAt ? localDateTime(projectForm.startsAt).slice(0, 10) : undefined} disabled={busy != null} onChange={event => setProjectForm({ ...projectForm, endsAt: event.target.value ? new Date(`${event.target.value}T00:00:00`).getTime() : null })} /></label></div>
      {projectForm.id && <div className="cw-studio-reference-section"><div className="cw-studio-subheading"><span>Brand references</span><small>{projectForm.referenceAssetIds.length}/16</small></div><div className="cw-studio-reference-grid">{assets.filter(asset => asset.kind === "image").map(asset => <button type="button" key={asset.id} className="cw-studio-reference" aria-label={`${projectForm.referenceAssetIds.includes(asset.id) ? "Remove" : "Add"} ${asset.name} ${projectForm.referenceAssetIds.includes(asset.id) ? "from" : "to"} brand references`} aria-pressed={projectForm.referenceAssetIds.includes(asset.id)} title={asset.name} disabled={busy != null || !projectForm.referenceAssetIds.includes(asset.id) && projectForm.referenceAssetIds.length >= 16} onClick={() => setProjectForm({ ...projectForm, referenceAssetIds: projectForm.referenceAssetIds.includes(asset.id) ? projectForm.referenceAssetIds.filter(id => id !== asset.id) : [...projectForm.referenceAssetIds, asset.id] })}><AssetPreview asset={asset} />{projectForm.referenceAssetIds.includes(asset.id) && <span>{projectForm.referenceAssetIds.indexOf(asset.id) + 1}</span>}</button>)}</div><p className="cw-studio-help">{assets.some(asset => asset.kind === "image") ? "Save the images your bot should use as brand references. Each model has its own reference limit." : "Upload a reference or generate an image in Create, then choose your brand references here."}</p></div>}
      <label className="cw-studio-field"><span>Content bot</span><SandSelect ariaLabel="Content bot" value={projectForm.agentId ?? ""} disabled={busy != null} onValueChange={value => setProjectForm({ ...projectForm, agentId: value || null, automationEnabled: value ? projectForm.automationEnabled : false })} options={[{ value: "", label: "No bot assigned" }, ...agents.map(agent => ({ value: agent.id, label: agent.name }))]} /></label><label className="cw-studio-grant"><input type="checkbox" checked={projectForm.automationEnabled} disabled={busy != null || !projectForm.agentId} onChange={event => setProjectForm({ ...projectForm, automationEnabled: event.target.checked })} /><span><strong>Allow this bot to generate content</strong><small>Generation uses your connected provider account. This does not approve social posts.</small></span></label><label className="cw-studio-field"><span>Maximum bot generations per day</span><input type="number" min={1} max={20} required value={projectForm.dailyGenerationLimit} disabled={busy != null || !projectForm.automationEnabled} onChange={event => setProjectForm({ ...projectForm, dailyGenerationLimit: Math.max(1, Math.min(20, Number(event.target.value) || 1)) })} /></label></div></details>{error && <p className="cw-studio-error-text" role="alert">{error}</p>}</div><footer><button type="button" className="cw-data-button" disabled={busy != null} onClick={() => setProjectForm(null)}>Cancel</button><button type="submit" className="cw-data-button cw-data-button--primary" disabled={busy != null || !projectForm.name.trim()}>{busy === "Saving campaign" ? "Saving…" : "Save"}</button></footer></form></StudioDialog>}
    {providerDialog && <StudioDialog title="Studio connections" busy={busy != null} onClose={() => { if (keyInput.current) keyInput.current.value = ""; setProviderDialog(false); setKeyEntered(false); }}><div className="cw-studio-dialog-fields"><section className="cw-studio-provider-card"><div className="cw-studio-section-heading"><h2>Higgsfield</h2><span className="cw-studio-status">{snapshot?.providers.some(item => item.id === "higgsfield" && item.configured) ? "Configured locally" : "Setup needed"}</span></div><p className="cw-studio-help">All image, video and character generation uses your Higgsfield API account.</p><p className="cw-studio-help">Set <code>HF_CREDENTIALS</code> in this project’s <code>.env.local</code> on your computer, in key-id:key-secret format. The desktop loads it privately at runtime.</p><button type="button" className="cw-data-button" disabled={refreshing || busy != null} onClick={() => void refreshSnapshot()}><CursorIcon name="refresh" size={13} />{refreshing ? "Checking…" : "Refresh"}</button></section><details className="cw-studio-advanced"><summary>Instagram publishing · MuAPI<CursorIcon name="chevron-down" size={13} /></summary><form onSubmit={event => { event.preventDefault(); saveProviderKey(); }}><p className="cw-studio-help">MuAPI is used only for the existing Instagram publishing connection. Content generation stays with Higgsfield.</p><label className="cw-studio-field"><span>{snapshot?.providers.some(item => item.id === "muapi" && item.configured) ? "Replace MuAPI publishing key" : "MuAPI publishing key"}</span><input ref={keyInput} type="password" autoComplete="off" spellCheck={false} required disabled={busy != null} onChange={event => setKeyEntered(Boolean(event.target.value.trim()))} placeholder="MuAPI key for Instagram delivery" /><small>Saved by the desktop’s secure credential service and cleared from this field on submit.</small></label><button type="submit" className="cw-data-button" disabled={busy != null || !keyEntered}>{busy === "Saving provider" ? "Saving…" : "Save"}</button></form></details>{error && <p className="cw-studio-error-text" role="alert">{error}</p>}</div><footer><button type="button" className="cw-data-button" disabled={busy != null} onClick={() => { if (keyInput.current) keyInput.current.value = ""; setKeyEntered(false); setProviderDialog(false); }}>Done</button></footer></StudioDialog>}
    {creativeSaveForm && <StudioDialog title={creativeSaveForm.activate ? "Save creative draft" : creativeStore.drafts.some(draft => draft.id === creativeSaveForm.draft.id) ? "Rename creative draft" : "Duplicate creative draft"} busy={readOnly} onClose={() => setCreativeSaveForm(null)}><form onSubmit={event => { event.preventDefault(); saveCreativeForm(); }}><div className="cw-studio-dialog-fields"><label className="cw-studio-field"><span>Draft name</span><input autoFocus required maxLength={100} value={creativeSaveForm.name} onChange={event => setCreativeSaveForm({ ...creativeSaveForm, name: event.target.value })} /></label><div className="cw-studio-creative-save-summary"><strong>{snapshot?.models.find(item => item.id === creativeSaveForm.draft.modelId)?.label ?? "Saved model"}</strong><p>{creativeSaveForm.draft.prompt || "Reference and character settings without a written direction."}</p></div><p className="cw-studio-help">Keeps this direction, model settings and reference selections for {project?.name}. Stored for your account on this device. Saving does not generate media.</p>{creativeStore.error && <p className="cw-studio-error-text" role="alert">{creativeStore.error}</p>}</div><footer><button type="button" className="cw-data-button" onClick={() => setCreativeSaveForm(null)}>Cancel</button><button type="submit" className="cw-data-button cw-data-button--primary" disabled={readOnly || !creativeSaveForm.name.trim() || creativeLoadFailed}>Save</button></footer></form></StudioDialog>}

    {previewAsset && snapshot && <StudioAssetInspector asset={previewAsset} assets={assets} jobs={jobs} models={snapshot.models} disabled={readOnly || uncertainRequest} onClose={() => setPreviewId(null)} onPreview={asset => setPreviewId(asset.id)} onEdit={editAsset} onCharacter={useIdentity} onPost={newDraft} onReuse={reuseJob} onOpenOriginal={onOpenExternal} />}

  </>;
}
