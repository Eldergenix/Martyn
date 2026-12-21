import { desktopUpdates, installerFor } from "./updates.js";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { app, BrowserWindow, dialog, ipcMain, Notification, safeStorage, nativeTheme, session, shell, powerMonitor } from "electron";
import { existsSync } from "node:fs";
import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, stat, writeFile } from "node:fs/promises";
import { clouds, managedGlimmer, type ChatLine } from "../../shared/nullwright.js";
import { openLocalGlimmer } from "./agentGlimmer.js";
import { activatedKinds } from "./glimmerActivation.js";
import { createPanelWindows } from "./panelWindows.js";
import { hostedChat, cloudBilling, updateCloudProfile, cloudAccount, cloudPair, linkCloud, openCloudWorkspace, signOutCloud } from "./cloudWorkspace.js";
import { createViewer, exportArtifact } from "./viewer.js";
import { importVault } from "./vault.js";
import { LocalLearning } from "./learning.js";
import { GlimmerTuning } from "./glimmerTuning.js";
import type { LearningAction, LearningTask } from "../../shared/learning.js";
import { pullRequest, pullRequestURL, pullChanges } from "./pullRequest.js";
import { listResources, readResource } from "./extensions.js";
import { approveInChat, Interactions } from "./interaction.js";
import { McpCredentials } from "./mcpCredentials.js";
import { extensionTools } from "./extensionTools.js";
import { ExtensionStore } from "./extensionPackages.js";
import { literature } from "./literature.js";
import { renderChart } from "./ChartCard.js";
import { createDictation } from "./dictation.js";
import { chatFolders } from "./chatFolder.js";
import { localTools, type Mode, type Session } from "./localTools.js";
import { findSkill } from "./skillSearch.js";
import { sponsoredModels } from "./sponsored.js";
import { benchmarkRanks, benchmarkDetails, localBenchmarks, localLink } from "./benchmarks.js";
import { HubModels } from "./hfLocal.js";
import { hubRepo, type HubInstall, type HubSearch } from "../../shared/gguf.js";
import { localSystem } from "./localModels.js";
import { providerLogin } from "./login.js";
import { AgentService } from "./agentService.js";
import { AgentRuntime } from "./agentRuntime.js";
import type { NightAction } from "../../shared/agentNight.js";
import type { AgentAction, AgentOptions, ReviewEvent } from "../../shared/agentRun.js";
import type { LibrarySource } from "../../shared/agentLibrary.js";
import { Providers } from "./providers.js";
import type { ProjectRun } from "./projectTools.js";
import { combine, serialized } from "./agentTools.js";
import { desktopExecutable, desktopTools } from "./desktopControl.js";
import { ApprovalGrants, gatedConfirm } from "./approvals.js";
import { createControlOverlay } from "./controlOverlay.js";
import { analysisTools } from "./sandboxes/analysis.js";
import { sandboxTools } from "./sandboxes/index.js";
import { sandboxKeySettings } from "./sandboxCredentials.js";
import { hfRecipes } from "./hfEndpoints.js";
import type { HFAction } from "../../shared/deployments.js";
import { Obliterations } from "./obliteratus.js";
import { Artex } from "./artex.js";
import { ArtexServer, artexAdmin, artexRelease, desktopHost } from "./artexServer.js";
import { artexAgentTools } from "./artexTools.js";
import { Terminals } from "./terminal.js";
import { Monitors, monitorTools } from "./monitors.js";
import { SecurityCenter } from "./security/center.js";
import { findingsCsv, parseFindingsFile } from "./security/importFile.js";
import { securityTools } from "./security/tools.js";
import { LeanRunner } from "./lean/runner.js";
import { leanTools } from "./lean/tools.js";
import { artexLocalUrl, type ArtexModelDraft, type ArtexSignIn, type ArtexTaskDraft } from "../../shared/artex.js";

export function startNullwright(dist: string) {
  app.setName("Martyn");
  // Keep the original profile so existing projects, keys and conversations stay available.
  const isolated = !app.isPackaged && process.argv.includes("--isolated-profile");
  app.setPath("userData", isolated ? join(dist, "..", "profile") : join(app.getPath("appData"), "Nullwright"));
  if (isolated) app.setPath("sessionData", app.getPath("userData"));
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  const html = join(dist, "renderer", "index.html");
  const appIcon = () => join(dist, "icons", nativeTheme.shouldUseDarkColors ? "dark.png" : "light.png");
  const dictation = createDictation(dist);
  const rendererURL = pathToFileURL(html).href;
  let win: BrowserWindow | undefined;
  let projectPage = new AbortController();
  let reviewSessions: AgentRuntime["reviews"] | undefined;
  let panels: ReturnType<typeof createPanelWindows> | undefined;
  const viewer = createViewer(() => win, id => panels?.get(id));
  let login: ReturnType<typeof providerLogin>;
  const interactions = new Interactions();
  let mcp: McpCredentials;
  function open() {
    if (win) { win.restore(); win.focus(); return; }
    win = new BrowserWindow({
      title: "Martyn", width: 1230, height: 810, minWidth: 820, minHeight: 600,
      icon: appIcon(),
      // Create an alpha-capable surface before the first macOS vibrancy repaint.
      transparent: process.platform === "darwin",
      backgroundColor: process.platform === "darwin" ? "#00000000" : nativeTheme.shouldUseDarkColors ? "#181818" : "#f5f5f5",
      ...(process.platform === "darwin" ? { visualEffectState: "active" as const, titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 15, y: 15 } } : { autoHideMenuBar: true }),
      webPreferences: {
        preload: join(dist, "electron-preload", "preload.cjs"), sandbox: true,
        contextIsolation: true, nodeIntegration: false, additionalArguments: [
          "--nullwright-workspace", ...(dictation.available ? ["--nullwright-dictation"] : []),
        ],
      },
    });
    const page = win.webContents;
    const interruptReviews = () => {
      projectPage.abort();
      projectPage = new AbortController();
      reviewSessions?.interrupt();
    };
    page.on("render-process-gone", interruptReviews);
    page.on("did-start-loading", interruptReviews);
    win.on("closed", interruptReviews);
    // Microphone capture belongs to the local composer. Remote views use a
    // separate session with all device permissions denied.
    page.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
      contents === page && details.isMainFrame && page.getURL() === rendererURL &&
      (permission === "clipboard-sanitized-write" ||
       (permission === "media" && dictation.available && details.mediaType === "audio")));
    page.session.setPermissionRequestHandler((contents, permission, allow, details) => {
      const trusted = contents === page && details.isMainFrame && details.requestingUrl === rendererURL;
      allow(trusted && (permission === "clipboard-sanitized-write" ||
        (permission === "media" && dictation.available && "mediaTypes" in details &&
         details.mediaTypes?.length === 1 && details.mediaTypes[0] === "audio")));
    });
    page.on("render-process-gone", () => { login.cancel(); mcp.cancel(); interactions.cancel(); dictation.cancel(); });
    page.on("did-start-loading", () => { login.cancel(); mcp.cancel(); interactions.cancel(); dictation.cancel(); });
    panels = createPanelWindows(win, rendererURL, viewer.transfer);
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.on("closed", () => { login.cancel(); mcp.cancel(); interactions.cancel(); dictation.cancel(); win = undefined; });
    void win.loadFile(html);
  }
  void app.whenReady().then(() => {
    const updateIcon = () => {
      if (process.platform === "darwin") app.dock?.setIcon(appIcon());
      else win?.setIcon(appIcon());
    };
    updateIcon();
    nativeTheme.on("updated", updateIcon);
    function handle<T extends unknown[]>(channel: string, action: (...args: T) => unknown) {
      ipcMain.handle("nullwright:" + channel, (event, ...args) => {
        if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
          event.senderFrame.url !== rendererURL) throw new Error("Invalid window.");
        return action(...args as T);
      });
    }
    handle("openCloudWorkspace", openCloudWorkspace);
    handle("cloudAccount", cloudAccount);
    handle("hostedChat", hostedChat);
    handle("cloudBilling", cloudBilling);
    handle("updateCloudProfile", updateCloudProfile);
    handle("linkCloud", linkCloud);
    handle("cloudPair", cloudPair);
    handle("signOutCloud", signOutCloud);
    const installer = installerFor(process.platform, process.arch, !!process.env.APPIMAGE);
    const updates = app.isPackaged && installer ? desktopUpdates({
      current: app.getVersion(), name: installer, downloads: app.getPath("downloads"),
      session: session.fromPartition("martyn-installer", { cache: false }),
      progress: percent => {
        if (win && !win.isDestroyed() && win.webContents.getURL() === rendererURL)
          win.webContents.send("nullwright:updateProgress", percent);
      },
      async present(file) {
        // Never execute downloaded binaries. macOS can open the verified disk image.
        if (process.platform !== "darwin") { shell.showItemInFolder(file); return; }
        const run = promisify(execFile);
        await run("/usr/bin/codesign", ["--verify", "--strict", "-R",
          '=anchor apple generic and certificate leaf[subject.OU] = "Y92483U7GL" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists', file]);
        await run("/usr/sbin/spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", file]);
        if (await shell.openPath(file)) throw new Error("Could not open installer");
      },
    }) : undefined;
    handle("checkUpdate", () => updates?.check());
    handle("downloadUpdate", async (version: string) => {
      if (!updates) return false;
      try { await updates.install(version); return true; } catch { return false; }
    });
    const grants = new ApprovalGrants(app.getPath("userData"));
    const folderSessions = new Map<string, Session>();
    const confirmAgent = serialized(gatedConfirm(grants, async (approval, offerAlways) => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return "deny";
      const always = offerAlways && approval.scope
        ? "\n\nAlways allow skips this question for “" + approval.scope.title + "” in every chat, for every model. " +
          "You can revoke it in Settings → Permissions."
        : "";
      const inline = approveInChat(approval, always);
      if (inline) return inline;
      const buttons = ["Don't allow", ...offerAlways ? ["Always allow"] : [], ...approval.session ? [approval.session.label] : [], approval.label];
      const result = await dialog.showMessageBox(owner, {
        type: "warning", message: approval.message, detail: approval.detail + always,
        buttons, defaultId: 0, cancelId: 0, noLink: true,
      });
      if (owner !== win || owner.isDestroyed()) return "deny";
      const chosen = buttons[result.response];
      return chosen === "Always allow" ? "always" : approval.session && chosen === approval.session.label ? "session" : result.response > 0 ? "once" : "deny";
    }));
    mcp = new McpCredentials(app.getPath("userData"), safeStorage, url => shell.openExternal(url), confirmAgent);
    handle("answerInteraction", interactions.answer.bind(interactions));
    handle("mcpAccounts", mcp.accounts.bind(mcp));
    handle("localMcpServers", () => new ExtensionStore(app.getPath("userData")).localServers());
    handle("approvalGrants", () => grants.list());
    handle("revokeApproval", (id?: string) => grants.revoke(typeof id === "string" ? id : undefined));
    handle("sandboxKeys", sandboxKeySettings(app.getPath("userData"), safeStorage));
    const analysis = { folder: app.getPath("userData"), vault: safeStorage, confirm: confirmAgent };
    handle("sandboxSample", async (provider: string) => {
      const tools = analysisTools({ ...analysis, agent: "Martyn" });
      return tools?.call("sandbox_statistics", { provider, values: [2, 4, 6] }) ?? "Save a supported provider key first.";
    });
    // Shows on screen, and in the main window, when a reply sees or controls the desktop.
    const overlay = createControlOverlay(activity => {
      if (win && !win.isDestroyed()) win.webContents.send("nullwright:agentActivity", activity);
    });
    const desktopBinary = desktopExecutable(dist);
    // Watches URLs, repositories and folders, and wakes the chat that asked when one changes.
    const monitors = new Monitors(app.getPath("userData"), {
      changed: list => { if (win && !win.isDestroyed()) win.webContents.send("nullwright:monitors", list); },
      wake: wake => {
        if (win && !win.isDestroyed()) win.webContents.send("nullwright:monitorWake", wake);
        if (!Notification.isSupported()) return;
        const note = new Notification({ title: "Monitor: " + wake.label, body: "It changed. Nullwright is starting a reply in its chat." });
        note.on("click", () => { if (win && !win.isDestroyed()) { win.restore(); win.show(); win.focus(); } });
        note.show();
      },
    });
    void monitors.start();
    app.on("before-quit", () => monitors.stop());
    handle("monitors", () => monitors.list());
    handle("checkMonitor", (id: string) => monitors.check(String(id)));
    handle("pauseMonitor", (id: string, paused: boolean) => monitors.pause(String(id), paused === true));
    handle("deleteMonitor", (id: string) => monitors.remove(String(id)));
    // Set up by the user in Settings, so no approval dialog. Changes reply in a chat of its own.
    handle("createMonitor", async (input: unknown) => {
      const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
      await monitors.create({
        kind: value.kind as "url", target: String(value.target ?? ""), instruction: String(value.instruction ?? ""),
        ...typeof value.intervalMinutes === "number" && { intervalMinutes: value.intervalMinutes },
        ...typeof value.label === "string" && { label: value.label },
        origin: "chat:" + randomUUID(),
      });
      return monitors.list();
    });
    handle("monitorWakes", () => monitors.wakes());
    handle("finishMonitorWake", (id: string, issue?: string) =>
      monitors.finishWake(String(id), typeof issue === "string" && issue ? issue : undefined));
    // Findings: scans of repositories, web apps and folders, their findings and proposed fixes.
    const security = new SecurityCenter(app.getPath("userData"), {
      changed: state => { if (win && !win.isDestroyed()) win.webContents.send("nullwright:security", state); },
      run: run => { if (win && !win.isDestroyed()) win.webContents.send("nullwright:securityRun", run); },
    });
    void security.start();
    // Lean 4 checks of findings, in a local offline container; the image is built on first use.
    const lean = new LeanRunner(join(app.getPath("userData"), "lean-image"), desktopHost);
    app.on("before-quit", () => security.stop());
    const text = (value: unknown, limit = 4096) => typeof value === "string" ? value.slice(0, limit) : "";
    handle("security", () => security.state());
    handle("addSecurityTarget", (input: unknown) => {
      const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
      return security.addTarget({ kind: value.kind as "url", target: text(value.target), label: text(value.label, 200), ref: text(value.ref, 200) });
    });
    handle("removeSecurityTarget", (id: unknown) => security.removeTarget(text(id)));
    handle("chooseSecurityFolder", async () => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return undefined;
      const picked = await dialog.showOpenDialog(owner, { title: "Choose a folder to scan", buttonLabel: "Choose", properties: ["openDirectory"] });
      return picked.canceled || owner !== win ? undefined : picked.filePaths[0];
    });
    // Started by the user on the Findings page, so no approval dialog.
    handle("startSecurityScan", (input: unknown) => {
      const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
      return security.startScan({
        targetId: text(value.targetId), modelId: text(value.modelId), model: text(value.model, 200) || "Model",
        paths: Array.isArray(value.paths) ? value.paths.map(p => text(p, 1024)).filter(Boolean) : [],
        trigger: "on demand", initiatedBy: "You",
      });
    });
    handle("cancelSecurityScan", (id: unknown) => security.cancelScan(text(id)));
    handle("updateFinding", async (id: unknown, change: unknown) => {
      const value = (change && typeof change === "object" ? change : {}) as Record<string, unknown>;
      await security.updateFinding(text(id), {
        ...typeof value.status === "string" && { status: value.status as "new" },
        ...(value.owner === "you" || value.owner === "unassigned") && { owner: value.owner },
        note: text(value.note, 2000),
      });
    });
    handle("generateFix", (input: unknown) => {
      const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
      return security.createFix({ findingId: text(value.findingId), modelId: text(value.modelId), model: text(value.model, 200) || "Model" });
    });
    // Writes into the user's folder: confirmed here, in the main process, not only in the page.
    handle("applyFix", async (id: unknown) => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return;
      const fix = security.fix(text(id));
      const target = security.target(fix.targetId);
      const result = await dialog.showMessageBox(owner, {
        type: "warning", message: "Apply this fix to " + target.label + "?",
        detail: "Nullwright will change " + (fix.files?.length ?? 0) + " file" + (fix.files?.length === 1 ? "" : "s") + " in " + target.target + ":\n" +
          (fix.files ?? []).slice(0, 12).join("\n") + "\n\nCommit or back up your work first; this can't be undone from Nullwright.",
        buttons: ["Cancel", "Apply fix"], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (result.response !== 1 || owner !== win || owner.isDestroyed()) return;
      await security.applyFix(fix.id);
    });
    handle("discardFix", (id: unknown) => security.discardFix(text(id)));
    handle("saveFixPatch", async (id: unknown) => {
      const owner = win;
      const fix = security.fix(text(id));
      if (!owner || owner.isDestroyed() || !fix.patch) return false;
      const picked = await dialog.showSaveDialog(owner, {
        title: "Save patch", defaultPath: join(app.getPath("downloads"), "fix-" + fix.id.slice(0, 8) + ".patch"),
        filters: [{ name: "Patch", extensions: ["patch", "diff"] }],
      });
      if (picked.canceled || !picked.filePath || owner !== win) return false;
      await writeFile(picked.filePath, fix.patch);
      return true;
    });
    handle("importFindings", async (targetId: unknown) => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return undefined;
      const target = security.target(text(targetId));
      const picked = await dialog.showOpenDialog(owner, {
        title: "Import findings into " + target.label, buttonLabel: "Import", properties: ["openFile"],
        filters: [{ name: "SARIF or JSON", extensions: ["sarif", "json"] }],
      });
      const path = picked.filePaths[0];
      if (picked.canceled || !path || owner !== win) return undefined;
      if ((await stat(path)).size > 20 * 1024 * 1024) throw new Error("That file is over 20 MB. Split it or export fewer results.");
      const imported = parseFindingsFile(await readFile(path, "utf8"));
      const result = await security.importFindings(target.id, basename(path), imported);
      return { added: result.added, merged: result.merged, scanId: result.scan.id };
    });
    handle("exportFindings", async (ids: unknown, format: unknown) => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return false;
      const kind = format === "json" ? "json" : "csv";
      const wanted = new Set(Array.isArray(ids) ? ids.map(id => text(id, 100)) : []);
      const state = await security.state();
      const chosen = state.findings.filter(f => wanted.has(f.id));
      if (!chosen.length) throw new Error("Choose at least one finding to export.");
      const picked = await dialog.showSaveDialog(owner, {
        title: "Export findings", defaultPath: join(app.getPath("downloads"), "findings." + kind),
        filters: [kind === "json" ? { name: "JSON", extensions: ["json"] } : { name: "CSV", extensions: ["csv"] }],
      });
      if (picked.canceled || !picked.filePath || owner !== win) return false;
      const targetName = (id: string) => state.targets.find(t => t.id === id)?.label ?? "Removed target";
      const body = kind === "json"
        ? JSON.stringify({ tool: "Nullwright", exportedAt: new Date().toISOString(), findings: chosen.map(f => ({
          id: f.id, title: f.title, severity: f.severity, confidence: f.confidence, status: f.status, owner: f.owner, target: targetName(f.targetId),
          description: f.description, analysis: f.analysis, evidence: f.evidence, recommendation: f.recommendation, category: f.category,
          locations: f.locations, detectedAt: new Date(f.detectedAt).toISOString(),
        })) }, null, 2) + "\n"
        : findingsCsv(chosen.map(f => ({
          id: f.id, title: f.title, severity: f.severity, status: f.status, owner: f.owner, target: targetName(f.targetId),
          location: f.locations[0] ? f.locations[0].path + (f.locations[0].startLine ? ":" + f.locations[0].startLine : "") : "",
          category: f.category ?? "", detected: new Date(f.detectedAt).toISOString(),
        })));
      await writeFile(picked.filePath, body);
      return true;
    });
    handle("securityRuns", () => security.pendingRuns());
    handle("startedSecurityRun", (id: unknown) => security.startedRun(text(id)));
    handle("endedSecurityRun", (id: unknown, outcome: unknown) => {
      const value = (outcome && typeof outcome === "object" ? outcome : {}) as Record<string, unknown>;
      return security.endedRun(text(id), { ok: value.ok === true, detail: text(value.detail, 500) });
    });
    const folders = chatFolders(app.getPath("userData"), async () => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return;
      const disclosure = "Agents in this chat can read files in this folder and run read-only commands in it without asking. " +
        "Edits and other commands ask first, as set by the chat's mode. Anything outside it always asks.";
      const result = await dialog.showOpenDialog(owner, {
        title: "Choose a folder", properties: ["openDirectory"], buttonLabel: "Choose folder", message: disclosure,
      });
      if (result.canceled || owner !== win || owner.isDestroyed()) return;
      // Only macOS shows the chooser's message, so elsewhere the user agrees to it here.
      if (process.platform !== "darwin") {
        const { response } = await dialog.showMessageBox(owner, {
          type: "question", message: "Let agents work in " + result.filePaths[0] + "?", detail: disclosure,
          buttons: ["Cancel", "Let agents work here"], defaultId: 1, cancelId: 0, noLink: true,
        });
        if (response !== 1 || owner !== win || owner.isDestroyed()) return;
      }
      return result.filePaths[0];
    });
    // Requests waiting for the user to send them, when request preview is on.
    const previews = new Map<string, (send: boolean) => void>();
    const profile = app.getPath("userData");
    let tuning: GlimmerTuning | undefined;
    if (process.platform === "darwin" && ["env/bin/python", "current.json"].some(name => existsSync(join(profile, "glimmer-tuning", name)))) {
      try {
        tuning = new GlimmerTuning(profile, join(dist, "training"), {
          idle: () => powerMonitor.getSystemIdleTime(),
          busy: () => store.busyForTraining,
          release: () => store.localModels.releaseIdleMuse(),
          rewarm: () => { void store.startLocalModel("local:muse:glimmer_1_5").catch(() => {}); },
        });
      } catch { console.warn("Cannot read Glimmer tuning state. Using original weights."); }
    }
    const memory = new LocalLearning(profile, undefined, tuning);
    app.on("before-quit", () => { void memory.close(); });
    handle("learning", (action?: LearningAction) => memory.action(action, async () => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return;
      const picked = await dialog.showOpenDialog(owner, {
        title: "Obsidian findings for Glimmer", properties: ["openDirectory"], buttonLabel: "Use this folder",
        message: "Read local Markdown findings for Glimmer replies. Original notes are left untouched.",
      });
      if (!picked.canceled && win === owner && !owner.isDestroyed()) return picked.filePaths[0];
    }));
    handle("learn", (task: LearningTask) => memory.learn(task));
    handle("forgetLearningThread", (id: string) => memory.forgetThread(id));
    const store = new Providers(app.getPath("userData"), safeStorage,
      // Unpackaged builds only. Release builds never read developer keys.
      app.isPackaged ? {} : {
        ...process.env.HINOKI_API_KEY && { hinoki: process.env.HINOKI_API_KEY },
        ...process.env.NOTHOLY_API_KEY && { notholy: process.env.NOTHOLY_API_KEY },
      },
      async (agent, _signal, stopReply, requestId) => combine([
        monitorTools({ monitors, confirm: confirmAgent, agent, origin: requestId }),
        securityTools({ center: security, confirm: confirmAgent, agent }),
        leanTools({ runner: lean, center: security, confirm: confirmAgent, agent }),
        sandboxTools({ folder: app.getPath("userData"), vault: safeStorage, confirm: confirmAgent, agent }),
        await desktopTools({ executable: desktopBinary, confirm: confirmAgent, agent, monitor: overlay.monitor, stopReply }),
        // Created below; a chat cannot start before the window, so it exists by then.
        await artexAgentTools(artex),
      ]), {
        async extensions(scope, signal) {
          return extensionTools(app.getPath("userData"), await agents.library(scope), confirmAgent, signal, mcp);
        },
        // Files and a shell in the chat's own folder.
        async localTools(scope, agent, tainted, sandboxes, mode, taint) {
          const root = await folders.path(scope);
          if (!root) return;
          // "Allow edits this session" lasts for the folder until Martyn quits.
          let session = folderSessions.get(root);
          if (!session) folderSessions.set(root, session = { edits: false });
          return localTools({ root, confirm: confirmAgent, agent, tainted, taint, sandboxes, mode, session, privateDirs: [app.getPath("userData")],
            granted: id => grants.allows({ message: "", detail: "", label: "", scope: { id, title: "" } }) });
        },
        // NotHoly's port scan, file analysis and skill run ask before every call.
        confirm: confirmAgent,
        // Request preview: the window shows the request and answers whether to send it. No window, or a stopped reply, means no.
        previewRequest: (preview, signal) => new Promise<boolean>(resolve => {
          const owner = win;
          if (!owner || owner.isDestroyed() || signal.aborted) { resolve(false); return; }
          const done = (send: boolean) => {
            previews.delete(preview.id);
            signal.removeEventListener("abort", stopped);
            owner.removeListener("closed", closed);
            if (!owner.isDestroyed()) {
              owner.webContents.removeListener("did-navigate", closed);
              owner.webContents.removeListener("render-process-gone", closed);
            }
            if (!owner.isDestroyed()) owner.webContents.send("nullwright:requestPreviewDone", preview.id);
            resolve(send);
          };
          const stopped = () => done(false), closed = () => done(false);
          signal.addEventListener("abort", stopped, { once: true });
          owner.once("closed", closed);
          // A reloaded or crashed page has lost its dialog, so nobody could answer it.
          owner.webContents.once("did-navigate", closed);
          owner.webContents.once("render-process-gone", closed);
          previews.set(preview.id, done);
          owner.webContents.send("nullwright:requestPreview", preview);
        }),
        async pickFile() {
          const owner = win;
          if (!owner || owner.isDestroyed()) return undefined;
          const picked = await dialog.showOpenDialog(owner, {
            title: "Choose a file for NotHoly to analyze", buttonLabel: "Choose", properties: ["openFile"],
            message: "The model asked NotHoly to analyze a file. You confirm the upload next.",
          });
          return picked.canceled || owner !== win ? undefined : picked.filePaths[0];
        },
      }, { activatedKinds, openLocalGlimmer, folder: folders.path });
    store.localModels.tuning = tuning;
    const obliterations = new Obliterations({
      folder: app.getPath("userData"),
      emit: run => { if (win && !win.isDestroyed()) win.webContents.send("nullwright:obliteration", run); },
      token: () => store.huggingfaceToken(),
    });
    const askArtex = async (message: string, detail: string, label: string) => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return false;
      const result = await dialog.showMessageBox(owner, {
        type: "warning", message, detail, buttons: ["Cancel", label], defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1 && owner === win && !owner.isDestroyed();
    };
    const artexServer = new ArtexServer(app.getPath("userData"), safeStorage);
    const artex = new Artex(app.getPath("userData"), safeStorage, askArtex, url => shell.openExternal(url), () => artexServer.managed);
    const signInLocal = (password: string) => artex.connect(artexLocalUrl, { username: artexAdmin, password });
    handle("artexStatus", () => artex.status());
    handle("artexConnect", (url: string, credentials: ArtexSignIn) => artex.connect(url, credentials));
    handle("artexDisconnect", () => artex.disconnect());
    handle("artexTasks", () => artex.tasks());
    handle("artexFindings", (taskId?: string) => artex.findings(taskId));
    handle("artexReport", (taskId: string) => artex.report(taskId));
    handle("artexCreateTask", (draft: ArtexTaskDraft) => artex.createTask(draft));
    handle("artexRetest", (findingId: string, notes?: string) => artex.retest(findingId, notes));
    handle("artexCoverage", (taskId: string) => artex.coverage(taskId));
    handle("artexSurface", (taskId: string) => artex.surface(taskId));
    handle("artexExploration", (taskId: string) => artex.exploration(taskId));
    handle("artexOpen", () => artex.open());
    handle("artexSetup", async () => {
      if (artexServer.state().state === "running") return artexServer.state();
      const agreed = await askArtex("Set up ARTEX on this computer?",
        "Nullwright will download ARTEX " + artexRelease.version + " (BaaRai, AGPL-3.0) and run it in Docker:\n\n" +
        "• Its Docker images come from GitHub Container Registry: a few GB the first time.\n" +
        "• Docker Desktop is started if it is not running, and ARTEX keeps running in it until you stop it.\n" +
        "• The server listens only on this computer, at " + artexLocalUrl + ".\n" +
        "• Its account password is generated and kept in Nullwright's secure storage.\n\n" +
        "ARTEX runs real security tools. Only test systems you own or are authorized to test.", "Set up");
      return agreed ? artexServer.start(signInLocal) : artexServer.state();
    });
    handle("artexSetupState", () => artexServer.state());
    handle("artexServer", async (action: "start" | "stop" | "docker") => {
      if (action === "docker") { await shell.openExternal("https://www.docker.com/products/docker-desktop/"); return artex.status(); }
      if (action === "stop") { await artexServer.stop(); return artex.status(); }
      if (action !== "start") throw new Error("Unknown ARTEX server action.");
      await artexServer.resume();
      const status = await artex.status();
      const password = artexServer.adminPassword();
      return !status.signedIn && password ? signInLocal(password) : status;
    });
    handle("artexModel", () => artex.model());
    handle("artexSetModel", (draft: ArtexModelDraft) => artex.setModel(draft));
    handle("stopAgentControl", () => overlay.stop());
    handle("agentActivity", () => overlay.current());
    app.on("before-quit", () => { obliterations.stopAll(); overlay.dispose(); });
    // Shells for the side panel's Terminal tab. A reload of the window ends them, as closing a terminal app would.
    const terminals = new Terminals(event => { if (win && !win.isDestroyed()) win.webContents.send("nullwright:terminal", event); });
    app.on("before-quit", () => terminals.stopAll());
    win?.webContents.on("did-start-loading", () => terminals.stopAll());
    handle("terminalStart", (cols: unknown, rows: unknown) => terminals.start(cols, rows));
    handle("terminalWrite", (id: unknown, data: unknown) => terminals.write(id, data));
    handle("terminalResize", (id: unknown, cols: unknown, rows: unknown) => terminals.resize(id, cols, rows));
    handle("terminalStop", (id: unknown) => terminals.stop(id));
    handle("obliterations", () => obliterations.list());
    handle("obliterate", (repo: string) => obliterations.start(repo));
    handle("cancelObliteration", (repo: string) => obliterations.cancel(repo));
    const data = app.getPath("userData");
    const hubModels = new HubModels(join(data, "gguf"), () => localSystem(data), () => store.huggingfaceToken(),
      () => store.localModels.hasLlamaServer());
    handle("inspectHubModel", (repo: string) => hubModels.inspect(repo));
    handle("searchHubModels", (input: HubSearch) => hubModels.search(input));
    handle("cancelHubSearch", () => hubModels.cancelSearch());
    handle("installHubModel", async (request: HubInstall) => {
      await hubModels.install(request, progress => {
        if (win && !win.isDestroyed()) win.webContents.send("nullwright:hubProgress", progress);
      });
      return store.refresh("local");
    });
    handle("cancelHubInstall", () => hubModels.cancel());
    handle("openEndpointSetup", (input: string) => {
      const id = hubRepo(input);
      if (!id) throw new Error("Choose a Hugging Face repository.");
      return shell.openExternal("https://endpoints.huggingface.co/new?repository=" + encodeURIComponent(id));
    });
    const agents = new AgentRuntime(app.getPath("userData"), folders.path, confirmAgent, request => store.agentModel(request),
      app.isPackaged ? undefined : join(dist, "..", "..", "agent-assets"), mcp);
    const night = new AgentService(app.getPath("userData"), folders, () => store.nightModels());
    const requireAgents = () => {
      if (store.chatSettings.get().privateMode) throw new Error("Turn off Private mode before starting an agent.");
    };
    handle("agentNight", (scope: string, thread: string, action?: NightAction) => {
      if (action && !["cancel", "remove", "disable"].includes(action.type)) requireAgents();
      return night.state(scope, thread, action);
    });
    reviewSessions = agents.reviews;
    handle("agentReview", (id: string, event: ReviewEvent) => {
      if (store.chatSettings.get().privateMode && event?.type === "start") return false;
      return agents.reviews.record(id, event);
    });
    handle("agentState", async (scope: string, thread: string, action?: AgentAction) => {
      if (action) requireAgents();
      const active = night.active(thread);
      if (active && action) throw new Error("Wait for the background job or cancel it in Overnight.");
      const state = await agents.state(scope, thread, action);
      const run = state.runs.find(row => row.id === active && row.status === "interrupted");
      if (run) run.status = "running";
      return state;
    });
    handle("agentForget", async (thread: string | string[], stage?: "schedule") => {
      night.forget(thread, stage === "schedule");
      if (stage !== "schedule" && typeof thread === "string") await agents.forget(thread);
    });
    handle("agentLibrary", async (scope: string, source?: LibrarySource, plugin?: string) => {
      if (source) requireAgents();
      const library = await agents.library(scope);
      return source ? library.install(source, plugin) : library.list();
    });
    handle("agentRead", async (scope: string, id: string, reference?: string) => (await agents.library(scope)).read(id, reference));
    app.on("before-quit", () => { hubModels.cancelSearch(); hubModels.cancel(); mcp.cancel(); interactions.cancel(); agents.shutdown(); store.stopAll(); store.localModels.stopStarted(); });
    handle("dictationLanguages", dictation.languages);
    handle("transcribeAudio", dictation.transcribe);
    handle("cancelDictation", dictation.cancel);
    handle("chatFolder", folders.folder);
    handle("branchFiles", folders.files);
    handle("branchCommits", folders.commits);
    handle("branchFile", folders.file);
    handle("findSkill", findSkill);
    handle("sponsoredModels", sponsoredModels);
    handle("benchmarkRanks", benchmarkRanks);
    handle("benchmarkDetails", benchmarkDetails);
    handle("openBenchmark", (url: string) => {
      if (typeof url !== "string" || !/^https:\/\/benchlm\.ai\/(models\/[a-z0-9-]+(#[a-z0-9-]+)?|benchmarks\/bug-hunt-bench|api\/data\/benchmarks\?model=[a-z0-9-]+|terms)?$/.test(url) &&
          url !== "https://creativecommons.org/licenses/by-nc/4.0/") throw new Error("Unknown benchmark source.");
      return shell.openExternal(url);
    });
    handle("modelCatalog", store.modelCatalog.bind(store));
    handle("hfRecipes", hfRecipes);
    handle("hfDeployments", (action?: HFAction) => store.hfDeployments(action, async (message, detail, label) => {
      const owner = win;
      if (!owner || owner.isDestroyed()) return false;
      const result = await dialog.showMessageBox(owner, {
        type: "warning", message, detail, buttons: ["Cancel", label], defaultId: 0, cancelId: 0,
        noLink: true,
      });
      return result.response === 1 && owner === win && !owner.isDestroyed();
    }));
    handle("renderChart", renderChart);
    handle("literature", literature);
    handle("importVault", (repo?: string) => importVault(repo));
    handle("pullRequest", pullRequest);
    handle("pullChanges", pullChanges);
    // User-facing launcher only. The renderer cannot supply arguments, a path or a command.
    handle("openTerminal", async () => {
      if (process.platform === "darwin") {
        const error = await shell.openPath("/System/Applications/Utilities/Terminal.app");
        if (error) throw new Error(error);
        return;
      }
      const candidates = process.platform === "win32" ? [
        join(app.getPath("home"), "AppData", "Local", "Microsoft", "WindowsApps", "wt.exe"),
        join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe"),
      ]
        : ["/usr/bin/x-terminal-emulator", "/usr/bin/gnome-terminal", "/usr/bin/konsole", "/usr/bin/xterm"];
      for (const file of candidates) {
        const opened = await new Promise<boolean>(resolve => {
          const child = spawn(file, [], { detached: true, stdio: "ignore", cwd: app.getPath("home") });
          child.once("error", () => resolve(false));
          child.once("spawn", () => { child.unref(); resolve(true); });
        });
        if (opened) return;
      }
      throw new Error("No supported terminal was found.");
    });
    handle("openPullRequest", (url: string) => shell.openExternal(pullRequestURL(url).url));
    handle("listResources", (endpoint: string) => listResources(endpoint, mcp));
    handle("readResource", (endpoint: string, uri: string) => readResource(endpoint, uri, mcp));
    handle("viewer", viewer.dispatch);
    handle("panelWindow", (id: string, action: "focus" | "release") => panels?.control(id, action));
    handle("exportArtifact", (title: string, content: string, format: string) => exportArtifact(win, title, content, format));
    handle("glass", (dark: boolean) => {
      if (!win || process.platform !== "darwin") return false;
      const enabled = dark === true && !nativeTheme.prefersReducedTransparency;
      win.setVibrancy(enabled ? "sidebar" : null);
      // The renderer supplies the opaque background for light and reduced-transparency modes.
      return enabled;
    });
    login = providerLogin(store, url => shell.openExternal(url),
      code => win?.webContents.send("nullwright:deviceCode", code));
    handle("signIn", login.signIn);
    handle("reopenClaude", login.reopenClaude);
    handle("projectNotification", (coordinator: boolean, attention: boolean) => {
      if (typeof coordinator !== "boolean" || typeof attention !== "boolean" || !win ||
          win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
      // Keep project names, prompts and answers off the lock screen.
      const note = new Notification({
        title: coordinator ? "Martyn · Project coordinator" : "Martyn · Project thread",
        body: attention ? "A conversation needs your attention." : "A reply is ready.",
      });
      note.on("click", () => { if (win && !win.isDestroyed()) { win.restore(); win.show(); win.focus(); } });
      note.show();
    });
    handle("cancelSignIn", login.cancel);
    app.on("before-quit", () => login.cancel());
    handle("connections", () => Promise.all([store.refresh("claude"), store.refresh("codex"), store.refresh("local"),
      ...[...store.customAccounts(), ...clouds].map(id => store.refresh(id)), store.refresh(managedGlimmer)]));
    handle("refresh", store.refresh.bind(store));
    handle("startLocalModel", store.startLocalModel.bind(store));
    handle("testLocalModel", store.testLocalModel.bind(store));
    handle("cancelLocalTest", (id: string) => store.cancelLocalTest(id));
    handle("chatSettings", () => store.chatSettings.get());
    handle("setChatSettings", async (change: unknown) => {
      const next = await store.chatSettings.set(change);
      if (win && !win.isDestroyed()) win.webContents.send("nullwright:chatSettings", next);
      return next;
    });
    handle("answerRequestPreview", (id: string, send: boolean) => {
      if (typeof id !== "string" || typeof send !== "boolean") throw new Error("Invalid answer.");
      previews.get(id)?.(send);
    });
    handle("localSystem", () => localSystem());
    handle("localBenchmarks", localBenchmarks);
    handle("openLocalLink", (url: string) => {
      if (!localLink(url)) throw new Error("Unknown model source.");
      return shell.openExternal(url);
    });
    handle("configure", store.configure.bind(store));
    handle("disconnect", store.disconnect.bind(store));
    // The workspace owns project history. Correlate concurrent calls independently and
    // discard late results from cancelled requests or a previous page.
    const projectCalls = new Map<string, (value?: unknown) => void>();
    handle("projectResult", (token: string, value: unknown) => projectCalls.get(token)?.(value));
    handle("chat", async (id: string, model: string, messages: ChatLine[], notes: string, effort?: string, preview?: boolean,
      meter?: boolean, mode?: "journal", scope?: string, permission?: Mode, thread?: string, activity?: boolean,
      recall?: boolean, options?: AgentOptions, cleanSlate?: boolean,
      channel?: Pick<ProjectRun, "context" | "coordinator" | "hasFiles" | "autoMemory"> & { steps: boolean }) => {
      const owner = win;
      const page = projectPage.signal;
      const emit = (name: string, value: unknown) => {
        if (page.aborted || !owner || owner !== win || owner.isDestroyed() || owner.webContents.getURL() !== rendererURL) return false;
        owner.webContents.send("nullwright:" + name, id, value);
        return true;
      };
      const project: ProjectRun | undefined = channel && !cleanSlate ? {
        context: channel.context, coordinator: channel.coordinator, hasFiles: channel.hasFiles !== false,
        autoMemory: channel.autoMemory === true,
        call: (name, args, signal) => new Promise<string>((resolve, reject) => {
          const token = randomUUID();
          const lifetime = AbortSignal.any([signal, page]);
          const cancel = () => complete();
          const complete = (value?: unknown) => {
            projectCalls.delete(token);
            lifetime.removeEventListener("abort", cancel);
            if (typeof value === "string") resolve(value);
            else reject(new Error("Project operation interrupted."));
          };
          if (lifetime.aborted) return cancel();
          projectCalls.set(token, complete);
          lifetime.addEventListener("abort", cancel, { once: true });
          try { if (!emit("projectTool", { token, name, args })) cancel(); }
          catch { cancel(); }
        }),
      } : undefined;
      if (project && !activity && channel?.steps === true) project.activity = (...event) => emit("projectActivity", event);
      if (cleanSlate && options) throw new Error("Agent runs need project memory.");
      let sources: string[] | undefined;
      const run = () => store.chat(id, model, messages, notes, effort,
        preview === true ? delta => emit("replyText", delta) : undefined,
        meter === true ? entry => emit("replyCost", entry) : undefined, mode, scope, permission, thread,
        activity === true ? event => emit("replyActivity", event) : undefined,
        recall === true && !options ? { memory, used: labels => { sources = labels; } } : undefined,
        options && { runtime: agents, options }, cleanSlate === true ? undefined : agents, project);
      const answer = activity === true && thread && scope && !mode
        ? await interactions.run(id, event => emit("replyActivity", event), run) : await run();
      return sources ? { answer, sources } : answer;
    });
    handle("stop", (id: string) => { if (typeof id === "string") { interactions.cancel(id); store.stop(id); } });
    handle("toolProgress", (requestId: string, model: string) => store.checkpoints.count(requestId, model));
    handle("proofread", store.proofread.bind(store));
    handle("export", async (filename: string, content: string) => {
      if (!win || typeof content !== "string" || !/^REPORT-(cantina|immunefi)\.md$/.test(filename)) throw new Error("Invalid report.");
      const file = await dialog.showSaveDialog(win, {
        defaultPath: basename(filename), filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (file.canceled || !file.filePath) return false;
      await writeFile(file.filePath, content, { mode: 0o600 });
      return true;
    });
    app.on("activate", open);
    app.on("second-instance", open);
    open();
  }).catch(error => {
    dialog.showErrorBox("Could not open Martyn", error instanceof Error ? error.message : "Startup failed.");
    app.quit();
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
