import { workerPath } from "./workerPath.js";
import { execFile } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { z } from "zod";
import { automaticExecuTorch, automaticGlimmer, nightModes, type NightState } from "../../shared/agentNight.js";
import { digest, isId, redact } from "./agentJournal.js";
import { AgentLearning } from "./agentLearning.js";
import { NightQueue, type NightModel } from "./agentQueue.js";
import { activation, activatedKinds } from "./glimmerActivation.js";
import { trainerConfig } from "./agentTrainer.js";
import { vmStatus } from "./agentVM.js";
import type { chatFolders } from "./chatFolder.js";

const plan = z.object({
  mode: z.enum(nightModes).default("freehand"),
  model: z.string().min(1).max(1024),
  task: z.string().trim().min(1).max(8000), verifier: z.string().trim().min(1).max(2000),
  sandbox: z.enum(["vm", "docker"]), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  train: z.boolean(), codingEval: z.boolean().default(false),
}).strict();
const action = z.union([
  z.object({ type: z.enum(["schedule", "once"]), plan }).strict(),
  z.object({ type: z.enum(["remove", "enable", "disable"]) }).strict(),
  z.object({ type: z.literal("resume"), id: z.string().refine(isId), model: z.string().min(1).max(1024).optional() }).strict(),
  z.object({ type: z.literal("cancel"), id: z.string().refine(isId) }).strict(),
]);
const xml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const launch = (...args: string[]) => promisify(execFile)("/bin/launchctl", args, { timeout: 15000 });
const present = (path: string) => access(path).then(() => true, () => false);

export class AgentService {
  private readonly domain = "gui/" + process.getuid?.();
  private readonly label: string;
  private readonly plist: string;
  private _queue?: NightQueue;
  private get queue() { return this._queue ??= new NightQueue(this.home); }
  constructor(private home: string, private folders: ReturnType<typeof chatFolders>, private models: () => NightModel[]) {
    this.label = "com.martyn.agents." + digest(home).slice(0, 16);
    this.plist = join(homedir(), "Library", "LaunchAgents", this.label + ".plist");
  }

  private definition() {
    // Preserve host-selected runtime paths only. Never copy the app environment or provider keys.
    const paths = ["MARTYN_TRAINER_MODEL", "MARTYN_TRAINER_PYTHON", "MARTYN_TRAINER_LLAMA", "MARTYN_VM_HOME"];
    const env = paths.map(name => process.env[name] ? "<key>" + name + "</key><string>" + xml(process.env[name]!) + "</string>" : "").join("");
    const args = [process.execPath, workerPath("night.cjs"), this.home].map(arg => "<string>" + xml(arg) + "</string>");
    return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>${this.label}</string>
  <key>ProgramArguments</key><array>${args.join("")}</array>
  <key>EnvironmentVariables</key><dict><key>ELECTRON_RUN_AS_NODE</key><string>1</string>${env}</dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardErrorPath</key><string>${xml(join(this.home, ".ide-agent", "service.log"))}</string>
</dict></plist>\n`;
  }

  private async control(start: boolean) {
    if (process.platform !== "darwin") throw new Error("The login service currently requires macOS.");
    const service = this.domain + "/" + this.label;
    const loaded = await launch("print", service).then(() => true, () => false);
    if (!start) {
      if (loaded) await launch("bootout", service);
      await rm(this.plist, { force: true });
      this.queue.pulse(0);
      this.queue.recover();
      return;
    }
    if (loaded && this.queue.online()) return;
    const spec = this.definition();
    await mkdir(dirname(this.plist), { recursive: true });
    if (await present(this.plist) && await readFile(this.plist, "utf8") !== spec)
      throw new Error("Service paths changed. Disable this profile’s service and enable it again.");
    if (loaded) await launch("bootout", service);
    this.queue.pulse(0);
    if (!await present(this.plist)) await writeFile(this.plist, spec, { flag: "wx", mode: 0o600 });
    try {
      await launch("bootstrap", this.domain, this.plist);
      for (let i = 0; i < 80; i++) {
        if (this.queue.online()) return;
        await delay(150);
      }
      throw new Error("Service did not start. Check .ide-agent/service.log in the Martyn profile.");
    } catch (error) {
      await launch("bootout", service).catch(() => {});
      await rm(this.plist, { force: true });
      throw error;
    }
  }

  active(thread: string) { return this.queue.online() && this.queue.active(thread); }
  forget(thread: string | string[], scheduleOnly: boolean) {
    if (Array.isArray(thread) ? !scheduleOnly || !thread.every(isId) : !isId(thread)) throw new Error("Invalid chat.");
    this.queue.forget(thread, scheduleOnly);
  }

  async state(scope: string, thread: string, input?: unknown): Promise<NightState> {
    if (!isId(thread) || (scope !== "thread-" + thread && !/^project-[0-9a-f-]{36}$/.test(scope)))
      throw new Error("Select a valid chat.");
    const [vm, config] = await Promise.all([vmStatus(), trainerConfig()]);
    const models = this.models();
    const adapted = activatedKinds();
    if (config?.llama && await present(join(dirname(config.llama), "llama-server"))) {
      if (adapted.includes("executorch"))
        models.unshift({ id: automaticExecuTorch, account: "", model: "glimmer_1_5", url: "" });
      models.unshift({ id: automaticGlimmer, account: "", model: "glimmer", url: "" });
    }
    if (input !== undefined) {
      const parsed = action.safeParse(input);
      if (!parsed.success) throw new Error("Check your task, verifier, time and local model.");
      const request = parsed.data;
      switch (request.type) {
        case "enable": case "disable": await this.control(request.type === "enable"); break;
        case "resume": {
          if (!this.queue.online()) throw new Error("Enable the background service to resume.");
          const route = models.find(item => item.id === request.model);
          if (request.model && !route) throw new Error("Select a connected local model.");
          this.queue.resume(thread, request.id, route);
          break;
        }
        case "cancel": this.queue.cancel(thread, request.id); break;
        case "remove": this.queue.remove(thread); break;
        case "once": case "schedule": {
          const { plan } = request;
          if (!this.queue.online()) throw new Error("Start the background service first.");
          const grant = await this.folders.grant(scope);
          if (!grant) throw new Error("Choose a Git folder in the Project menu.");
          const route = models.find(item => item.id === plan.model);
          if (!route) throw new Error("Select a connected keyless local model.");
          if (plan.sandbox === "vm" && !vm.ready) throw new Error(vm.detail);
          if ([plan.task, plan.verifier].some(value => value.includes("\0") || redact(value) !== value))
            throw new Error("Remove credentials or invalid characters before scheduling.");
          if (plan.train && (plan.codingEval || adapted.length) && (!config?.llama || !vm.ready))
            throw new Error("The coding benchmark requires local Glimmer GGUF and the Linux VM pool.");
          const pins = await new AgentLearning(this.home, grant.path, thread).pins();
          if (plan.train && (!config || !pins.length)) throw new Error("Set up the trainer and pin an independent prompt in Learning.");
          const selected = config?.llama && (plan.train || route.id === automaticGlimmer || route.id === automaticExecuTorch)
            ? activation(config.identity) : undefined;
          this.queue.set({ scope, thread, root: grant.path, grant: grant.id, plan, route,
            ...(config && { trainer: config.identity }), ...(selected && { selection: selected.version }), benchmark: digest(pins) }, request.type === "once");
          break;
        }
      }
    }
    return { ...this.queue.status(thread), vm, localModels: models.map(item => item.id),
      adapted: adapted.length > 0, enabled: await present(this.plist), supported: process.platform === "darwin",
      ...(config && { trainer: basename(config.model) }) };
  }
}
