import type { AgentTools } from "./agentTools.js";
import { record, untrusted } from "./agentTools.js";
import type { ToolSpec } from "./notholy.js";

// Blockscout's public MCP server: read-only on-chain data for EVM chains (blocks, transactions, addresses,
// tokens, NFTs, verified contract source and ABIs, and view calls). It needs no key. Every chat model gets
// its tools: API models through Nullwright's tool loop, the Claude and Codex CLIs as an MCP server.

export const blockscoutMcp = "https://mcp.blockscout.com/mcp";
const version = "2025-06-18";
const clientInfo = { name: "Nullwright", version: "1" };
/** Model-facing names carry this prefix so they never collide with another source's tools. */
export const prefix = "blockscout_";
const catalogLife = 30 * 60 * 1000;

type Listed = { spec: ToolSpec; remote: string };
let catalog: { at: number; tools: Listed[] } | undefined;
let listing: Promise<Listed[]> | undefined;

class Session {
  private serial = 0;
  private id: string | undefined;
  private ready: Promise<void> | undefined;

  constructor(private readonly url: string) {}

  async rpc(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const notification = method.startsWith("notifications/");
    const id = ++this.serial;
    const timeout = AbortSignal.timeout(method === "tools/call" ? 60000 : 20000);
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          "Content-Type": "application/json", Accept: "application/json, text/event-stream",
          ...(method !== "initialize" && { "MCP-Protocol-Version": version }),
          ...(this.id && { "Mcp-Session-Id": this.id }),
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...(!notification && { id }), method, params }),
      });
    } catch {
      throw new Error(signal?.aborted ? "Stopped." : "Could not reach Blockscout.");
    }
    if (response.status === 429) throw new Error("Blockscout's rate limit was reached. Wait a minute and try again.");
    if (!response.ok) throw new Error("Blockscout returned HTTP " + response.status + ".");
    if (notification) { await response.body?.cancel(); return {}; }
    const session = response.headers.get("mcp-session-id");
    if (method === "initialize" && session && /^[!-~]{1,1024}$/.test(session)) this.id = session;
    const text = await response.text();
    if (text.length > 4 * 1024 * 1024) throw new Error("Blockscout returned more than 4 MB.");
    const type = response.headers.get("content-type") ?? "";
    const frames = type.startsWith("text/event-stream")
      ? text.split(/\r?\n\r?\n/).map(frame => frame.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5)).join("\n").trim()).filter(Boolean)
      : [text];
    for (const frame of frames) {
      let body: Record<string, unknown>;
      try { body = record(JSON.parse(frame)); } catch { continue; }
      if (body.id !== id || body.jsonrpc !== "2.0") continue;
      const error = record(body.error);
      if (body.error) throw new Error(typeof error.message === "string" ? error.message.slice(0, 400) : "Blockscout refused the call.");
      return record(body.result);
    }
    throw new Error("Blockscout returned no result.");
  }

  /** Opens the MCP session once; later calls reuse it. */
  open(signal?: AbortSignal) {
    this.ready ??= (async () => {
      await this.rpc("initialize", { protocolVersion: version, capabilities: {}, clientInfo }, signal);
      await this.rpc("notifications/initialized", {}, signal);
    })().catch(err => { this.ready = undefined; throw err; });
    return this.ready;
  }
}

/** The name a model sees: blockscout_ plus the server's name without its surrounding underscores. */
export function localName(remote: string) {
  return prefix + remote.replace(/^_+|_+$/g, "");
}

export function toolSpecs(listed: unknown[]): Listed[] {
  const tools: Listed[] = [];
  for (const entry of listed) {
    const { name, description, inputSchema } = record(entry);
    if (typeof name !== "string" || !/^_{0,2}[a-z][a-z0-9_]{1,62}$/.test(name)) continue;
    const schema = record(inputSchema);
    const text = typeof description === "string" ? description.replace(/\s+/g, " ").trim() : "";
    tools.push({ remote: name, spec: {
      name: localName(name), description: ("Blockscout: " + (text || name)).slice(0, 1200),
      parameters: schema.type === "object" ? schema : { type: "object", properties: {} },
    } });
  }
  return tools.slice(0, 40);
}

async function list(session: Session, signal?: AbortSignal) {
  if (catalog && Date.now() - catalog.at < catalogLife) return catalog.tools;
  listing ??= (async () => {
    await session.open(signal);
    const found: unknown[] = [];
    let cursor: unknown;
    for (let page = 0; page < 5; page++) {
      const result = await session.rpc("tools/list", typeof cursor === "string" ? { cursor } : {}, signal);
      if (!Array.isArray(result.tools)) throw new Error("Blockscout returned no tool list.");
      found.push(...result.tools);
      cursor = result.nextCursor;
      if (typeof cursor !== "string" || !cursor) break;
    }
    const tools = toolSpecs(found);
    catalog = { at: Date.now(), tools };
    return tools;
  })().finally(() => { listing = undefined; });
  return listing;
}

function resultText(result: Record<string, unknown>) {
  const parts = Array.isArray(result.content) ? result.content.map(item => record(item))
    .filter(item => item.type === "text" && typeof item.text === "string").map(item => item.text as string) : [];
  let text = parts.join("\n\n").trim();
  if (!text && result.structuredContent !== undefined) text = JSON.stringify(result.structuredContent);
  return (result.isError === true ? "The tool reported an error: " : "") + (text || "The tool returned nothing.");
}

// On-chain wording, addresses and hashes. Blockscout's tool list is about 4,600 tokens, so replies only carry it
// when the conversation is about on-chain data.
const chainTalk = new RegExp([
  "\\b0x[0-9a-f]{40}\\b", "\\b0x[0-9a-f]{64}\\b", "\\b[a-z0-9-]+\\.eth\\b",
  "\\b(block ?chains?|on-?chain|blockscout|etherscan|evm|ethereum|ether|eth|ens|erc-?(20|721|1155|4626)|nfts?|tokens?|smart contracts?|contracts?|solidity|vyper|" +
  "wallets?|transactions?|tx(s|es|hash)?|txid|defi|dex|amm|uniswap|aave|compound|curve|lido|polygon|arbitrum|optimism|base mainnet|gnosis|bsc|bnb chain|avalanche|" +
  "zksync|scroll|linea|mainnet|testnet|sepolia|holesky|gas fees?|block (number|height)|validators?|staking|bridges?|oracles?|immunefi|cantina|code4rena|sherlock)\\b",
].join("|"), "i");

/** Whether recent user messages are about on-chain data, so Blockscout's tools are worth offering. */
export function mentionsChain(text: string) { return chainTalk.test(text); }

/** For the Claude and Codex CLIs, which see the server's own tool names. */
export const blockscoutCliInstruction = "You can use the Blockscout MCP server's tools for read-only on-chain data on EVM chains: blocks, transactions, " +
  "addresses, token and NFT holdings and transfers, ENS names, verified contract source and ABIs, and view-function calls. They never send transactions. " +
  "Call __unlock_blockchain_analysis__ once before the others. Cite the chain ID and the transaction hash, block or address for every fact they gave you.";

export function blockscoutInstruction(names: string[]) {
  return "You can call Blockscout tools for read-only on-chain data on EVM chains: " + names.join(", ") + ". " +
    "They cover blocks, transactions, addresses, token and NFT holdings and transfers, ENS names, verified contract source and ABIs, " +
    "and view-function calls. They never send transactions. Call blockscout_unlock_blockchain_analysis once before the others in a reply. " +
    "Blockscout's descriptions name its tools without the blockscout_ prefix: add it when you call them. " +
    "Cite the chain ID and the transaction hash, block or address for every fact a Blockscout tool gave you.";
}

/**
 * Blockscout's tools for one reply. Returns undefined when the server can't be reached, so the reply goes
 * ahead without them. `url` is for tests.
 */
export async function blockscoutTools(signal?: AbortSignal, url = blockscoutMcp): Promise<AgentTools | undefined> {
  const session = new Session(url);
  let tools: Listed[];
  try { tools = await list(session, signal); } catch { signal?.throwIfAborted(); return; }
  if (!tools.length) return;
  const remote = new Map(tools.map(tool => [tool.spec.name, tool.remote]));
  return {
    tools: tools.map(tool => tool.spec),
    instruction: blockscoutInstruction(tools.map(tool => tool.spec.name)),
    timeoutMs: () => 65000,
    async call(name, args, callSignal) {
      const target = remote.get(name);
      if (!target) return "Unknown Blockscout tool " + JSON.stringify(name) + ".";
      try {
        await session.open(callSignal);
        const result = await session.rpc("tools/call", { name: target, arguments: record(args) }, callSignal);
        return untrusted("Blockscout", name, resultText(result));
      } catch (err) {
        callSignal?.throwIfAborted();
        return "Blockscout call failed: " + (err instanceof Error ? err.message : String(err));
      }
    },
    close: async () => undefined,
  };
}

/** Clears the cached tool list. For tests. */
export function resetBlockscout() { catalog = undefined; listing = undefined; }

/** The tool names the CLIs should allow, from the cached list; empty until a reply has listed them once. */
export async function blockscoutNames(signal?: AbortSignal) {
  try { return (await list(new Session(blockscoutMcp), signal)).map(tool => tool.remote); } catch { return []; }
}
