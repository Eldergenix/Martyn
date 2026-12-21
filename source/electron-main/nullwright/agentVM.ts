import { spawn, type ChildProcess } from "node:child_process";
import { localRuntimeRoot } from "./localRuntimeRoot.js";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { access, lstat, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { createServer, type Socket } from "node:net";
import { isAbsolute, join, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  hookRequest, maxSandboxArchive, openIsolatedSandbox,
  type AgentSandbox, type SandboxBackend, type SandboxResult,
} from "./agentSandbox.js";

const solvers = ["solver-1", "solver-2"], checks = ["check"];
const slots = [...solvers, ...checks];
const setup = "Run node scripts/setup-agent-vm.mjs in Martyn to prepare the local Linux VM pool.";
const validated = new Map<string, string>();

function home() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("The local VM pool requires Apple silicon macOS.");
  const override = process.env.MARTYN_VM_HOME;
  if (override) {
    if (!isAbsolute(override)) throw new Error("MARTYN_VM_HOME must be an absolute path.");
    return override;
  }
  const build = localRuntimeRoot();
  if (build) return join(build, "agent-vm");
  // Older developer bundles can live at a different depth.
  if (typeof __dirname === "string") {
    const dir = __dirname + sep, index = dir.lastIndexOf("/.build/");
    if (index >= 0) return join(dir.slice(0, index), ".build", "agent-vm");
  }
  if (process.versions.electron) throw new Error("Set MARTYN_VM_HOME to the prepared VM directory.");
  return join(process.cwd(), ".build", "agent-vm");
}

async function installation() {
  const directory = home();
  try {
    const manifest = JSON.parse(await readFile(join(directory, "vm.json"), "utf8"));
    if (manifest.version !== 1) throw new Error("Incompatible guest version.");
    await access(join(directory, "vfkit"), constants.X_OK);
    for (const file of ["vfkit", "kernel", "guest.iso", "empty.cpio"]) {
      const path = join(directory, file), stat = await lstat(path, { bigint: true });
      const expected = manifest.hashes[file];
      const signature = [stat.ino, stat.size, stat.ctimeNs, expected].join("-");
      if (validated.get(path) === signature) continue;
      if (!stat.isFile() || stat.size > 256n * 1024n * 1024n ||
          createHash("sha256").update(await readFile(path)).digest("hex") !== expected)
        throw new Error("Local VM file changed: " + file);
      validated.set(path, signature);
    }
  } catch (error) {
    throw new Error(setup + " " + (error instanceof Error ? error.message : ""));
  }
  return directory;
}

// macOS lockf takes an inherited descriptor. The shared open-file description
// stays locked until this lease closes, even across the app and daemon processes.
async function trySlot(directory: string, slot: string) {
  const file = await open(join(directory, slot + ".lock"), "a", 0o600);
  try {
    const child = spawn("/usr/bin/lockf", ["-s", "-t", "0", "3"], { stdio: ["ignore", "ignore", "ignore", file.fd] });
    const [code] = await once(child, "close");
    if (code === 0) return file;
    if (code !== 75) throw new Error("Could not lock the VM pool.");
  } catch (error) { await file.close(); throw error; }
  await file.close();
}

async function acquire(directory: string, check: boolean, signal: AbortSignal) {
  // A full solver pool must still allow a hook or pinned verifier to finish.
  const waiting = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]);
  while (true) {
    for (const slot of check ? checks : solvers) {
      waiting.throwIfAborted();
      const file = await trySlot(directory, slot);
      if (file) return file;
    }
    await delay(250, undefined, { signal: waiting });
  }
}

export async function vmStatus() {
  const capacity = slots.length;
  try {
    const directory = await installation();
    let busy = 0;
    for (const slot of slots) {
      const file = await trySlot(directory, slot);
      if (file) await file.close();
      else busy++;
    }
    return { ready: true, capacity, busy, detail: "Two offline Linux workers and one independent verification slot. BusyBox and Python 3.13." };
  } catch (error) {
    return { ready: false, capacity, busy: 0, detail: error instanceof Error ? error.message : setup };
  }
}

// One outstanding request per guest. The guest can only return bounded data on
// this channel. It cannot ask the host to run commands or access files.
async function receive(socket: Socket, limit: number, signal: AbortSignal) {
  async function read(size: number): Promise<Buffer> {
    const bytes = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      signal.throwIfAborted();
      // Consume partial frames before waiting. Reattaching a readable listener to
      // an already buffered fragment can starve the next socket read.
      const available = Math.min(socket.readableLength, size - offset);
      if (available) {
        offset += (socket.read(available) as Buffer).copy(bytes, offset);
        continue;
      }
      if (socket.destroyed || socket.readableEnded) throw new Error("Linux VM disconnected.");
      await once(socket, "readable", { signal });
    }
    return bytes;
  }
  const header = await read(5);
  const size = header.readUInt32BE(1);
  if (header[0] === 69 && size <= 1024) throw new Error("Linux VM: " + (await read(size)).toString());
  if (header[0] !== 82 || size > limit) throw new Error("Invalid or oversized Linux VM response.");
  return read(size);
}

async function boot(signal: AbortSignal, check: boolean) {
  const directory = await installation();
  const lease = await acquire(directory, check, signal);
  let temp: string | undefined, vm: ChildProcess | undefined, channel: Socket | undefined;
  let closing: Promise<void> | undefined;
  const stop = new AbortController();
  const life = AbortSignal.any([stop.signal, signal]);
  const server = createServer();
  const cancel = () => { void close(); };
  const close = () => closing ??= (async () => {
    life.removeEventListener("abort", cancel);
    stop.abort();
    channel?.destroy();
    if (server.listening) server.close();
    if (vm?.pid && vm.exitCode === null && vm.signalCode === null) {
      const ended = once(vm, "exit").catch(() => {});
      vm.kill("SIGKILL");
      await ended;
    }
    if (temp) await rm(temp, { force: true, recursive: true }).catch(() => {});
    await lease.close().catch(() => {});
  })();
  const failed = (error: Error) => stop.abort(error);
  server.on("error", failed);
  server.maxConnections = 1;
  try {
    const startup = AbortSignal.any([life, AbortSignal.timeout(20_000)]);
    temp = await mkdtemp("/tmp/martyn-vm-");
    const path = join(temp, "control");
    server.listen(path);
    await once(server, "listening", { signal: startup });
    let diagnostic = "";
    vm = spawn(join(directory, "vfkit"), [
      "--log-level", "error", "--cpus", "2", "--memory", "768",
      "--bootloader", 'linux,kernel=kernel,initrd=empty.cpio,cmdline="root=/dev/vda rootfstype=iso9660 ro rootwait init=/init panic=0"',
      "--device", "virtio-blk,path=guest.iso,readonly", "--device", "virtio-rng",
      "--device", "virtio-vsock,port=7373,socketURL=" + path + ",listen",
    ], { cwd: directory, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "ignore", "pipe"],
      timeout: 7_200_000, killSignal: "SIGKILL" });
    vm.stderr?.on("data", (part: Buffer) => { diagnostic = (diagnostic + part.toString()).slice(0, 600); });
    vm.on("error", failed);
    vm.once("exit", () => failed(new Error("Linux VM stopped. " + diagnostic)));
    const [socket] = await once(server, "connection", { signal: startup }) as [Socket];
    channel = socket;
    server.close();
    socket.on("error", failed);
    socket.once("close", () => failed(new Error("Linux VM disconnected.")));
    const id = (await receive(socket, 64, startup)).toString();
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid Linux VM boot ID.");
    // The accepted stream outlives its Unix socket path. Remove the directory
    // now so a terminated IDE cannot leave empty per-guest folders behind.
    await rm(temp, { recursive: true, force: true });
    temp = undefined;
    life.throwIfAborted();
    life.addEventListener("abort", cancel, { once: true });
    async function request(operation: string, input: Buffer | string, limit: number, turn: AbortSignal) {
      const active = AbortSignal.any([life, turn]);
      active.throwIfAborted();
      const length = Buffer.byteLength(input);
      if (length > maxSandboxArchive) throw new Error("Linux VM request exceeds the archive limit.");
      const header = Buffer.alloc(5);
      header.write(operation, 0, 1, "ascii");
      header.writeUInt32BE(length, 1);
      socket.write(header);
      if (length) socket.write(input);
      return receive(socket, limit, active);
    }
    async function execute(operation: "X" | "H", args: string[], turn: AbortSignal): Promise<SandboxResult> {
      const result = JSON.parse((await request(operation, JSON.stringify(args), 256 * 1024, turn)).toString());
      if (!Number.isInteger(result?.exitCode) || result.exitCode < 0 || result.exitCode > 255 ||
          typeof result.stdout !== "string" || typeof result.stderr !== "string" || typeof result.truncated !== "boolean" ||
          result.stdout.length > 16000 || result.stderr.length > 16000) throw new Error("Invalid Linux VM command result.");
      return result;
    }
    return { request, execute, close };
  } catch (error) {
    const reason = life.aborted ? life.reason : error;
    await close();
    throw reason;
  }
}

async function vmBackend(signal: AbortSignal, check: boolean): Promise<SandboxBackend> {
  const guest = await boot(signal, check);
  return {
    close: guest.close,
    instruction: "This offline Linux VM has BusyBox shell utilities and Python 3.13. Use the Python standard library.",
    async seed(data, turn) { await guest.request("S", data, 0, turn); },
    exportFiles: turn => guest.request("D", "", maxSandboxArchive, turn),
    execute(args, turn) {
      // The snapshot only contains text. BusyBox grep lacks GNU grep's -I option.
      if (args[0] === "grep" && args[1] === "-rnIF") args[1] = "-rnF";
      return guest.execute("X", args, turn);
    },
    repl: { language: "python", async run(code, turn) { return (await guest.request("P", code, 16000, turn)).toString(); } },
  };
}

export async function openAgentVM(root: string, signal: AbortSignal, image?: string,
  onVerify?: (command: string, result: SandboxResult) => void, check = false): Promise<AgentSandbox> {
  if (image && image !== "martyn-linux") throw new Error("Only the prepared martyn-linux VM image is available.");
  return openIsolatedSandbox(root, signal, () => vmBackend(signal, check), onVerify);
}

export async function runVMHook(command: string, input: unknown, signal: AbortSignal): Promise<SandboxResult> {
  const { script, data } = hookRequest(command, input);
  const guest = await boot(signal, true);
  try {
    return await guest.execute("H", [script, data], AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
  } finally { await guest.close(); }
}
