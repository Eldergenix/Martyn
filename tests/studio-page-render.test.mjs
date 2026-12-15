import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Studio renders its desktop connection fallback when the native service bridge is unavailable", async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-studio-render-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const output = path.join(temporary, "studio-render.cjs");
  await build({
    stdin: {
      contents: `
        import { createElement } from "react";
        import { renderToString } from "react-dom/server";
        import { StudioPage } from "./frontend/src/production/codex-workspace/StudioPage";

        export function renderWithoutBridge() {
          return renderToString(createElement(StudioPage, {
            bridge: undefined,
            accountKey: "fixture-account",
            agents: [],
            onAutomate: async () => {},
            onOpenAgent: () => {},
            onOpenConnections: () => {},
            onOpenExternal: async () => {},
          }));
        }
      `,
      resolveDir: repoRoot,
      sourcefile: "studio-render-regression.tsx",
      loader: "tsx",
    },
    outfile: output,
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node22",
    jsx: "automatic",
    loader: { ".css": "empty" },
  });

  const { renderWithoutBridge } = await import(pathToFileURL(output).href);
  // Both the initial snapshot and the missing bridge are absent on first render.
  // Comparing optional bridge values must not dereference that null snapshot.
  const markup = renderWithoutBridge();
  assert.match(markup, /Connect to your desktop/);
  assert.match(markup, /Sign in and reconnect to Praxa/);
});
