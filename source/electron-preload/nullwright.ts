import type { NullwrightBridge, ProjectChannel, TerminalEvent } from "../shared/nullwright.js";

export function exposeNullwright() {
  const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");
  const workspace = {
    platform: process.platform,
    openCloudWorkspace: mode => ipcRenderer.invoke("nullwright:openCloudWorkspace", mode),
    hostedChat: (owner, action) => ipcRenderer.invoke("nullwright:hostedChat", owner, action),
    cloudBilling: (owner, action) => ipcRenderer.invoke("nullwright:cloudBilling", owner, action),
    updateCloudProfile: (owner, patch) => ipcRenderer.invoke("nullwright:updateCloudProfile", owner, patch),
    cloudAccount: () => ipcRenderer.invoke("nullwright:cloudAccount"),
    signOutCloud: () => ipcRenderer.invoke("nullwright:signOutCloud"),
    linkCloud: provider => ipcRenderer.invoke("nullwright:linkCloud", provider),
    cloudPair: action => ipcRenderer.invoke("nullwright:cloudPair", action),
    checkUpdate: () => ipcRenderer.invoke("nullwright:checkUpdate"),
    downloadUpdate: version => ipcRenderer.invoke("nullwright:downloadUpdate", version),
    onUpdateProgress: listener => {
      const receive = (_event: Electron.IpcRendererEvent, percent: number) => listener(percent);
      ipcRenderer.on("nullwright:updateProgress", receive);
      return () => { ipcRenderer.removeListener("nullwright:updateProgress", receive); };
    },
    sandboxSample: provider => ipcRenderer.invoke("nullwright:sandboxSample", provider),
    sandboxKeys: change => ipcRenderer.invoke("nullwright:sandboxKeys", change),
    revokeApproval: id => ipcRenderer.invoke("nullwright:revokeApproval", id),
    approvalGrants: () => ipcRenderer.invoke("nullwright:approvalGrants"),
    chatFolder: (scope, action) => ipcRenderer.invoke("nullwright:chatFolder", scope, action),
    branchFiles: source => ipcRenderer.invoke("nullwright:branchFiles", source),
    branchCommits: source => ipcRenderer.invoke("nullwright:branchCommits", source),
    branchFile: (source, path) => ipcRenderer.invoke("nullwright:branchFile", source, path),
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
    pullRequest: url => ipcRenderer.invoke("nullwright:pullRequest", url),
    pullChanges: url => ipcRenderer.invoke("nullwright:pullChanges", url),
    openTerminal: () => ipcRenderer.invoke("nullwright:openTerminal"),
    terminalStart: (cols, rows) => ipcRenderer.invoke("nullwright:terminalStart", cols, rows),
    terminalWrite: (id, data) => ipcRenderer.invoke("nullwright:terminalWrite", id, data),
    terminalResize: (id, cols, rows) => ipcRenderer.invoke("nullwright:terminalResize", id, cols, rows),
    terminalStop: id => ipcRenderer.invoke("nullwright:terminalStop", id),
    onTerminal: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: TerminalEvent) => listener(value);
      ipcRenderer.on("nullwright:terminal", receive);
      return () => { ipcRenderer.removeListener("nullwright:terminal", receive); };
    },
    openPullRequest: url => ipcRenderer.invoke("nullwright:openPullRequest", url),
    mcpAccounts: change => ipcRenderer.invoke("nullwright:mcpAccounts", change),
    localMcpServers: () => ipcRenderer.invoke("nullwright:localMcpServers"),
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
    projectNotification: (coordinator, attention) => ipcRenderer.invoke("nullwright:projectNotification", coordinator, attention),
    reopenClaude: () => ipcRenderer.invoke("nullwright:reopenClaude"),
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
    startLocalModel: id => ipcRenderer.invoke("nullwright:startLocalModel", id),
    inspectHubModel: repo => ipcRenderer.invoke("nullwright:inspectHubModel", repo),
    searchHubModels: input => ipcRenderer.invoke("nullwright:searchHubModels", input),
    cancelHubSearch: () => { void ipcRenderer.invoke("nullwright:cancelHubSearch").catch(() => {}); },
    installHubModel: request => ipcRenderer.invoke("nullwright:installHubModel", request),
    cancelHubInstall: () => ipcRenderer.invoke("nullwright:cancelHubInstall"),
    openEndpointSetup: repo => ipcRenderer.invoke("nullwright:openEndpointSetup", repo),
    onHubProgress: listener => {
      const receive = (_event: Electron.IpcRendererEvent, progress: import("../shared/gguf.js").HubProgress) => listener(progress);
      ipcRenderer.on("nullwright:hubProgress", receive);
      return () => { ipcRenderer.removeListener("nullwright:hubProgress", receive); };
    },
    localSystem: () => ipcRenderer.invoke("nullwright:localSystem"),
    localBenchmarks: id => ipcRenderer.invoke("nullwright:localBenchmarks", id),
    openLocalLink: url => ipcRenderer.invoke("nullwright:openLocalLink", url),
    testLocalModel: id => ipcRenderer.invoke("nullwright:testLocalModel", id),
    cancelLocalTest: id => ipcRenderer.invoke("nullwright:cancelLocalTest", id),
    chatSettings: () => ipcRenderer.invoke("nullwright:chatSettings"),
    learning: action => ipcRenderer.invoke("nullwright:learning", action),
    learn: task => ipcRenderer.invoke("nullwright:learn", task),
    forgetLearningThread: thread => ipcRenderer.invoke("nullwright:forgetLearningThread", thread),
    setChatSettings: change => ipcRenderer.invoke("nullwright:setChatSettings", change),
    onChatSettings: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/chatSettings.js").ChatSettings) => listener(value);
      ipcRenderer.on("nullwright:chatSettings", receive);
      return () => { ipcRenderer.removeListener("nullwright:chatSettings", receive); };
    },
    onRequestPreview: (show, done) => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/chatSettings.js").RequestPreview) => show(value);
      const finish = (_event: Electron.IpcRendererEvent, id: string) => done(id);
      ipcRenderer.on("nullwright:requestPreview", receive);
      ipcRenderer.on("nullwright:requestPreviewDone", finish);
      return () => { ipcRenderer.removeListener("nullwright:requestPreview", receive); ipcRenderer.removeListener("nullwright:requestPreviewDone", finish); };
    },
    answerRequestPreview: (id, send) => ipcRenderer.invoke("nullwright:answerRequestPreview", id, send),
    agentNight: (scope, thread, action) => ipcRenderer.invoke("nullwright:agentNight", scope, thread, action),
    agentState: (scope, thread, action) => ipcRenderer.invoke("nullwright:agentState", scope, thread, action),
    agentReview: (id, event) => ipcRenderer.invoke("nullwright:agentReview", id, event),
    agentForget: (thread, stage) => ipcRenderer.invoke("nullwright:agentForget", thread, stage),
    agentLibrary: (scope, source, plugin) => ipcRenderer.invoke("nullwright:agentLibrary", scope, source, plugin),
    agentRead: (scope, id, reference) => ipcRenderer.invoke("nullwright:agentRead", scope, id, reference),
    chat: async (requestId, model, messages, notes, effort, onText, onCost, mode, scope, permission, thread, onActivity, onLearning, agent, cleanSlate, project) => {
      const receive = (_event: Electron.IpcRendererEvent, id: string, delta: string) => {
        if (requestId === id) onText?.(delta);
      };
      const record = (_event: Electron.IpcRendererEvent, id: string, cost: import("../shared/sessionCost.js").CostEntry) => {
        if (requestId === id) onCost?.(cost);
      };
      const step = (_event: Electron.IpcRendererEvent, id: string, event: import("../shared/activity.js").ActivityEvent) => {
        if (requestId === id) onActivity?.(event);
      };
      const activity = (_event: Electron.IpcRendererEvent, id: string, event: Parameters<NonNullable<ProjectChannel["activity"]>>) => {
        if (requestId === id) project?.activity?.(...event);
      };
      const request = async (_event: Electron.IpcRendererEvent, id: string,
        tool: { token: string; name: string; args: Record<string, unknown> }) => {
        if (requestId !== id || !project?.call) return;
        let output: string | undefined;
        try { output = await project.call(tool.name, tool.args); }
        catch { /* Never forward renderer exceptions to the model. */ }
        await ipcRenderer.invoke("nullwright:projectResult", tool.token, output).catch(() => {});
      };
      const channel = project && {
        context: project.context, hasFiles: project.hasFiles !== false, autoMemory: project.autoMemory === true,
        coordinator: project.coordinator && !!project.call, steps: !!project.activity && !onActivity,
      };
      if (onText) ipcRenderer.on("nullwright:replyText", receive);
      if (onActivity) ipcRenderer.on("nullwright:replyActivity", step);
      if (onCost) ipcRenderer.on("nullwright:replyCost", record);
      if (channel?.steps) ipcRenderer.on("nullwright:projectActivity", activity);
      if (channel?.coordinator) ipcRenderer.on("nullwright:projectTool", request);
      try {
        const result = await ipcRenderer.invoke("nullwright:chat", requestId, model, messages, notes, effort, !!onText, !!onCost,
          mode, scope, permission, thread, !!onActivity, !!onLearning, agent, cleanSlate, channel);
        if (typeof result === "string") return result;
        onLearning?.(result.sources);
        return result.answer;
      }
      finally {
        if (onText) ipcRenderer.removeListener("nullwright:replyText", receive);
        if (onCost) ipcRenderer.removeListener("nullwright:replyCost", record);
        if (onActivity) ipcRenderer.removeListener("nullwright:replyActivity", step);
        if (channel?.steps) ipcRenderer.removeListener("nullwright:projectActivity", activity);
        if (channel?.coordinator) ipcRenderer.removeListener("nullwright:projectTool", request);
      }
    },
    answerInteraction: (requestId, id, answer) => ipcRenderer.invoke("nullwright:answerInteraction", requestId, id, answer),
    cancelChat: requestId => ipcRenderer.invoke("nullwright:stop", requestId),
    toolProgress: (requestId, model) => ipcRenderer.invoke("nullwright:toolProgress", requestId, model),
    proofread: (id, summary) => ipcRenderer.invoke("nullwright:proofread", id, summary),
    exportMarkdown: (name, content) => ipcRenderer.invoke("nullwright:export", name, content),
  } satisfies Partial<NullwrightBridge>;
  const bridge = {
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
    monitors: () => ipcRenderer.invoke("nullwright:monitors"),
    onMonitors: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/monitors.js").MonitorInfo[]) => listener(value);
      ipcRenderer.on("nullwright:monitors", receive);
      return () => { ipcRenderer.removeListener("nullwright:monitors", receive); };
    },
    checkMonitor: id => ipcRenderer.invoke("nullwright:checkMonitor", id),
    pauseMonitor: (id, paused) => ipcRenderer.invoke("nullwright:pauseMonitor", id, paused),
    deleteMonitor: id => ipcRenderer.invoke("nullwright:deleteMonitor", id),
    createMonitor: input => ipcRenderer.invoke("nullwright:createMonitor", input),
    monitorWakes: () => ipcRenderer.invoke("nullwright:monitorWakes"),
    onMonitorWake: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/monitors.js").MonitorWake) => listener(value);
      ipcRenderer.on("nullwright:monitorWake", receive);
      return () => { ipcRenderer.removeListener("nullwright:monitorWake", receive); };
    },
    finishMonitorWake: (id, issue) => ipcRenderer.invoke("nullwright:finishMonitorWake", id, issue),
    security: () => ipcRenderer.invoke("nullwright:security"),
    onSecurity: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/security.js").SecurityState) => listener(value);
      ipcRenderer.on("nullwright:security", receive);
      return () => { ipcRenderer.removeListener("nullwright:security", receive); };
    },
    addSecurityTarget: input => ipcRenderer.invoke("nullwright:addSecurityTarget", input),
    removeSecurityTarget: id => ipcRenderer.invoke("nullwright:removeSecurityTarget", id),
    chooseSecurityFolder: () => ipcRenderer.invoke("nullwright:chooseSecurityFolder"),
    startSecurityScan: input => ipcRenderer.invoke("nullwright:startSecurityScan", input),
    cancelSecurityScan: id => ipcRenderer.invoke("nullwright:cancelSecurityScan", id),
    updateFinding: (id, change) => ipcRenderer.invoke("nullwright:updateFinding", id, change),
    generateFix: input => ipcRenderer.invoke("nullwright:generateFix", input),
    applyFix: id => ipcRenderer.invoke("nullwright:applyFix", id),
    discardFix: id => ipcRenderer.invoke("nullwright:discardFix", id),
    saveFixPatch: id => ipcRenderer.invoke("nullwright:saveFixPatch", id),
    importFindings: targetId => ipcRenderer.invoke("nullwright:importFindings", targetId),
    exportFindings: (ids, format) => ipcRenderer.invoke("nullwright:exportFindings", ids, format),
    securityRuns: () => ipcRenderer.invoke("nullwright:securityRuns"),
    onSecurityRun: listener => {
      const receive = (_event: Electron.IpcRendererEvent, value: import("../shared/security.js").SecurityRun) => listener(value);
      ipcRenderer.on("nullwright:securityRun", receive);
      return () => { ipcRenderer.removeListener("nullwright:securityRun", receive); };
    },
    startedSecurityRun: id => ipcRenderer.invoke("nullwright:startedSecurityRun", id),
    endedSecurityRun: (id, outcome) => ipcRenderer.invoke("nullwright:endedSecurityRun", id, outcome),
  } satisfies NullwrightBridge;
  contextBridge.exposeInMainWorld("nullwright", bridge);
}
