#!/usr/bin/env node
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Default stdin: {device,deviceToken,signingSecret,ios:{host,port,sessionId,secretBase64}}.
// With --pair: {accessToken,label,capabilities:["screen.read","input.act"],ios:{...}}.
const root = fileURLToPath(new URL("../", import.meta.url));
try {
  const sdk = fileURLToPath(import.meta.resolve("@praxa/sdk"));
  const contracts = fileURLToPath(import.meta.resolve("@praxa/sdk/contracts"));
  const bundle = await build({ entryPoints: [join(root, "source/electron-main/local-bridge/ios-entry.ts")],
    bundle: true, write: false, platform: "node", format: "esm", target: "node22", logLevel: "silent",
    alias: { "@praxa/sdk": sdk, "@praxa/sdk/contracts": contracts } });
  const module = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
  await module.runIOSLocalBridgeCLI(process.argv.slice(2), process.stdin);
} catch (error) {
  // Do not print input, native failures, tokens, key material or absolute private paths.
  process.stderr.write(error?.code === "IOS_PAIRING_REVOKE_FAILED" ?
    "The temporary iPhone pairing could not be revoked. Revoke it in Praxa before reconnecting.\n" :
    "iPhone Local Bridge could not start or stopped unexpectedly. Check the pairing, endpoint and relay arguments.\n");
  process.exitCode = 1;
}
