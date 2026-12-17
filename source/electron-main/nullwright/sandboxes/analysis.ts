import { sandboxProviders, type SandboxProvider } from "../../../shared/sandboxCredentials.js";
import { record, type AgentTools, type Confirm } from "../agentTools.js";
import { adapters, readSandboxKey, savedProviders, type Vault } from "./accounts.js";

type Options = { folder: string; vault: Vault; confirm: Confirm; agent: string; table?: typeof adapters };

// Only finite numbers cross the boundary. The program and operation are fixed
// by the app. Neither an API model nor a renderer supplies executable text.
function summaryProgram(values: number[]) {
  return `LC_ALL=C awk 'BEGIN {
    n = split("${values.join(" ")}", a, " ")
    scale = ${Math.max(...values.map(Math.abs)) || 1}
    low = high = a[1]+0
    for (i = 1; i <= n; i++) {
      x = a[i]+0
      if (x < low) low = x
      if (x > high) high = x
      sum += x
      scaled = x / scale
      delta = scaled - mean
      mean += delta/i
      m2 += delta*(scaled - mean)
    }
    printf "%.15g %.15g %.15g %.15g %.15g", low, high, sum, mean*scale, sqrt(m2/n)*scale
  }'`;
}

export function analysisTools({folder, vault, confirm, agent, table = adapters}: Options): AgentTools | undefined {
  const providers = savedProviders(folder);
  if (!providers.length) return;
  let used = false;
  return {
    tools: [{
      name: "sandbox_statistics",
      description: "Summarize numeric observations in a temporary cloud sandbox after user approval.",
      parameters: { type: "object", additionalProperties: false, required: ["provider", "values"], properties: {
        provider: { type: "string", enum: providers },
        values: { type: "array", minItems: 1, maxItems: 100, items: { type: "number", minimum: -1e12, maximum: 1e12 } },
      } },
    }],
    instruction: "Only use sandbox_statistics when the user asks for a sandbox calculation. Use their exact numeric observations. Never send private identifiers. The provider may charge for this. If declined, do not retry.",
    timeoutMs: () => 300000,
    async call(name, args, signal) {
      const input = record(args);
      const provider = input.provider as SandboxProvider;
      const values: unknown = input.values;
      if (name !== "sandbox_statistics" || !providers.includes(provider)) return "Sandbox unavailable.";
      if (!Array.isArray(values) || !values.length || values.length > 100 ||
          !values.every(n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e12))
        return "Supply 1 to 100 numeric observations within ±1 trillion.";
      if (used || signal?.aborted) return "This sandbox request is closed.";
      used = true;
      const adapter = table[provider];
      const title = sandboxProviders[provider];
      const sample: number[] = values.slice();
      const ok = await confirm({
        message: agent + " wants to calculate statistics on " + title + ".",
        detail: "Numbers sent to " + title + "\n" + sample.join(", ") + "\n\n" +
          (adapter.blocksInternet ? "Sandbox internet access will be disabled." : title + " requires internet access.") +
          " Your provider may charge for this run. Martyn requests deletion when the calculation ends.",
        label: "Run once",
      });
      if (!ok || signal?.aborted) return "Cancelled before launch.";
      const key = await readSandboxKey(folder, vault, provider);
      if (!key) return "Could not read the saved key. Check Settings → Sandboxes.";
      const deadline = AbortSignal.timeout(150000);
      const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
      if (stop.aborted) return "Cancelled before launch.";
      let id: string | undefined;
      let result = "Calculation failed. Check your provider account and sandbox image.";
      try {
        id = await adapter.create(key, {
          internet: !adapter.blocksInternet, minutes: 5,
          onAllocated: allocated => { id = allocated; },
        }, stop);
        stop.throwIfAborted();
        const response = await adapter.exec(key, id, summaryProgram(sample), 15, stop);
        const stats = response.stdout.trim().split(/\s+/).map(Number);
        if (response.exitCode === 0 && stats.length === 5 && stats.every(Number.isFinite)) {
          const [min, max, sum, mean, populationStdDev] = stats;
          result = JSON.stringify({ count: sample.length, min, max, sum, mean, populationStdDev });
        }
      } catch {
        // Never forward provider errors, shell output or account details to the model.
        if (stop.aborted) result = "Sandbox calculation stopped.";
      } finally {
        if (id) await adapter.destroy(key, id).catch(() => {
          result += " Deletion could not be confirmed. Check your provider dashboard.";
        });
      }
      return result;
    },
    async close() { used = true; },
  };
}
