import type { CoordinatorCarrier } from "./carrier.js";
import { createControlPortClient } from "./control-port-client.js";
import { createRendererPortServer } from "./renderer-port-server.js";
import { createPraxaApplication } from "./praxa-application.js";
import { isCoordinatorMethod } from "../shared/rpc/coordinator.js";
import { isCoordinatorMainMethod } from "../shared/rpc/coordinator-main.js";
import { COORDINATOR_CAPABILITY_UNAVAILABLE, COORDINATOR_TRANSPORT_STATE_FAMILY, type CoordinatorReplyOutcome } from "../shared/rpc/coordinator-port.js";
import type { PraxaDesktopSession } from "../shared/node/praxa-agent-client.js";
import type { PraxaDesktopCapture } from "./praxa-migration.js";
import { PraxaApiError } from "@praxa/agent-sdk";
import { PraxaTranscriptDeliveryError } from "./praxa-transcript-send.js";
import { LOCAL_BRIDGE_METHODS } from "../shared/local-bridge-rpc.js";

/** SDK consumer only: the canonical Flue resident owns inference and scheduling. */
export function composePraxaCoordinator(carrier: CoordinatorCarrier): void {
  const lifetime = new AbortController();
  const control = createControlPortClient({ post: frame => carrier.control.post(frame), close: () => carrier.control.close() });
  const call = <T>(method: string) => control.commands[method]!({}) as Promise<T>;
  let application: Awaited<ReturnType<typeof createPraxaApplication>> | undefined;
  let ready: Promise<Awaited<ReturnType<typeof createPraxaApplication>>>;
  let initializationError: string | undefined;
  let generation = 0;
  const postEvent = (family: string, payload: unknown) => {
    if (lifetime.signal.aborted) return;
    renderer.postEvent(family, payload);
    if (family === "agents") control.postEvent("agents-event", { kind: "agents", event: payload });
  };
  const announce = () => {
    if (lifetime.signal.aborted) return;
    renderer.postEvent(COORDINATOR_TRANSPORT_STATE_FAMILY, application ? { state: "connected" } : { state: "down", detail: initializationError });
    if (application) {
      control.postEvent("transport-connected", { generation: application.session.epoch });
      control.postEvent("agents-roster-seed", { agents: application.roster() });
    }
  };
  async function dispatch(method: string, args: unknown, requestSignal: AbortSignal, fromMain = false): Promise<CoordinatorReplyOutcome> {
    try {
      if (!(fromMain ? isCoordinatorMainMethod(method) : isCoordinatorMethod(method))) throw new Error(`Unknown Praxa method: ${method}`);
      if (!fromMain && LOCAL_BRIDGE_METHODS.has(method)) {
        requestSignal.throwIfAborted();
        const value = await control.commands[method]!(args);
        requestSignal.throwIfAborted();
        return { status: "ok", value };
      }
      const app = await ready;
      const signal = AbortSignal.any([requestSignal, lifetime.signal]);
      signal.throwIfAborted();
      const result = await app.dispatch(method, args, signal, fromMain);
      signal.throwIfAborted();
      if (!result.handled) return { status: "failed", failure: { code: COORDINATOR_CAPABILITY_UNAVAILABLE,
        message: `${method} is not exposed by the shared Praxa API.` } };
      return { status: "ok", value: result.value };
    } catch (error) {
      const code = error instanceof PraxaTranscriptDeliveryError || error instanceof PraxaApiError
        ? error.code : "praxa-request-failed";
      return { status: "failed", failure: { code, message: error instanceof Error ? error.message : String(error) } };
    }
  }
  const renderer = createRendererPortServer({ post: frame => carrier.data.post(frame), close: () => carrier.data.close() }, { dispatchRequest: dispatch, onServing: announce });
  const main = createRendererPortServer({ post: frame => carrier.mainData.post(frame), close: () => carrier.mainData.close() }, { dispatchRequest: (method, args, signal) => dispatch(method, args, signal, true) });
  const close = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort(); application?.dispose();
    renderer.handlePortClosed(); main.handlePortClosed(); control.shutdown();
    carrier.data.close(); carrier.mainData.close(); carrier.control.close(); carrier.exitProcess(0);
  };
  carrier.bind({ onControlFrame: value => control.handleMessage(value), onDataFrame: value => renderer.handleMessage(value),
    onMainDataFrame: value => main.handleMessage(value), onClosed: close });
  void renderer.settled.then(close); void main.settled.then(close); void control.settled.then(close);
  // Bind all three ports before asking main for its private account capability.
  ready = createPraxaApplication({ dataDir: carrier.bootstrap.processConfig.dataDir,
    getSession: async () => { const session = await call<PraxaDesktopSession>("getPraxaAgentSession"); generation = session.epoch; return session; },
    capture: () => call<PraxaDesktopCapture>("readPraxaDesktopMigration"),
    postEvent, onRoster: agents => control.postEvent("agents-roster-seed", { agents }), signal: lifetime.signal });
  void ready.then(app => { if (lifetime.signal.aborted) { app.dispose(); return; } application = app; announce(); }, error => {
    initializationError = error instanceof Error ? error.message : String(error);
    control.postEvent("transport-down", { generation, reason: "praxa-initialization-failed", cause: initializationError }); announce();
  });
}
