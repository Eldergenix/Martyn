import type { SandboxAdapter } from "./types.js";

// Modal's sandbox API is gRPC with protobuf messages behind its SDKs (the
// `modal` package on npm, built on @grpc/grpc-js, nice-grpc and protobufjs).
// It has no REST or gRPC-web path that fetch can use, and Nullwright does not
// hand-write protobuf, so this adapter stays a stub until the SDK is added.

const unsupported = "Modal sandboxes need Modal's SDK, which Nullwright does not include yet.";

export const modal: SandboxAdapter = {
  provider: "modal",
  blocksInternet: true,
  async create() { throw new Error(unsupported); },
  async exec() { throw new Error(unsupported); },
  async destroy() { /* create never succeeds, so there is nothing to remove. */ },
};
