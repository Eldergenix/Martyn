import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SandSettingsStore } from "../../shared/node/settings/sand-settings-store.js";
import type { RecreateResult } from "./box-recreate-commands.js";
import type { SandRemoteHostConnector } from "./box-host-connector.js";
import type { GatewayConnection } from "./gateway-descriptor-cache.js";

export const LOCAL_DOCKER_BOX_IMAGE = "public.ecr.aws/k0i0n2g5/cursorenvironments/universal:sand-box-latest";
export const LOCAL_DOCKER_BOX_CONTAINER = "praxa-local-vm";
export const LOCAL_DOCKER_GATEWAY_URL = "http://127.0.0.1:1340";
export const LOCAL_DOCKER_OWNER_LABEL = "com.praxa.local-vm=1";
export const LOCAL_DOCKER_SCHEMA_VERSION = "7";
const READY_TIMEOUT_MS = 180_000;
const OPTIONAL_CREDENTIAL_TIMEOUT_MS = 3_000;

export interface LocalDockerStatus {
  readonly available: boolean;
  readonly running: boolean;
  readonly ready: boolean;
  readonly containerName: string;
  readonly image: string;
  readonly detail: string;
}

interface CommandResult { readonly ok: boolean; readonly output: string }
interface InferenceCredential { readonly accessToken: string; readonly backendUrl: string; readonly expiresAtMs: number }
interface LocalHostBundle {
  readonly path: string;
  readonly sha256: string;
  readonly runtimeSha256: string;
  readonly boxExecDaemonPath: string;
  readonly boxExecDaemonSha256: string;
  readonly workers: readonly { readonly path: string; readonly relative: string }[];
}

function runDocker(args: readonly string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn("docker", [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const append = (chunk: Buffer): void => { output += chunk.toString(); if (output.length > 200_000) output = output.slice(-200_000); };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.once("error", (error) => resolve({ ok: false, output: `${output}\n${error.message}`.trim() }));
    child.once("close", (code) => resolve({ ok: code === 0, output: output.trim() }));
  });
}

function credentialPath(settingsPath: string): string {
  return join(dirname(settingsPath), "local-docker-vm.json");
}

function inferenceCredentialPath(settingsPath: string): string {
  return join(dirname(settingsPath), "local-docker-credential", "inference.json");
}

async function persistInferenceCredential(settingsPath: string, credential: InferenceCredential): Promise<string> {
  const target = inferenceCredentialPath(settingsPath);
  const temporary = `${target}.${process.pid}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  await writeFile(temporary, `${JSON.stringify({ accessToken: credential.accessToken, expiresAtMs: credential.expiresAtMs })}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, target);
  await chmod(target, 0o600);
  return target;
}

async function readOrCreateToken(settingsPath: string): Promise<string> {
  const target = credentialPath(settingsPath);
  try {
    const parsed = JSON.parse(await readFile(target, "utf8")) as { token?: unknown };
    if (typeof parsed.token === "string" && parsed.token.length >= 32) return parsed.token;
  } catch {}
  const token = randomBytes(32).toString("hex");
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify({ schemaVersion: 1, token }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await chmod(target, 0o600);
  return token;
}

async function gatewayReady(token: string): Promise<boolean> {
  try {
    const response = await fetch(`${LOCAL_DOCKER_GATEWAY_URL}/health`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2_000),
    });
    return response.ok;
  } catch { return false; }
}

interface LocalDockerIdentity { readonly name: string; readonly labelPrefix: string }
const PRAXA_DOCKER_IDENTITY: LocalDockerIdentity = { name: LOCAL_DOCKER_BOX_CONTAINER, labelPrefix: "com.praxa.local-vm" };
const LEGACY_DOCKER_IDENTITY: LocalDockerIdentity = { name: "grok-bot-local-vm", labelPrefix: "com.grok-bot.local-vm" };
interface ContainerInspection {
  readonly identity: LocalDockerIdentity;
  readonly exists: boolean;
  readonly running: boolean;
  readonly owned: boolean;
  readonly image: string;
  readonly hostSha256: string;
  readonly runtimeSha256: string;
  readonly hasInferenceCredential: boolean;
  readonly schemaVersion: string;
  readonly hasExpectedVolumes: boolean;
}

function resolveLocalDockerIdentity(praxaExists: boolean, legacyExists: boolean, volumes: ReadonlySet<string>): LocalDockerIdentity {
  if (praxaExists && legacyExists) throw new Error("Both praxa-local-vm and grok-bot-local-vm exist. Choose the retained local computer explicitly before continuing; neither container has been changed.");
  if (praxaExists) return PRAXA_DOCKER_IDENTITY;
  if (legacyExists) return LEGACY_DOCKER_IDENTITY;
  const has = (identity: LocalDockerIdentity, suffix: string) => volumes.has(`${identity.name}-${suffix}`);
  const praxa = has(PRAXA_DOCKER_IDENTITY, "workspace") || has(PRAXA_DOCKER_IDENTITY, "data");
  const legacy = has(LEGACY_DOCKER_IDENTITY, "workspace") || has(LEGACY_DOCKER_IDENTITY, "data");
  if (praxa && legacy) throw new Error("Both Praxa and legacy local-computer volumes remain. Select the retained data explicitly before creating a container; no volumes have been changed.");
  const identity = legacy ? LEGACY_DOCKER_IDENTITY : PRAXA_DOCKER_IDENTITY;
  if ((praxa || legacy) && (!has(identity, "workspace") || !has(identity, "data"))) throw new Error(`The retained ${identity.name} volume pair is incomplete. Restore its missing volume before starting; refusing to create an empty replacement.`);
  return identity;
}

async function inspectNamedContainer(identity: LocalDockerIdentity): Promise<ContainerInspection> {
  const result = await runDocker(["container", "inspect", "--format", "{{json .}}", identity.name]);
  if (!result.ok) {
    if (!/no such (?:object|container)/i.test(result.output)) throw new Error(`Could not inspect local container ${identity.name}: ${result.output}`);
    return { identity, exists: false, running: false, owned: false, image: "", hostSha256: "", runtimeSha256: "", hasInferenceCredential: false, schemaVersion: "", hasExpectedVolumes: false };
  }
  try {
    const value = JSON.parse(result.output) as { State?: { Running?: unknown }; Config?: { Image?: unknown; Labels?: Record<string, unknown> }; Mounts?: readonly { Type?: unknown; Name?: unknown; Destination?: unknown }[] };
    const label = (name: string) => value.Config?.Labels?.[`${identity.labelPrefix}${name}`];
    const stringLabel = (name: string) => typeof label(name) === "string" ? label(name) as string : "";
    const mounts = value.Mounts ?? [];
    const expectedMount = (suffix: string, destination: string) => mounts.filter((mount) => mount.Destination === destination).length === 1
      && mounts.some((mount) => mount.Destination === destination && mount.Type === "volume" && mount.Name === `${identity.name}-${suffix}`);
    return {
      identity, exists: true, running: value.State?.Running === true, owned: label("") === "1",
      image: typeof value.Config?.Image === "string" ? value.Config.Image : "",
      hostSha256: stringLabel(".host-sha256"), runtimeSha256: stringLabel(".runtime-sha256"),
      hasInferenceCredential: label(".inference-credential") === "1", schemaVersion: stringLabel(".schema-version"),
      hasExpectedVolumes: expectedMount("workspace", "/workspace") && expectedMount("data", "/home/box/sand-data"),
    };
  } catch { throw new Error("Docker returned malformed container inspection data."); }
}

async function inspectContainer(): Promise<ContainerInspection> {
  const [praxa, legacy] = await Promise.all([inspectNamedContainer(PRAXA_DOCKER_IDENTITY), inspectNamedContainer(LEGACY_DOCKER_IDENTITY)]);
  const volumes = new Set<string>();
  if (!praxa.exists && !legacy.exists) {
    await Promise.all([PRAXA_DOCKER_IDENTITY, LEGACY_DOCKER_IDENTITY].flatMap((identity) => ["workspace", "data"].map(async (suffix) => {
      const name = `${identity.name}-${suffix}`;
      const result = await runDocker(["volume", "inspect", "--format", "{{.Name}}", name]);
      if (result.ok && result.output === name) volumes.add(name);
      else if (result.ok || !/no such volume/i.test(result.output)) throw new Error(`Could not identify retained local volume ${name}: ${result.output}`);
    })));
  }
  const identity = resolveLocalDockerIdentity(praxa.exists, legacy.exists, volumes);
  const selected = identity.name === praxa.identity.name ? praxa : legacy;
  return selected.exists ? selected : { ...selected, hasExpectedVolumes: volumes.has(`${identity.name}-workspace`) && volumes.has(`${identity.name}-data`) };
}

function assertOwnedContainer(inspected: ContainerInspection): void {
  if (!inspected.exists) return;
  if (!inspected.owned) throw new Error(`Local Docker VM cannot use ${inspected.identity.name}: an unowned container already has that name.`);
  if (!inspected.hasExpectedVolumes) throw new Error(`Local Docker VM ${inspected.identity.name} has unexpected retained volume mounts. Its data has been kept; automatic changes are disabled.`);
}

export async function getLocalDockerStatus(settingsPath: string): Promise<LocalDockerStatus> {
  const daemon = await runDocker(["info", "--format", "{{.ServerVersion}}"]).catch(() => ({ ok: false, output: "Docker is not installed." }));
  if (!daemon.ok) return { available: false, running: false, ready: false, containerName: LOCAL_DOCKER_BOX_CONTAINER, image: LOCAL_DOCKER_BOX_IMAGE, detail: daemon.output || "Docker is not running." };
  const inspected = await inspectContainer();
  if (!inspected.exists) return { available: true, running: false, ready: false, containerName: inspected.identity.name, image: LOCAL_DOCKER_BOX_IMAGE, detail: "Ready to create the local VM." };
  if (!inspected.owned) return { available: true, running: inspected.running, ready: false, containerName: inspected.identity.name, image: inspected.image, detail: `Container ${inspected.identity.name} exists but is not owned by Praxa.` };
  if (!inspected.hasExpectedVolumes) return { available: true, running: inspected.running, ready: false, containerName: inspected.identity.name, image: inspected.image, detail: "Retained volume mounts differ from the owned local computer. Automatic changes are disabled; read-only import remains available." };
  const ready = inspected.running && await gatewayReady(await readOrCreateToken(settingsPath));
  return { available: true, running: inspected.running, ready, containerName: inspected.identity.name, image: inspected.image, detail: ready ? "Local Docker VM is ready." : inspected.running ? "Container is starting." : "Local Docker VM is stopped." };
}

let ensureInFlight: Promise<GatewayConnection> | undefined;

async function isDirectory(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

async function stageCurrentHostBundle(settingsPath: string): Promise<LocalHostBundle> {
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const readRuntime = async (relative: string): Promise<Buffer> => {
    const candidates = [resolve(moduleDirectory, `../${relative}`), resolve(moduleDirectory, `../../${relative}`)];
    for (const candidate of candidates) {
      try { return await readFile(candidate); } catch {}
    }
    throw new Error(`The reconstructed runtime is unavailable at ${candidates.join(" or ")}; refusing to start a stock local VM.`);
  };
  const hostBytes = await readRuntime("host/host-main.cjs");
  const boxExecDaemonBytes = await readRuntime("box-exec-daemon/main.cjs");
  const workers = await Promise.all([
    "agent-isolation/agent-store-worker.cjs",
    "agent-isolation/transcript-mirror-worker.cjs",
    "extensions/box-store-sync/box-store-vacuum-worker.cjs",
    "extensions/content-search/search-index-worker.cjs",
  ].map(async (relative) => ({ relative, bytes: await readRuntime(`host/${relative}`) })));
  const sha256 = createHash("sha256").update(hostBytes).digest("hex");
  const boxExecDaemonSha256 = createHash("sha256").update(boxExecDaemonBytes).digest("hex");
  const runtimeHash = createHash("sha256").update(sha256).update(boxExecDaemonSha256);
  for (const worker of workers) runtimeHash.update(worker.relative).update(createHash("sha256").update(worker.bytes).digest());
  const runtimeSha256 = runtimeHash.digest("hex");
  const directory = join(dirname(settingsPath), "local-docker-runtime", runtimeSha256);
  const persistRuntime = async (name: string, bytes: Buffer): Promise<string> => {
    const target = join(directory, name);
    await mkdir(dirname(target), { recursive: true });
    try {
      const existing = await readFile(target);
      if (!existing.equals(bytes)) throw new Error(`Content-addressed local runtime ${target} has unexpected bytes.`);
    } catch (error) {
      if (error instanceof Error && !Reflect.has(error, "code")) throw error;
      const temporary = `${target}.${process.pid}.tmp`;
      await writeFile(temporary, bytes, { mode: 0o600 });
      await rename(temporary, target);
    }
    return target;
  };
  await mkdir(directory, { recursive: true });
  return {
    path: await persistRuntime("host-main.cjs", hostBytes),
    sha256,
    runtimeSha256,
    boxExecDaemonPath: await persistRuntime("box-exec-daemon/main.cjs", boxExecDaemonBytes),
    boxExecDaemonSha256,
    workers: await Promise.all(workers.map(async (worker) => ({ relative: worker.relative, path: await persistRuntime(worker.relative, worker.bytes) }))),
  };
}

async function localAuthMountArguments(settingsPath: string): Promise<string[]> {
  const mounts: string[] = [];
  const provider = new SandSettingsStore(settingsPath).getInferenceProvider();
  const directories = provider === "codex" ? [".codex"] : provider === "claude-code" ? [".claude"] : [];
  for (const directory of directories) {
    const source = join(homedir(), directory);
    const destination = `/root/${directory}`;
    if (await isDirectory(source)) mounts.push("--mount", `type=bind,src=${source},dst=${destination},readonly`);
  }
  return mounts;
}

async function ensureLocalDockerBox(settingsPath: string, inferenceCredential?: InferenceCredential, forceReplace = false): Promise<GatewayConnection> {
  const token = await readOrCreateToken(settingsPath);
  const hostBundle = await stageCurrentHostBundle(settingsPath);
  const inferenceFile = inferenceCredential == null ? undefined : await persistInferenceCredential(settingsPath, inferenceCredential);
  const daemon = await runDocker(["info", "--format", "{{.ServerVersion}}"]).catch(() => ({ ok: false, output: "Docker is not installed." }));
  if (!daemon.ok) throw new Error(`Local Docker VM is selected, but Docker is unavailable: ${daemon.output || "start Docker and try again"}`);
  const inspected = await inspectContainer();
  assertOwnedContainer(inspected);
  const identity = inspected.identity;
  if (inspected.exists && inspected.image !== LOCAL_DOCKER_BOX_IMAGE) throw new Error(`Local Docker VM container uses unexpected image ${inspected.image}. Remove it explicitly before changing images.`);
  const shouldReplace = inspected.exists && (forceReplace || inspected.schemaVersion !== LOCAL_DOCKER_SCHEMA_VERSION || inspected.runtimeSha256 !== hostBundle.runtimeSha256 || (inferenceCredential != null && !inspected.hasInferenceCredential));
  if (shouldReplace) {
    const removed = await runDocker(["rm", "--force", identity.name]);
    if (!removed.ok) throw new Error(`Could not replace the local VM with the current app runtime: ${removed.output}`);
  }
  const current = shouldReplace ? await inspectContainer() : inspected;
  if (current.identity.name !== identity.name) throw new Error("The selected local computer changed while replacing its runtime. Retained data has been kept; refusing to provision a different computer.");
  assertOwnedContainer(current);
  if (shouldReplace && !current.hasExpectedVolumes) throw new Error("The retained local-computer volumes changed during runtime replacement. Refusing to create empty volumes.");
  if (current.exists && !current.running) {
    const started = await runDocker(["start", identity.name]);
    if (!started.ok) throw new Error(`Could not start the local Docker VM: ${started.output}`);
  } else if (!current.exists) {
    const authMounts = await localAuthMountArguments(settingsPath);
    const created = await runDocker([
      "run", "--detach", "--name", identity.name,
      "--label", `${identity.labelPrefix}=1`, "--label", `${identity.labelPrefix}.host-sha256=${hostBundle.sha256}`,
      "--label", `${identity.labelPrefix}.runtime-sha256=${hostBundle.runtimeSha256}`,
      "--label", `${identity.labelPrefix}.box-exec-daemon-sha256=${hostBundle.boxExecDaemonSha256}`,
      "--label", `${identity.labelPrefix}.inference-credential=${inferenceCredential == null ? "0" : "1"}`,
      "--label", `${identity.labelPrefix}.schema-version=${LOCAL_DOCKER_SCHEMA_VERSION}`,
      "--platform", "linux/amd64", "--restart", "unless-stopped",
      "--env", "SAND_SUPERVISOR_ENABLED=1", "--env", "SAND_BOX_AUTO_UPDATE=0", "--env", "SAND_USE_EXISTING_BOX_EXEC_DAEMON=1", "--env", "SAND_TREE_SITTER_NODE_DEPS=/opt/sand/deps", "--env", "NODE_PATH=/opt/sand/deps", "--env", "SAND_GATEWAY_BIND_HOST=0.0.0.0", "--env", "SAND_HOST_PORT=1340", "--env", `SAND_GATEWAY_TOKEN=${token}`,
      ...(inferenceCredential == null ? [] : ["--env", "SAND_DEV_INFERENCE_TOKEN_FILE=/run/praxa/inference.json", "--env", `SAND_BACKEND_URL=${inferenceCredential.backendUrl}`]),
      "--publish", "127.0.0.1:1337:1337", "--publish", "127.0.0.1:1339:1339", "--publish", "127.0.0.1:1340:1340",
      "--publish", "127.0.0.1:6080:6080", "--publish", "127.0.0.1:6081:6081", "--publish", "127.0.0.1:8790:8790",
      "--volume", `${identity.name}-workspace:/workspace`, "--volume", `${identity.name}-data:/home/box/sand-data`,
      "--mount", `type=bind,src=${hostBundle.path},dst=/opt/sand/sand-host/host-main.cjs,readonly`,
      ...hostBundle.workers.flatMap((worker) => ["--mount", `type=bind,src=${worker.path},dst=/opt/sand/sand-host/${worker.relative},readonly`]),
      "--mount", `type=bind,src=${dirname(hostBundle.boxExecDaemonPath)},dst=/opt/sand/box-exec-daemon,readonly`,
      ...(inferenceFile == null ? [] : ["--mount", `type=bind,src=${dirname(inferenceFile)},dst=/run/praxa,readonly`]),
      ...authMounts,
      LOCAL_DOCKER_BOX_IMAGE,
    ]);
    if (!created.ok) throw new Error(`Could not create the local Docker VM: ${created.output}`);
  }
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await gatewayReady(token)) return { baseUrl: LOCAL_DOCKER_GATEWAY_URL, token };
    const state = await inspectContainer();
    if (state.identity.name !== identity.name) throw new Error("The selected local computer changed before its gateway became ready.");
    assertOwnedContainer(state);
    if (!state.running) {
      const logs = await runDocker(["logs", "--tail", "80", identity.name]);
      throw new Error(`Local Docker VM stopped before its gateway became ready.\n${logs.output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error("Local Docker VM did not expose its gateway within three minutes.");
}

export async function startLocalDockerBox(settingsPath: string): Promise<GatewayConnection> {
  return await ensureLocalDockerBox(settingsPath);
}

export async function stopLocalDockerBox(): Promise<void> {
  const inspected = await inspectContainer();
  if (!inspected.exists || !inspected.running) return;
  assertOwnedContainer(inspected);
  const stopped = await runDocker(["stop", inspected.identity.name]);
  if (!stopped.ok) throw new Error(`Could not stop the local Docker VM: ${stopped.output}`);
}

/** Migration reads the existing owned host; it never starts, replaces or provisions a VM. */
export async function readExistingLocalDockerConnection(settingsPath: string): Promise<GatewayConnection> {
  const inspected = await inspectContainer();
  if (!inspected.exists || !inspected.owned || !inspected.running) throw new Error("Start the existing local Docker computer to import its agents. Its data has been retained.");
  const stored = JSON.parse(await readFile(credentialPath(settingsPath), "utf8")) as { token?: unknown };
  if (typeof stored.token !== "string" || stored.token.length < 32) throw new Error("The existing local computer credential is unavailable.");
  if (!await gatewayReady(stored.token)) throw new Error("The existing local computer is not ready for a read-only import.");
  return { baseUrl: LOCAL_DOCKER_GATEWAY_URL, token: stored.token };
}

export function createSettingsRoutedHostConnector(
  remote: SandRemoteHostConnector,
  settings: SandSettingsStore,
): SandRemoteHostConnector {
  const assertLegacyRuntime = (): void => {
    if (settings.getBoxRuntime() === "e2b") throw new Error("This account's E2B Computer is managed by the Praxa Agent API. Legacy gateway connection and reset are unavailable.");
  };
  const localConnect = (forceReplace = false): Promise<GatewayConnection> => {
    assertLegacyRuntime();
    if (forceReplace && ensureInFlight != null) return ensureInFlight.then(() => localConnect(true));
    if (ensureInFlight == null) ensureInFlight = (async () => {
      const issued = remote.issueInferenceCredential == null ? undefined : await Promise.race([
        remote.issueInferenceCredential(),
        new Promise<undefined>((resolve) => setTimeout(resolve, OPTIONAL_CREDENTIAL_TIMEOUT_MS)),
      ]);
      assertLegacyRuntime();
      return await ensureLocalDockerBox(settings.settingsPath, issued, forceReplace);
    })().finally(() => { ensureInFlight = undefined; });
    return ensureInFlight;
  };
  return {
    connect: async () => { assertLegacyRuntime(); return settings.getBoxRuntime() === "local-docker" ? await localConnect() : await remote.connect(); },
    ...(remote.issueLocalExecDaemonCredential == null ? {} : { issueLocalExecDaemonCredential: async () => { assertLegacyRuntime(); return await remote.issueLocalExecDaemonCredential!(); } }),
    ...(remote.issueInferenceCredential == null ? {} : { issueInferenceCredential: async () => { assertLegacyRuntime(); return await remote.issueInferenceCredential!(); } }),
    recreate: async (args): Promise<RecreateResult> => {
      assertLegacyRuntime();
      if (settings.getBoxRuntime() !== "local-docker") {
        if (remote.recreate == null) throw new Error("Remote computer recreation is unavailable.");
        return await remote.recreate(args);
      }
      const inspected = await inspectContainer();
      assertOwnedContainer(inspected);
      const stopped = await runDocker(["restart", inspected.identity.name]);
      if (!stopped.ok) throw new Error(`Could not restart the local Docker VM: ${stopped.output}`);
      await localConnect();
      return { status: "started-untrackable" };
    },
    forceRecreate: async (): Promise<RecreateResult> => {
      assertLegacyRuntime();
      if (settings.getBoxRuntime() !== "local-docker") {
        if (remote.forceRecreate == null) return { status: "rejected", reason: "Remote computer reset is unavailable." };
        return await remote.forceRecreate();
      }
      await localConnect(true);
      return { status: "started-untrackable" };
    },
  };
}
