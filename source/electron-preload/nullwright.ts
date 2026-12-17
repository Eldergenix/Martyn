import type { NullwrightBridge } from "../shared/nullwright.js";

export function exposeNullwright() {
  const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");
  const workspace = {
    platform: process.platform,
    panelWindow: (id, action) => ipcRenderer.invoke("nullwright:panelWindow", id, action),
    onPanelChanged: listener => {
      const receive = (_event: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]) => listener(state);
      ipcRenderer.on("nullwright:panelChanged", receive);
      return () => { ipcRenderer.removeListener("nullwright:panelChanged", receive); };
    },
    dictationAvailable: process.argv.includes("--nullwright-dictation"),
    dictationLanguages: () => ipcRenderer.invoke("nullwright:dictationLanguages"),
    transcribeAudio: (samples, language) => ipcRenderer.invoke("nullwright:transcribeAudio", samples, language),
    cancelDictation: () => ipcRenderer.invoke("nullwright:cancelDictation"),
    renderChart: block => ipcRenderer.invoke("nullwright:renderChart", block),
    literature: (query, index) => ipcRenderer.invoke("nullwright:literature", query, index),
    benchmarkRanks: () => ipcRenderer.invoke("nullwright:benchmarkRanks"),
    benchmarkDetails: slug => ipcRenderer.invoke("nullwright:benchmarkDetails", slug),
    openBenchmark: url => ipcRenderer.invoke("nullwright:openBenchmark", url),
    hfRecipes: () => ipcRenderer.invoke("nullwright:hfRecipes"),
    hfDeployments: action => ipcRenderer.invoke("nullwright:hfDeployments", action),
    modelCatalog: () => ipcRenderer.invoke("nullwright:modelCatalog"),
    glass: dark => ipcRenderer.invoke("nullwright:glass", dark),
    importVault: repo => ipcRenderer.invoke("nullwright:importVault", repo),
    listResources: endpoint => ipcRenderer.invoke("nullwright:listResources", endpoint),
    readResource: (endpoint, uri) => ipcRenderer.invoke("nullwright:readResource", endpoint, uri),
    viewer: action => ipcRenderer.invoke("nullwright:viewer", action),
    exportArtifact: (title, content, format) => ipcRenderer.invoke("nullwright:exportArtifact", title, content, format),
    onViewerState: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/viewer.js").ViewerState) => listener(value);
      ipcRenderer.on("nullwright:viewerState", receive);
      return () => { ipcRenderer.removeListener("nullwright:viewerState", receive); };
    },
    signIn: (provider, options) => ipcRenderer.invoke("nullwright:signIn", provider, options),
    cancelSignIn: provider => ipcRenderer.invoke("nullwright:cancelSignIn", provider),
    onDeviceCode: listener => {
      const show = (_event: Electron.IpcRendererEvent, code: string) => listener(code);
      ipcRenderer.on("nullwright:deviceCode", show);
      return () => { ipcRenderer.removeListener("nullwright:deviceCode", show); };
    },
    connections: () => ipcRenderer.invoke("nullwright:connections"),
    configure: (provider, key, namespace, options, requiredModel) => ipcRenderer.invoke("nullwright:configure", provider, key, namespace, options, requiredModel),
    findSkill: query => ipcRenderer.invoke("nullwright:findSkill", query),
    sponsoredModels: () => ipcRenderer.invoke("nullwright:sponsoredModels"),
    disconnect: provider => ipcRenderer.invoke("nullwright:disconnect", provider),
    refresh: provider => ipcRenderer.invoke("nullwright:refresh", provider),
    chat: (requestId, model, messages, notes, effort) => ipcRenderer.invoke("nullwright:chat", requestId, model, messages, notes, effort),
    cancelChat: requestId => ipcRenderer.invoke("nullwright:stop", requestId),
    proofread: (id, summary) => ipcRenderer.invoke("nullwright:proofread", id, summary),
    exportMarkdown: (name, content) => ipcRenderer.invoke("nullwright:export", name, content),
  } satisfies Partial<NullwrightBridge>;
  const bridge = process.env.MARTYN_RESEARCH ? workspace : {
    ...workspace,
    artexStatus: () => ipcRenderer.invoke("nullwright:artexStatus"),
    artexConnect: (url, credentials) => ipcRenderer.invoke("nullwright:artexConnect", url, credentials),
    artexDisconnect: () => ipcRenderer.invoke("nullwright:artexDisconnect"),
    artexTasks: () => ipcRenderer.invoke("nullwright:artexTasks"),
    artexFindings: taskId => ipcRenderer.invoke("nullwright:artexFindings", taskId),
    artexReport: taskId => ipcRenderer.invoke("nullwright:artexReport", taskId),
    artexCreateTask: draft => ipcRenderer.invoke("nullwright:artexCreateTask", draft),
    artexRetest: (findingId, notes) => ipcRenderer.invoke("nullwright:artexRetest", findingId, notes),
    artexCoverage: taskId => ipcRenderer.invoke("nullwright:artexCoverage", taskId),
    artexSurface: taskId => ipcRenderer.invoke("nullwright:artexSurface", taskId),
    artexExploration: taskId => ipcRenderer.invoke("nullwright:artexExploration", taskId),
    artexOpen: () => ipcRenderer.invoke("nullwright:artexOpen"),
    artexSetup: () => ipcRenderer.invoke("nullwright:artexSetup"),
    artexSetupState: () => ipcRenderer.invoke("nullwright:artexSetupState"),
    artexServer: action => ipcRenderer.invoke("nullwright:artexServer", action),
    artexModel: () => ipcRenderer.invoke("nullwright:artexModel"),
    artexSetModel: draft => ipcRenderer.invoke("nullwright:artexSetModel", draft),
    sandboxKeys: change => ipcRenderer.invoke("nullwright:sandboxKeys", change),
    approvalGrants: () => ipcRenderer.invoke("nullwright:approvalGrants"),
    revokeApproval: id => ipcRenderer.invoke("nullwright:revokeApproval", id),
    stopAgentControl: () => ipcRenderer.invoke("nullwright:stopAgentControl"),
    onAgentActivity: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/agentControl.js").AgentActivity | undefined) => listener(value);
      ipcRenderer.on("nullwright:agentActivity", receive);
      // Pick up a session that started before this listener, such as after a reload.
      void ipcRenderer.invoke("nullwright:agentActivity").then(listener, () => undefined);
      return () => { ipcRenderer.removeListener("nullwright:agentActivity", receive); };
    },
    obliterations: () => ipcRenderer.invoke("nullwright:obliterations"),
    obliterate: repo => ipcRenderer.invoke("nullwright:obliterate", repo),
    cancelObliteration: repo => ipcRenderer.invoke("nullwright:cancelObliteration", repo),
    onObliteration: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/nullwright.js").Obliteration) => listener(value);
      ipcRenderer.on("nullwright:obliteration", receive);
      return () => { ipcRenderer.removeListener("nullwright:obliteration", receive); };
    },
  } satisfies NullwrightBridge;
  contextBridge.exposeInMainWorld("nullwright", bridge);
}
