/** User-controlled Computer resources belong to the account, independently of its chat harness. */
export async function praxaHumanComputerArgs(raw: unknown,
  isPlatform: (id: string, options: { signal: AbortSignal }) => Promise<boolean>, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const args = raw as Record<string, unknown>;
  if (!args.context || typeof args.context !== "object" || Array.isArray(args.context)) return raw;
  const context = args.context as Record<string, unknown>;
  if (typeof context.conversationId !== "string" || !context.conversationId) return raw;
  if (!await isPlatform(context.conversationId, { signal })) return raw;
  signal.throwIfAborted();
  const { conversationId: _chat, ...accountContext } = context;
  return { ...args, context: accountContext };
}
