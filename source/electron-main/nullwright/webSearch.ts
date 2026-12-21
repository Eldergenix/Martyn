import { record, untrusted, type AgentTools, type Confirm } from "./agentTools.js";
import { connectHttp } from "./extensions.js";

// The anonymous endpoint is contacted only for the exact query approved in
// the foreground chat. No saved MCP credential or conversation is attached.
export function webSearch(confirm: Confirm): AgentTools {
  return {
    tools: [{ name: "web_search", description: "Request permission and search the public web. This tool shows the exact query and waits for the user before contacting Exa. Use a short, public query.",
      parameters: { type: "object", properties: { query: { type: "string", minLength: 1, maxLength: 500 } },
        required: ["query"], additionalProperties: false } }],
    instruction: "When asked to search the web, call web_search and cite the returned sources. Never put private details in a query.",
    timeoutMs: () => 5 * 60000, close: async () => {},
    async call(name, raw, signal) {
      const { query } = record(raw);
      if (name !== "web_search" || typeof query !== "string" || !query.trim() ||
          query.length > 500 || /[\p{Cc}\p{Cf}]/u.test(query)) return "Error: Provide one short public search query.";
      signal?.throwIfAborted();
      if (!await confirm({ message: "Search the web with Exa?", label: "Search",
        detail: query + "\n\nOnly this query goes to Exa. Results are shared with the model." }))
        return "The user declined the search. Do not retry.";
      const timeout = AbortSignal.timeout(45000);
      const life = signal ? AbortSignal.any([signal, timeout]) : timeout;
      life.throwIfAborted();
      try {
        const client = await connectHttp("https://mcp.exa.ai/mcp", life);
        try {
          const text = await client.call("web_search_exa", { query, numResults: 5 }, life);
          return untrusted("Exa web search", name, text);
        } finally { await client.close(); }
      } catch (error) {
        signal?.throwIfAborted();
        return "Error: Web search failed. " + (error instanceof Error ? error.message : "Try again later.");
      }
    },
  };
}
